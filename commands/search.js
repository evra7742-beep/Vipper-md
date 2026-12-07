// ---------- Helpers ----------

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function getText(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...headers },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.text();
}

const getJson = async (url, headers) => JSON.parse(await getText(url, headers));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? '';
  });
const clean = (s) =>
  decode(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function formatResults(query, results) {
  const lines = results.map(
    (r, i) => `${i + 1}. *${cut(r.title, 90)}*\n${r.snippet ? `${cut(r.snippet, 160)}\n` : ''}${r.url}`
  );
  return `🔎 *Results for "${query}"*\n\n${lines.join('\n\n')}`;
}

// ---------- Search engines ----------

async function googleSearch(q) {
  const key = process.env.GOOGLE_API_KEY;
  const cx = process.env.GOOGLE_CX;
  if (key && cx) {
    const data = await getJson(
      `https://www.googleapis.com/customsearch/v1?key=${key}&cx=${cx}&num=5&q=${encodeURIComponent(q)}`
    );
    return (data.items || []).map((i) => ({ title: i.title, url: i.link, snippet: i.snippet }));
  }
  // No Google key set: use DuckDuckGo instead
  const html = await getText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`);
  const out = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  for (const m of html.matchAll(re)) {
    let url = decode(m[1]);
    if (url.startsWith('//')) url = `https:${url}`;
    const real = new URL(url).searchParams.get('uddg');
    if (real) url = real;
    if (/duckduckgo\.com\/y\.js/.test(url)) continue; // adverts
    out.push({ title: clean(m[2]), url, snippet: clean(m[3]) });
    if (out.length === 5) break;
  }
  return out;
}

// Bing sometimes hides the real link inside its own redirect
function bingRealUrl(href) {
  try {
    const u = new URL(href);
    const enc = u.searchParams.get('u');
    if (u.hostname.endsWith('bing.com') && enc?.startsWith('a1')) {
      return Buffer.from(enc.slice(2), 'base64url').toString('utf8');
    }
  } catch {
    /* use it as it is */
  }
  return href;
}

async function bingSearch(q) {
  const html = await getText(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en`);
  const out = [];
  for (const block of html.split('<li class="b_algo"').slice(1)) {
    const link = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const snip = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    out.push({ title: clean(link[2]), url: bingRealUrl(decode(link[1])), snippet: clean(snip?.[1]) });
    if (out.length === 5) break;
  }
  return out;
}

const searchCommand = (name, about, engine, failText) => ({
  name,
  category: 'SEARCH',
  description: `${about}. Example: !${name} best pizza recipe`,
  async run({ text, reply }) {
    if (!text) return reply(`Type what to search for. Example: !${name} best pizza recipe`);
    try {
      const results = await engine(text);
      if (!results.length) return reply('❌ No results found.');
      await reply(formatResults(text, results));
    } catch {
      await reply(failText);
    }
  },
});

// ---------- GSMArena ----------

async function gsmSpecs(query) {
  const found = await getText(
    `https://www.gsmarena.com/results.php3?sQuickSearch=yes&sName=${encodeURIComponent(query)}`
  );
  const hit = found.match(/<li>\s*<a href="([^"]+\.php)">\s*<img src="([^"]+)"[^>]*>\s*<strong><span>([\s\S]*?)<\/span>/);
  if (!hit) return null;

  const page = await getText(`https://www.gsmarena.com/${hit[1]}`);
  const spec = {};
  for (const m of page.matchAll(/data-spec="([\w-]+)"[^>]*>([\s\S]*?)<\/(?:td|span|div|h1)>/g)) {
    if (!spec[m[1]]) spec[m[1]] = clean(m[2]);
  }
  return { name: clean(hit[3]), image: hit[2], url: `https://www.gsmarena.com/${hit[1]}`, spec };
}

// ---------- Commands ----------

