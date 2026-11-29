import { spawn } from 'node:child_process';

const API = 'https://obitotechapis.devs.surf/downloader/soundcloud?q=';

const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// Converts an HLS stream to an mp3 buffer (ffmpeg must be installed)
function hlsToMp3(url, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-loglevel', 'error', '-i', url, '-vn',
      '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1',
    ]);
    const chunks = [];
    const timer = setTimeout(() => { ff.kill('SIGKILL'); reject(new Error('timeout')); }, timeoutMs);
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.on('error', (e) => { clearTimeout(timer); reject(e); });
    ff.on('close', (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      code === 0 && buf.length ? resolve(buf) : reject(new Error('ffmpeg failed'));
    });
  });
}

export default {
  name: 'soundcloud',
  aliases: ['sc', 'scsearch'],

  async run({ sock, msg, from, args, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';
    const words = [...args];

    if (!words.length) {
      return reply(`Usage: ${p}soundcloud <song name> [number]\nExample: ${p}soundcloud wote 2`);
    }

    // Trailing number = pick that result
    let pick = null;
    if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) {
      pick = parseInt(words.pop(), 10);
    }
    const query = words.join(' ');

    let results;
    try {
      const res = await fetch(API + encodeURIComponent(query));
      const data = await res.json();
      if (!data.status) throw new Error('bad status');
      results = data.result?.results || [];
    } catch {
      return reply('❌ Search failed. Try again later.');
    }

    if (!results.length) return reply(`No results for "${query}".`);

    // List mode
    if (!pick) {
      const list = results
        .map((r, i) => `*${i + 1}.* ${r.title}\n    👤 ${r.artist} • ⏱ ${fmt(r.duration_ms)}`)
        .join('\n\n');
      return reply(`🎵 *SoundCloud: ${query}*\n\n${list}\n\nPick one: ${p}soundcloud ${query} <number>`);
    }

    // Pick mode
    const track = results[pick - 1];
    if (!track) return reply(`Pick a number between 1 and ${results.length}.`);

    const caption =
      `🎧 *${track.title}*\n👤 ${track.artist}\n🎼 ${track.genre || 'N/A'}\n` +
      `⏱ ${fmt(track.duration_ms)}\n🔗 ${track.url}`;

    if (track.artwork) {
      await sock.sendMessage(from, { image: { url: track.artwork }, caption }, { quoted: msg });
    } else {
      await reply(caption);
    }

    // Encrypted HLS streams can't be played directly
    if (String(track.play_url).includes('encrypted')) {
      return reply('⚠️ This track uses an encrypted stream, so I can’t send the audio. Use the link above.');
    }

    try {
      const url = track.play_url.replace(/\s+/g, ''); // the API puts a space after "tracks:"
      const audio = await hlsToMp3(url);
      await sock.sendMessage(
        from,
        { audio, mimetype: 'audio/mpeg', fileName: `${track.title}.mp3` },
        { quoted: msg }
      );
    } catch {
      await reply('⚠️ Couldn’t fetch the audio. Use the link above.');
    }
  },
};
