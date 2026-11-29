const API = 'https://obitotechapis.devs.surf/tools/emojimix';

// Splits text into emoji (handles skin tones, ZWJ sequences, etc.)
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const extractEmojis = (str) =>
  [...segmenter.segment(str)]
    .map((s) => s.segment)
    .filter((g) => /\p{Extended_Pictographic}/u.test(g));

export default {
  name: 'emojimix',
  aliases: ['emix', 'mix'],

  async run({ sock, msg, from, text, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';

    const emojis = extractEmojis(text);
    if (emojis.length < 2) {
      return reply(`Usage: ${p}emojimix <emoji1> <emoji2>\nExample: ${p}emojimix 😇 🥰`);
    }
    const [e1, e2] = emojis;

    let image;
    try {
      const url = `${API}?emoji1=${encodeURIComponent(e1)}&emoji2=${encodeURIComponent(e2)}`;
      const res = await fetch(url);
      const data = await res.json();
      image = data?.result?.result?.image;
    } catch {
      return reply('❌ Request failed. Try again later.');
    }

    if (!image) return reply(`❌ ${e1} and ${e2} can’t be mixed. Try different emojis.`);

    await sock.sendMessage(from, { image: { url: image }, caption: `${e1} + ${e2}` }, { quoted: msg });
  },
};
