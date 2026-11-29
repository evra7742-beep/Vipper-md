import { fetchImage } from '../lib/safefetch.js';

// Public GitHub profile lookup, using obitotechapis.devs.surf
const API = 'https://obitotechapis.devs.surf/stalker/github';
const NAME_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i; // what a GitHub username can look like

const clean = (v, max = 200) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '';
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// The API writes times like "2025-04-26T09: 32: 25Z", so close up the spaces first
function formatDate(value) {
  const d = new Date(String(value || '').replace(/:\s+/g, ':'));
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

async function lookup(username) {
  const res = await fetch(`${API}?username=${encodeURIComponent(username)}`, { signal: AbortSignal.timeout(12000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`api ${res.status}`);
  const data = await res.json();
  if (!data?.status || !data.result || typeof data.result !== 'object') return null;
  return data.result;
}

export default [
  {
    name: 'gitstalk',
    aliases: ['github', 'gh'],
    category: 'STALK',
    description: 'Look up a public GitHub profile. Example: !gitstalk dgift8285',
    async run({ sock, msg, from, args, reply, config }) {
      const username = (args[0] || '').replace(/^@/, '');
      if (!username) return reply(`Type a GitHub username. Example: ${config.prefix}gitstalk dgift8285`);
      if (!NAME_RE.test(username)) return reply('❌ That is not a valid GitHub username.');

      let r;
      try {
        r = await lookup(username);
      } catch (err) {
        console.error('[stalk] github failed:', err.message);
        return reply('❌ Could not reach GitHub lookup right now. Try again in a moment.');
      }
      if (!r) return reply(`❌ No GitHub user called *${username}*.`);

      const login = clean(r.username, 39) || username;
      const link = typeof r.url === 'string' && r.url.startsWith('https://github.com/') ? r.url : `https://github.com/${login}`;
      const lines = [`🐙 *GitHub: ${login}*`];
      const optional = [
        ['👤 Name', clean(r.name, 80)],
        ['📝 Bio', clean(r.bio, 200)],
        ['🏢 Company', clean(r.company, 80)],
        ['📍 Location', clean(r.location, 80)],
        ['🔗 Website', clean(r.blog, 120)],
      ];
      for (const [label, value] of optional) if (value) lines.push(`${label}: ${value}`);
      lines.push(`📦 Repos: ${num(r.public_repos)} | 📄 Gists: ${num(r.public_gists)}`);
      lines.push(`👥 Followers: ${num(r.followers)} | Following: ${num(r.following)}`);
      const joined = formatDate(r.created_at);
      if (joined) lines.push(`📅 Joined: ${joined}`);
      lines.push(`🔗 ${link}`);
      const caption = lines.join('\n');

      // Show the profile picture too, if it comes from GitHub
      if (typeof r.avatar === 'string' && r.avatar.startsWith('https://avatars.githubusercontent.com/')) {
        try {
          const { buffer } = await fetchImage(r.avatar, 3 * 1024 * 1024);
          return await sock.sendMessage(from, { image: buffer, caption }, { quoted: msg });
        } catch (err) {
          console.error('[stalk] avatar skipped:', err.message);
        }
      }
      await reply(caption);
    },
  },
];
