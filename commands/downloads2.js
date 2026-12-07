// ---------- Helpers ----------

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_MB = Number(process.env.MAX_DOWNLOAD_MB || 100); // biggest file it will send

async function getText(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...headers },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.text();
}

const getJson = async (url, headers) => JSON.parse(await getText(url, headers));

// Size of a file in bytes (0 when the server does not say)
async function remoteSize(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    return Number(res.headers.get('content-length')) || 0;
  } catch {
    return 0;
  }
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);

// Only normal public websites (never the server's own network)
function isPublicUrl(u) {
  try {
    const { protocol, hostname } = new URL(u);
    if (!/^https?:$/.test(protocol)) return false;
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) return false;
    if (/^(127|10|0)\./.test(hostname) || /^192\.168\./.test(hostname) || /^169\.254\./.test(hostname)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return false;
    if (hostname.includes(':') || hostname.startsWith('[')) return false;
    return true;
  } catch {
    return false;
  }
}

const hostEndsWith = (u, domain) => {
  try {
    const h = new URL(u).hostname;
    return h === domain || h.endsWith(`.${domain}`);
  } catch {
    return false;
  }
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? '';
  });

// ---------- Commands ----------

export default [
  {
    name: 'gitclone',
    category: 'DOWNLOADER',
    description: 'Download a GitHub repo as a zip. Example: !gitclone https://github.com/user/repo',
    async run({ sock, msg, from, text, reply }) {
      const m = text.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i) || text.match(/^([\w.-]+)\/([\w.-]+)$/);
      if (!m) return reply('Send a GitHub link. Example: !gitclone https://github.com/user/repo');
      const user = m[1];
      const repo = m[2].replace(/\.git$/i, '');
      try {
        const info = await getJson(`https://api.github.com/repos/${user}/${repo}`, { Accept: 'application/vnd.github+json' });
        if (info.private) return reply('❌ That repository is private.');
        if (info.size / 1024 > MAX_MB) return reply(`❌ That repo is too big (${mb(info.size * 1024)} MB, limit ${MAX_MB} MB).`);
        await sock.sendMessage(
          from,
          {
            document: { url: `https://codeload.github.com/${user}/${repo}/zip/refs/heads/${info.default_branch}` },
            mimetype: 'application/zip',
            fileName: `${repo}.zip`,
            caption: `📦 ${info.full_name}${info.description ? `\n${info.description}` : ''}`,
          },
          { quoted: msg }
        );
      } catch (err) {
        await reply(err?.status === 404 ? '❌ Repository not found.' : '❌ Could not download that repository.');
      }
    },
  },
  {
    name: 'mediafire',
    category: 'DOWNLOADER',
    description: 'Download a MediaFire file. Example: !mediafire <link>',
    async run({ sock, msg, from, text, reply }) {
      const link = text.match(/https?:\/\/(?:www\.)?mediafire\.com\/\S+/i)?.[0];
      if (!link) return reply('Send a MediaFire link. Example: !mediafire https://www.mediafire.com/file/...');
      try {
        const html = await getText(link);
        let direct =
          html.match(/data-scrambled-url="([^"]+)"/)?.[1] &&
          Buffer.from(html.match(/data-scrambled-url="([^"]+)"/)[1], 'base64').toString('utf8');
        direct ||= decode(html.match(/href="(https?:\/\/download[^"]*mediafire\.com\/[^"]+)"/)?.[1] || '');

        if (!direct || !hostEndsWith(direct, 'mediafire.com')) {
          return reply('❌ Could not find the download link. The file may be removed or protected.');
        }

        const size = await remoteSize(direct);
        if (size > MAX_MB * 1024 * 1024) return reply(`❌ That file is too big (${mb(size)} MB, limit ${MAX_MB} MB).`);

        const fileName = decodeURIComponent(new URL(direct).pathname.split('/').pop() || 'file');
        await sock.sendMessage(
          from,
          { document: { url: direct }, mimetype: 'application/octet-stream', fileName, caption: `📁 ${fileName}${size ? ` (${mb(size)} MB)` : ''}` },
          { quoted: msg }
        );
      } catch {
        await reply('❌ Could not download that file.');
      }
    },
  },
  {
    name: 'apk',
    category: 'DOWNLOADER',
    description: 'Download an Android app (APK). Example: !apk telegram',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type an app name. Example: !apk telegram');
      try {
        const data = await getJson(`https://ws75.aptoide.com/api/7/apps/search?query=${encodeURIComponent(text)}&limit=1`);
        const app = data?.datalist?.list?.[0];
        if (!app?.file?.path || !hostEndsWith(app.file.path, 'aptoide.com')) return reply('❌ No app found with that name.');

        const bytes = Number(app.file.filesize) || (await remoteSize(app.file.path));
        if (bytes > MAX_MB * 1024 * 1024) return reply(`❌ That app is too big (${mb(bytes)} MB, limit ${MAX_MB} MB).`);

        await sock.sendMessage(
          from,
          {
            document: { url: app.file.path },
            mimetype: 'application/vnd.android.package-archive',
            fileName: `${app.name}.apk`,
            caption: `📱 *${app.name}*\n📦 ${app.package}\n🔖 Version ${app.file.vername || '?'}${bytes ? `\n💾 ${mb(bytes)} MB` : ''}\n\n⚠️ Only install apps you trust.`,
          },
          { quoted: msg }
        );
      } catch {
        await reply('❌ Could not get that app right now.');
      }
    },
  },
  {
    name: 'img',
    category: 'DOWNLOADER',
    aliases: ['image'],
    description: 'Search pictures. Example: !img 3 sunset beach',
    async run({ sock, msg, from, args, reply }) {
      let count = 3;
      if (/^[1-5]$/.test(args[0] || '')) count = Number(args.shift());
      const query = args.join(' ').trim();
      if (!query) return reply('Type what to look for. Example: !img 3 sunset beach  (1 to 5 pictures)');
      try {
        const html = await getText(`https://www.bing.com/images/search?q=${encodeURIComponent(query)}&first=1`, {
          Cookie: 'SRCHHPGUSR=ADLT=STRICT', // safe search on
        });
        const urls = [...new Set([...html.matchAll(/murl&quot;:&quot;(.*?)&quot;/g)].map((m) => decode(m[1])))]
          .filter(isPublicUrl)
          .slice(0, 15);
        if (!urls.length) return reply('❌ No pictures found.');

        let sent = 0;
        for (const url of urls) {
          if (sent >= count) break;
          try {
            await sock.sendMessage(from, { image: { url }, caption: sent === 0 ? `🖼️ ${query}` : undefined }, { quoted: msg });
            sent++;
          } catch {
            /* that picture could not be fetched, try the next one */
          }
        }
        if (!sent) await reply('❌ Could not download any of the pictures. Try again.');
      } catch {
        await reply('❌ Picture search did not answer. Try again later.');
      }
    },
  },
  {
    name: 'yts',
    category: 'DOWNLOADER',
    aliases: ['ytsearch'],
    description: 'Search YouTube. Example: !yts afrobeat mix',
    async run({ text, reply }) {
      if (!text) return reply('Type what to search for. Example: !yts afrobeat mix');
      try {
        const html = await getText(`https://www.youtube.com/results?search_query=${encodeURIComponent(text)}&hl=en`, {
          Cookie: 'SOCS=CAI',
        });
        const json = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/)?.[1];
        if (!json) throw new Error('page changed');

        const sections =
          JSON.parse(json)?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        const videos = [];
        for (const s of sections) {
          for (const item of s.itemSectionRenderer?.contents || []) {
            const v = item.videoRenderer;
            if (v?.videoId) videos.push(v);
          }
        }
        if (!videos.length) return reply('❌ No videos found.');

        const lines = videos.slice(0, 5).map((v, i) => {
          const title = v.title?.runs?.[0]?.text || 'Untitled';
          const channel = v.ownerText?.runs?.[0]?.text || '';
          const info = [v.lengthText?.simpleText, v.viewCountText?.simpleText, v.publishedTimeText?.simpleText]
            .filter(Boolean)
            .join(' • ');
          return `${i + 1}. *${title}*\n${channel}${info ? ` — ${info}` : ''}\nhttps://youtu.be/${v.videoId}`;
        });
        await reply(`▶️ *YouTube results for "${text}"*\n\n${lines.join('\n\n')}\n\nDownload one with !ytmp3 <link> or !ytmp4 <link>`);
      } catch {
        await reply('❌ Could not search YouTube right now.');
      }
    },
  },
  {
    name: 'ringtone',
    category: 'DOWNLOADER',
    description: 'Find short ringtones and sounds (needs FREESOUND_KEY). Example: !ringtone bell',
    async run({ sock, msg, from, text, reply }) {
      const key = process.env.FREESOUND_KEY;
      if (!key) return reply('❌ Not set up. Get a free key at freesound.org/apiv2/apply and add it as FREESOUND_KEY.');
      if (!text) return reply('Type a sound. Example: !ringtone bell');
      try {
        const data = await getJson(
          `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(text)}` +
            `&filter=${encodeURIComponent('duration:[1 TO 40]')}&fields=name,username,previews&page_size=3&token=${key}`
        );
        const list = (data.results || []).filter((r) => r.previews?.['preview-hq-mp3']);
        if (!list.length) return reply('❌ No sounds found.');

        for (const r of list) {
          await sock.sendMessage(from, { audio: { url: r.previews['preview-hq-mp3'] }, mimetype: 'audio/mpeg' }, { quoted: msg });
        }
        await reply(`🔔 ${list.map((r) => `${r.name} (by ${r.username})`).join('\n🔔 ')}\n\nSounds from freesound.org`);
      } catch {
        await reply('❌ Could not get ringtones right now.');
      }
    },
  },
];
