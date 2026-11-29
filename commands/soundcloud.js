// commands/soundcloud.js
// Usage:  .soundcloud wote        -> list results
//         .soundcloud wote 2      -> send result #2 (card + audio)
const { spawn } = require('child_process');

const API = 'https://obitotechapis.devs.surf/downloader/soundcloud?q=';

const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// Convert an HLS stream to an mp3 buffer using ffmpeg (must be installed)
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

module.exports = {
  name: 'soundcloud',
  aliases: ['sc', 'scsearch'],

  async run(sock, msg, { args }) {
    const jid = msg.key.remoteJid;
    const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });

    if (!args.length) return reply('Usage: .soundcloud <song name> [number]\nExample: .soundcloud wote 2');

    // Trailing number = pick a result
    let pick = null;
    if (args.length > 1 && /^\d+$/.test(args[args.length - 1])) {
      pick = parseInt(args.pop(), 10);
    }
    const query = args.join(' ');

    let results;
    try {
      const res = await fetch(API + encodeURIComponent(query));
      const data = await res.json();
      if (!data.status) throw new Error('API returned status false');
      results = data.result.results || [];
    } catch (e) {
      return reply('❌ Search failed. Try again later.');
    }

    if (!results.length) return reply(`No results for "${query}".`);

    // List mode
    if (!pick) {
      const list = results
        .map((r, i) => `*${i + 1}.* ${r.title}\n    👤 ${r.artist} • ⏱ ${fmt(r.duration_ms)}`)
        .join('\n\n');
      return reply(`🎵 *SoundCloud: ${query}*\n\n${list}\n\nReply with: .soundcloud ${query} <number>`);
    }

    // Pick mode
    const track = results[pick - 1];
    if (!track) return reply(`Pick a number between 1 and ${results.length}.`);

    const caption =
      `🎧 *${track.title}*\n👤 ${track.artist}\n🎼 ${track.genre || 'N/A'}\n` +
      `⏱ ${fmt(track.duration_ms)}\n🔗 ${track.url}`;

    if (track.artwork) {
      await sock.sendMessage(jid, { image: { url: track.artwork }, caption }, { quoted: msg });
    } else {
      await reply(caption);
    }

    // Encrypted HLS streams can't be played directly
    if (track.play_url.includes('encrypted')) {
      return reply('⚠️ This track uses an encrypted stream, so I can’t send the audio. Use the link above.');
    }

    try {
      const url = track.play_url.replace(/\s+/g, ''); // API puts a space after "tracks:"
      const audio = await hlsToMp3(url);
      await sock.sendMessage(
        jid,
        { audio, mimetype: 'audio/mpeg', fileName: `${track.title}.mp3` },
        { quoted: msg }
      );
    } catch (e) {
      await reply('⚠️ Couldn’t fetch the audio. Use the link above.');
    }
  },
};
