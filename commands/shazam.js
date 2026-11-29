const API = 'https://obitotechapis.devs.surf/search/shazam';
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 15;

const fmt = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default {
  name: 'shazam',
  aliases: ['song', 'track', 'musicsearch'],

  async run({ sock, msg, from, args, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';
    const words = [...args];

    // Optional trailing number = how many results
    let limit = DEFAULT_LIMIT;
    if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) {
      limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(words.pop(), 10)));
    }
    const query = words.join(' ').trim();

    if (!query) {
      return reply(`Usage: ${p}shazam <song or artist> [count]\nExample: ${p}shazam alikiba 5`);
    }

    let tracks;
    try {
      const params = new URLSearchParams({ q: query, type: 'track', limit });
      const res = await fetch(`${API}?${params}`);
      const data = await res.json();
      if (!data.status) throw new Error('bad status');
      tracks = data.result?.results || [];
    } catch {
      return reply('❌ Search failed. Try again later.');
    }

    tracks = tracks.filter((t) => t.name && t.url).slice(0, limit);
    if (!tracks.length) return reply(`No songs found for "${query}".`);

    const list = tracks
      .map((t, i) => {
        const album = t.album && t.album !== t.name ? `\n    💿 ${t.album}` : '';
        return `*${i + 1}.* ${t.name}\n    👤 ${t.artist || 'Unknown'}${album}\n    ⏱ ${fmt(t.duration_ms)}\n    ${t.url}`;
      })
      .join('\n\n');

    // Cover art of the top result as a header (optional)
    if (tracks[0].image) {
      await sock
        .sendMessage(from, { image: { url: tracks[0].image }, caption: `🎵 *${tracks[0].name}* – ${tracks[0].artist}` }, { quoted: msg })
        .catch(() => {});
    }

    return reply(`🎶 *Songs: ${query}*\n\n${list}`);
  },
};