export default [
  searchCommand(
    'google',
    'Search the web',
    googleSearch,
    '❌ Could not search right now. Try again later.'
  ),
  searchCommand(
    'bing',
    'Search with Bing',
    bingSearch,
    '❌ Bing did not answer. Try again later, or use !google.'
  ),
  {
    name: 'wiki',
    category: 'SEARCH',
    aliases: ['wikipedia'],
    description: 'Wikipedia summary. Example: !wiki Albert Einstein',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type a topic. Example: !wiki Albert Einstein');
      const headers = { 'User-Agent': 'VipperMD-Bot/1.0 (WhatsApp bot)' };
      try {
        const search = await getJson(
          `https://en.wikipedia.org/w/api.php?action=opensearch&limit=1&format=json&search=${encodeURIComponent(text)}`,
          headers
        );
        const title = search?.[1]?.[0];
        if (!title) return reply('❌ Nothing found on Wikipedia for that.');

        const page = await getJson(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
          headers
        );
        const body =
          `📚 *${page.title}*\n` +
          (page.description ? `_${page.description}_\n` : '') +
          `\n${cut(page.extract || 'No summary available.', 900)}\n\n` +
          `🔗 ${page.content_urls?.desktop?.page || ''}`;

        if (page.thumbnail?.source) {
          await sock.sendMessage(from, { image: { url: page.thumbnail.source }, caption: body }, { quoted: msg });
        } else {
          await reply(body);
        }
      } catch {
        await reply('❌ Could not reach Wikipedia right now.');
      }
    },
  },
  {
    name: 'define',
    category: 'SEARCH',
    aliases: ['dictionary'],
    description: 'Dictionary. Example: !define serendipity',
    async run({ args, reply }) {
      const word = args[0];
      if (!word) return reply('Type a word. Example: !define serendipity');
      try {
        const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
          signal: AbortSignal.timeout(15000),
        });
        if (res.status === 404) return reply(`❌ No definition found for "${word}".`);
        if (!res.ok) throw new Error('bad response');
        const [entry] = await res.json();

        const meanings = (entry.meanings || []).slice(0, 3).map((m) => {
          const d = m.definitions?.[0];
          return `*${m.partOfSpeech}*: ${d?.definition || ''}${d?.example ? `\n_"${d.example}"_` : ''}`;
        });
        await reply(`📖 *${entry.word}* ${entry.phonetic || ''}\n\n${meanings.join('\n\n')}`.trim());
      } catch {
        await reply('❌ Could not look that up right now.');
      }
    },
  },
  {
    name: 'imdb',
    category: 'SEARCH',
    description: 'Movie or series info. Example: !imdb Inception',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type a title. Example: !imdb Inception');
      try {
        const key = process.env.OMDB_KEY;

        // With a free OMDb key: full details (rating, plot, cast)
        if (key) {
          const d = await getJson(`https://www.omdbapi.com/?apikey=${key}&plot=short&t=${encodeURIComponent(text)}`);
          if (d.Response === 'False') return reply('❌ Movie or series not found.');
          const body =
            `🎬 *${d.Title}* (${d.Year})\n` +
            `⭐ ${d.imdbRating}/10  •  ${d.Runtime}  •  ${d.Rated}\n` +
            `🎭 ${d.Genre}\n🎥 ${d.Director}\n👥 ${d.Actors}\n\n${d.Plot}\n\n` +
            `🔗 https://www.imdb.com/title/${d.imdbID}/`;
          if (d.Poster && d.Poster !== 'N/A') {
            return sock.sendMessage(from, { image: { url: d.Poster }, caption: body }, { quoted: msg });
          }
          return reply(body);
        }

        // No key: basic info from IMDb's own search suggestions
        const q = text.trim().toLowerCase();
        const letter = /[a-z0-9]/.test(q[0]) ? q[0] : 'x';
        const data = await getJson(
          `https://v2.sg.media-imdb.com/suggestion/${letter}/${encodeURIComponent(q)}.json`
        );
        const top = (data.d || []).filter((i) => i.id?.startsWith('tt')).slice(0, 3);
        if (!top.length) return reply('❌ Movie or series not found.');
        const lines = top.map(
          (i) =>
            `🎬 *${i.l}* ${i.y ? `(${i.y})` : ''}${i.q ? ` • ${i.q}` : ''}\n${i.s ? `👥 ${i.s}\n` : ''}🔗 https://www.imdb.com/title/${i.id}/`
        );
        const image = top[0].i?.imageUrl;
        const body = lines.join('\n\n');
        if (image) return sock.sendMessage(from, { image: { url: image }, caption: body }, { quoted: msg });
        await reply(body);
      } catch {
        await reply('❌ Could not look that up right now.');
      }
    },
  },
  {
    name: 'gsmarena',
    category: 'SEARCH',
    aliases: ['phone', 'specs'],
    description: 'Phone specs. Example: !gsmarena iPhone 15',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type a phone name. Example: !gsmarena iPhone 15');
      try {
        const phone = await gsmSpecs(text);
        if (!phone) return reply('❌ No phone found with that name.');

        const s = phone.spec;
        const rows = [
          ['📅 Released', s['released-hl'] || s.year],
          ['📱 Display', [s.displaysize, s.displayres].filter(Boolean).join(' • ')],
          ['⚙️ OS', s.os],
          ['🧠 Chipset', s.chipset],
          ['💾 Memory', s.internalmemory],
          ['📷 Main camera', s.cam1modules],
          ['🔋 Battery', s.batdescription1],
          ['💰 Price', s.price],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}: ${cut(v, 120)}`);

        const body = `📱 *${phone.name}*\n\n${rows.join('\n') || 'No details found.'}\n\n🔗 ${phone.url}`;
        if (phone.image) {
          await sock.sendMessage(from, { image: { url: phone.image }, caption: body }, { quoted: msg });
        } else {
          await reply(body);
        }
      } catch (err) {
        await reply(
          err?.status === 429 || err?.status === 403
            ? '❌ GSMArena is blocking the bot right now. Try again later.'
            : '❌ Could not get the specs right now.'
        );
      }
    },
  },
];
