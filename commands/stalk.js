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

// kind is one of our own fixed words ("github", "youtube"), never typed by the user
async function lookup(kind, query) {
  const res = await fetch(`${API}/${kind}?username=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(12000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`api ${res.status}`);
  const data = await res.json();
  if (!data?.status || !data.result || typeof data.result !== 'object') return null;
  return data.result;
}

// Send the caption with a profile picture, but only if the picture comes from the expected site
async function sendProfile({ sock, msg, from, reply }, avatar, hosts, caption) {
  if (typeof avatar === 'string') {
    const url = avatar.startsWith('//') ? `https:${avatar}` : avatar;
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch {}
    if (hosts.includes(host)) {
      try {
        const { buffer } = await fetchImage(url, 3 * 1024 * 1024);
        return await sock.sendMessage(from, { image: buffer, caption }, { quoted: msg });
      } catch (err) {
        console.error('[stalk] avatar skipped:', err.message);
      }
    }
  }
  await reply(caption);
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
        r = await lookup('github', username);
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

      await sendProfile({ sock, msg, from, reply }, r.avatar, ['avatars.githubusercontent.com'], caption);
    },
  },
  {
    name: 'ytstalk',
    aliases: ['youtubestalk', 'ytchannel'],
    category: 'STALK',
    description: 'Look up a public YouTube channel. Example: !ytstalk Bededhieri',
    async run({ sock, msg, from, args, reply, config }) {
      const query = args.join(' ').replace(/^@/, '').trim();
      if (!query) return reply(`Type a channel name. Example: ${config.prefix}ytstalk Bededhieri`);
      if (!/^[\p{L}\p{N}._\- ]{1,60}$/u.test(query)) return reply('❌ That is not a valid channel name.');

      let r;
      try {
        r = await lookup('youtube', query);
      } catch (err) {
        console.error('[stalk] youtube failed:', err.message);
        return reply('❌ Could not reach YouTube lookup right now. Try again in a moment.');
      }
      if (!r) return reply(`❌ No YouTube channel found for *${query}*.`);

      const handle = clean(r.username, 60);
      const name = clean(r.name, 80) || handle || query;
      const id = typeof r.channel_id === 'string' && /^UC[\w-]{22}$/.test(r.channel_id) ? r.channel_id : '';
      const link =
        typeof r.url === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(r.url)
          ? r.url
          : id
            ? `https://www.youtube.com/channel/${id}`
            : '';

      const lines = [`▶️ *YouTube: ${name}*`];
      if (handle && handle !== name) lines.push(`🏷️ Handle: ${handle}`);
      const bio = clean(r.bio, 200);
      if (bio) lines.push(`📝 Bio: ${bio}`);
      const subs = clean(typeof r.subscribers === 'number' ? String(r.subscribers) : r.subscribers, 20);
      if (subs) lines.push(`👥 Subscribers: ${/^\d+$/.test(subs) ? Number(subs).toLocaleString('en-US') : subs}`);
      const videos = r.videos === null || r.videos === undefined ? '' : clean(String(r.videos), 20);
      if (videos) lines.push(`🎬 Videos: ${videos}`);
      if (id) lines.push(`🆔 Channel ID: ${id}`);
      if (link) lines.push(`🔗 ${link}`);

      await sendProfile({ sock, msg, from, reply }, r.avatar, ['yt3.ggpht.com', 'yt3.googleusercontent.com'], lines.join('\n'));
    },
  },
];
