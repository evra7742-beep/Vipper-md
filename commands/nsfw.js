// commands/nsfw.js
// Usage: .nsfw <search term>
// Adults only (18+). Disabled in groups unless ALLOW_NSFW_GROUPS=true.
const API = 'https://obitotechapis.devs.surf/nsfw/search?q=';
const MAX_PER_SOURCE = 5;

// Block anything that hints at minors, in both the query and the results
const BLOCKED = /\b(teen|teens|young|youngest|little|minor|underage|child|children|kid|kids|loli|lolita|school|schoolgirl|jailbait|1[0-7]\s?(yo|y\/o|years?))\b/i;

const allowGroups = process.env.ALLOW_NSFW_GROUPS === 'true';

module.exports = {
  name: 'nsfw',
  aliases: ['porn', 'xsearch'],

  async run(sock, msg, { args }) {
    const jid = msg.key.remoteJid;
    const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });

    if (jid.endsWith('@g.us') && !allowGroups) {
      return reply('🔞 This command is disabled in groups. Use it in a private chat.');
    }

    const query = args.join(' ').trim();
    if (!query) return reply('Usage: .nsfw <search term>\n⚠️ 18+ only.');
    if (BLOCKED.test(query)) return reply('❌ That search isn’t allowed.');

    let payload;
    try {
      const res = await fetch(API + encodeURIComponent(query));
      payload = await res.json();
      if (!payload.status) throw new Error('bad status');
    } catch {
      return reply('❌ Search failed. Try again later.');
    }

    // Response shape: result.results = [ {result:[{title,link}]}, [{title,url,duration,thumb}] ]
    const [src1, src2] = payload.result?.results || [];
    const items = [
      ...(src1?.result || []).map((r) => ({ title: r.title, url: r.link, src: 'XNXX' })),
      ...(Array.isArray(src2) ? src2 : []).map((r) => ({
        title: r.title, url: r.url, src: 'XVideos', duration: r.duration,
      })),
    ].filter((r) => r.title && r.url && !BLOCKED.test(r.title));

    if (!items.length) return reply(`No results for "${query}".`);

    const pick = (src) => items.filter((i) => i.src === src).slice(0, MAX_PER_SOURCE);
    const fmt = (list) =>
      list
        .map((r, i) => `*${i + 1}.* ${r.title}${r.duration ? ` (${r.duration})` : ''}\n${r.url}`)
        .join('\n\n');

    let out = `🔞 *Results for "${query}"*`;
    const a = pick('XNXX');
    const b = pick('XVideos');
    if (a.length) out += `\n\n*— XNXX —*\n${fmt(a)}`;
    if (b.length) out += `\n\n*— XVideos —*\n${fmt(b)}`;

    return reply(out);
  },
};
