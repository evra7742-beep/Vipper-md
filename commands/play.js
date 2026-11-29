// .play <song name>  -> cover, song details, a 30-second preview, and a link to the full song.
//
// Uses Deezer's public API (no key needed). Deezer only allows 30-second previews
// through it, so this command does not send full songs. If Deezer cannot be reached,
// the song card is built from the backup service instead (details only, no preview).

const DEEZER = (process.env.DEEZER_API_URL || 'https://api.deezer.com').replace(/\/+$/, '');
const FALLBACK = process.env.PLAY_FALLBACK_URL || 'https://obitotechapis.devs.surf/spotify/download';
const UA = 'Mozilla/5.0 (compatible; WhatsApp-bot-play/1.0)';

// The bot only downloads covers and previews from these sites (and their subdomains)
const FILE_HOSTS = ['dzcdn.net', 'deezer.com'];

const API_TIMEOUT = 20_000;
const FILE_TIMEOUT = 40_000;
const MAX_QUERY = 100;
const MAX_COVER = 3 * 1024 * 1024;
const MAX_PREVIEW = 3 * 1024 * 1024; // a 30-second clip is well under 1 MB
const PER_HOUR = Number(process.env.PLAY_PER_HOUR) > 0 ? Number(process.env.PLAY_PER_HOUR) : 20; // per person

const usage = new Map(); // "session:sender" -> [timestamps]
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of usage) {
    const keep = list.filter((t) => now - t < 3600000);
    if (keep.length) usage.set(k, keep);
    else usage.delete(k);
  }
}, 300_000).unref();

// ---------- Safe downloading ----------
function okHost(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') return false;
    const h = x.hostname.toLowerCase();
    return FILE_HOSTS.some((a) => h === a || h.endsWith(`.${a}`));
  } catch {
    return false;
  }
}

// Follows redirects by hand, checking every step against the allowed sites
async function fetchBytes(url, maxBytes) {
  let current = url;
  for (let i = 0; i <= 2; i++) {
    if (!okHost(current)) throw new Error(`blocked address: ${String(current).slice(0, 80)}`);
    const res = await fetch(current, {
      redirect: 'manual',
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(FILE_TIMEOUT),
    });
    const next = res.headers?.get?.('location');
    if (res.status >= 300 && res.status < 400 && next) {
      current = new URL(next, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`file server replied ${res.status}`);
    if (Number(res.headers.get('content-length')) > maxBytes) throw new Error('file is too big');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error('file is too big');
    if (buffer.length < 200) throw new Error('file is empty');
    return buffer;
  }
  throw new Error('too many redirects');
}

// ---------- Finding the song ----------
async function getJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(API_TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

async function searchDeezer(q) {
  const { res, data } = await getJson(`${DEEZER}/search?${new URLSearchParams({ q, limit: '5' })}`);
  if (!res.ok || data?.error || !Array.isArray(data?.data)) {
    throw new Error(`Deezer replied ${res.status}: ${JSON.stringify(data?.error || data)?.slice(0, 120)}`);
  }
  return data.data;
}

// Backup: the same kind of song details from the other service (no preview in it)
async function searchBackup(q) {
  const { res, data } = await getJson(`${FALLBACK}?${new URLSearchParams({ q, provider: 'auto' })}`);
  if (!res.ok || !data?.status || !data?.result?.title) {
    throw new Error(`backup replied ${res.status}: ${JSON.stringify(data)?.slice(0, 120)}`);
  }
  return [data.result];
}

// One shape for both services (they both describe a Deezer track)
function tidy(t) {
  return {
    title: t.title || t.title_short || 'Unknown title',
    artist: t.artist?.name || 'Unknown artist',
    album: t.album?.title || '',
    cover: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || '',
    duration: Number(t.duration) || 0,
    explicit: !!t.explicit_lyrics,
    link: t.link || '',
    preview: t.preview || '',
  };
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const USAGE =
  '🎵 *Find a song*\n\n' +
  'Type the song name after the command, like:\n' +
  '*.play kante davido*\n\n' +
  'You get the cover, the song details, a 30-second preview and a link to the full song.';

export default {
  name: 'play',
  aliases: ['song', 'music'],
  category: 'DOWNLOADER',
  description: 'Find a song: cover, details, a 30-second preview and a link',
  async run({ sock, sessionId, msg, from, sender, text, isOwner, reply }) {
    const query = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
    if (!query) return reply(USAGE);

    // Fair use per person (the owner is not limited)
    const key = `${sessionId}:${sender}`;
    if (!isOwner) {
      const now = Date.now();
      const recent = (usage.get(key) || []).filter((t) => now - t < 3600000);
      if (recent.length >= PER_HOUR) {
        return reply(`⏳ You have used your ${PER_HOUR} song searches for this hour. Try again a bit later.`);
      }
      usage.set(key, [...recent, now]);
    }
    const refund = () => {
      if (!isOwner) usage.set(key, (usage.get(key) || []).slice(0, -1));
    };

    sock.sendPresenceUpdate?.('composing', from)?.catch?.(() => {});

    // ---- 1. Search (Deezer first, the backup if Deezer fails) ----
    let results;
    try {
      results = await searchDeezer(query);
    } catch (err) {
      console.error('[play] Deezer failed:', err.message);
      try {
        results = await searchBackup(query);
      } catch (err2) {
        console.error('[play] backup failed:', err2.message);
        refund();
        return reply('❌ I could not reach the music service right now. Please try again in a moment.');
      }
    }

    if (!results.length) {
      refund();
      return reply(`🔍 I could not find "${query}". Try the artist name too, like *.play song name artist*.`);
    }
    const song = tidy(results[0]);

    // ---- 2. The card: cover + details ----
    const caption =
      `🎵 *${song.title}*\n` +
      `👤 ${song.artist}\n` +
      (song.album ? `💿 ${song.album}\n` : '') +
      (song.duration ? `⏱️ ${mmss(song.duration)}${song.explicit ? '  ·  🔞 explicit' : ''}\n` : song.explicit ? '🔞 explicit\n' : '') +
      (song.link ? `\n🔗 ${song.link}\n` : '') +
      '\n🎧 The audio below is a 30-second preview. Open the link to hear the full song.\n' +
      '_Not the right song? Add the artist name._';

    let sentCard = false;
    if (song.cover) {
      try {
        const cover = await fetchBytes(song.cover, MAX_COVER);
        await sock.sendMessage(from, { image: cover, caption }, { quoted: msg });
        sentCard = true;
      } catch (err) {
        console.error('[play] cover failed:', err.message);
      }
    }
    if (!sentCard) await reply(caption);

    // ---- 3. The 30-second preview ----
    if (!song.preview) {
      await sock.sendMessage(from, { text: 'ℹ️ There is no preview clip for this song. Use the link above to listen.' });
      return;
    }
    try {
      const audio = await fetchBytes(song.preview, MAX_PREVIEW);
      await sock.sendMessage(from, { audio, mimetype: 'audio/mpeg', ptt: false });
    } catch (err) {
      console.error('[play] preview failed:', err.message);
      await sock.sendMessage(from, { text: 'ℹ️ I could not load the preview clip. Use the link above to listen.' });
    }
  },
};
