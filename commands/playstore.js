const API = 'https://obitotechapis.devs.surf/search/playstore';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;

export default {
  name: 'playstore',
  aliases: ['ps', 'apps', 'appsearch'],

  async run({ args, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';
    const words = [...args];

    // Optional trailing number = how many results (max 20)
    let limit = DEFAULT_LIMIT;
    if (words.length > 1 && /^\d+$/.test(words[words.length - 1])) {
      limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(words.pop(), 10)));
    }
    const query = words.join(' ').trim();

    if (!query) {
      return reply(`Usage: ${p}playstore <app name> [count]\nExample: ${p}playstore temple run 5`);
    }

    let apps;
    try {
      const params = new URLSearchParams({ q: query, limit });
      const res = await fetch(`${API}?${params}`);
      const data = await res.json();
      if (!data.status) throw new Error('bad status');
      apps = data.result?.result || [];
    } catch {
      return reply('❌ Search failed. Try again later.');
    }

    apps = apps.filter((a) => a.name && a.url).slice(0, limit);
    if (!apps.length) return reply(`No apps found for "${query}".`);

    const list = apps
      .map((a, i) => {
        const pkg = new URL(a.url).searchParams.get('id');
        return `*${i + 1}.* ${a.name}${pkg ? `\n    📦 ${pkg}` : ''}\n    ${a.url}`;
      })
      .join('\n\n');

    return reply(`🛒 *Play Store: ${query}*\n\n${list}`);
  },
};
