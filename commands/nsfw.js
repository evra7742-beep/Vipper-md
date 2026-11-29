const API = 'https://obitotechapis.devs.surf/nsfw/search?q=';
const MAX_PER_SOURCE = 5;

// Block anything that hints at minors, in both the query and the results
const BLOCKED = /\b(teen|teens|young|youngest|little|minor|underage|child|children|kid|kids|loli|lolita|school|schoolgirl|jailbait|1[0-7]\s?(yo|y\/o|years?))\b/i;

export default {
  name: 'nsfw',
  aliases: ['porn', 'xsearch'],

  async run({ args, text, reply, isGroup, config }) {
    const p = [config.prefix].flat()[0] || '!';

    if (isGroup && process.env.ALLOW_NSFW_GROUPS !== 'true') {
      return reply('🔞 This command is disabled in groups. Use it in a private chat.');
    }

    const query = text.trim();
    if (!query) return reply(`Usage: ${p}nsfw <search term>\n⚠️ 18+ only.`);
    if (BLOCKED.test(query)) return reply('❌ That search isn’t allowed.');

    let payload;
    try {
      const res = await fetch(API + encodeURIComponent(query));
      payload = await res.json();
      if (!payload.status) throw new Error('bad status');
    } catch {
      return reply('❌ Search failed. Try again later.');
    }

    // result.results = [ {result:[{title,link}]}, [{title,url,duration,thumb}] ]
    const [src1, src2] = payload.result?.results || [];
    const items = [
      ...(src1?.result || []).map((r) => ({ title: r.title, url: r.link, src: 'XNXX' })),
      ...(Array.isArray(src2) ? src2 : []).map((r) => ({
        title: r.title, url: r.url, src: 'XVideos', duration: r.duration,
      })),
    ].filter((r) => r.title && r.url && !BLOCKED.test(r.title));

    if (!items.length) return reply(`No results for "${query}".`);

    const take = (src) => items.filter((i) => i.src === src).slice(0, MAX_PER_SOURCE);
    const fmt = (list) =>
      list
        .map((r, i) => `*${i + 1}.* ${r.title}${r.duration ? ` (${r.duration})` : ''}\n${r.url}`)
        .join('\n\n');

    let out = `🔞 *Results for "${query}"*`;
    const a = take('XNXX');
    const b = take('XVideos');
    if (a.length) out += `\n\n*— XNXX —*\n${fmt(a)}`;
    if (b.length) out += `\n\n*— XVideos —*\n${fmt(b)}`;

    return reply(out);
  },
};
