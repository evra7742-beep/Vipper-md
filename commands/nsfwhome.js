const API = 'https://obitotechapis.devs.surf/nsfw/home';
const LIMIT = 10;

// Block anything that hints at minors, in both the query and the results
const BLOCKED = /\b(teen|teens|young|youngest|little|minor|underage|child|children|kid|kids|loli|lolita|school|schoolgirl|jailbait|1[0-7]\s?(yo|y\/o|years?))\b/i;

const cleanDuration = (d) => (d || '').replace(/\s+/g, ''); // "10: 31" -> "10:31"

export default {
  name: 'nsfwhome',
  aliases: ['xhome', 'nsfwsearch'],

  async run({ sock, msg, from, args, reply, isGroup, config }) {
    const p = [config.prefix].flat()[0] || '!';

    if (isGroup && process.env.ALLOW_NSFW_GROUPS !== 'true') {
      return reply('🔞 This command is disabled in groups. Use it in a private chat.');
    }

    const words = [...args];
    let page = 1;
    if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) {
      page = Math.max(1, parseInt(words.pop(), 10));
    }
    const query = words.join(' ').trim();

    if (query && BLOCKED.test(query)) return reply('❌ That search isn’t allowed.');

    const params = new URLSearchParams({ page, limit: LIMIT });
    if (query) params.set('q', query);

    let result;
    try {
      const res = await fetch(`${API}?${params}`);
      const data = await res.json();
      if (!data.status) throw new Error('bad status');
      result = data.result;
    } catch {
      return reply('❌ Request failed. Try again later.');
    }

    // No search term: show the categories
    if (!query) {
      const cats = (result.categories || []).map((c) => `• *${c.name}* – ${c.description}`).join('\n');
      return reply(`🔞 *NSFW (18+)*\n\n${cats || 'No categories available.'}\n\nUsage: ${p}nsfwhome <search term> [page]`);
    }

    const items = (result.items || []).filter((r) => r.title && r.url && !BLOCKED.test(r.title));
    if (!items.length) return reply(`No results for "${query}" on page ${page}.`);

    const list = items
      .map((r, i) => {
        const meta = [cleanDuration(r.duration), r.quality].filter(Boolean).join(' • ');
        return `*${i + 1}.* ${r.title}${meta ? `\n⏱ ${meta}` : ''}\n${r.url}`;
      })
      .join('\n\n');

    const next = result.has_next_page ? `\n\n➡️ Next page: ${p}nsfwhome ${query} ${page + 1}` : '';

    if (items[0].thumbnail) {
      await sock
        .sendMessage(from, { image: { url: items[0].thumbnail }, caption: `🔞 *"${query}"* – page ${page}` }, { quoted: msg })
        .catch(() => {}); // the thumbnail is optional
    }

    return reply(`🔞 *Results for "${query}"* (page ${page})\n\n${list}${next}`);
  },
};
