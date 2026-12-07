import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import * as baileysNs from '@whiskeysockets/baileys';

const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadMediaMessage, jidNormalizedUser } = baileys;

// ---------- Helpers ----------

// Opens wrappers like "disappearing message" or "view once"
function unwrap(m) {
  for (let i = 0; i < 3; i++) {
    const n =
      m?.ephemeralMessage?.message ||
      m?.viewOnceMessage?.message ||
      m?.viewOnceMessageV2?.message ||
      m?.viewOnceMessageV2Extension?.message ||
      m?.documentWithCaptionMessage?.message;
    if (!n) break;
    m = n;
  }
  return m;
}

// The "reply info" of a message (who it replies to, who is mentioned)
function ctxOf(m) {
  if (!m) return undefined;
  for (const k of Object.keys(m)) {
    const c = m[k]?.contextInfo;
    if (c) return c;
  }
  return undefined;
}

// Finds a photo/video/audio/sticker in the command message or in the message it replies to
function findMedia(msg, kinds) {
  const top = unwrap(msg.message);
  const ctx = ctxOf(top);
  const quoted = unwrap(ctx?.quotedMessage);
  const candidates = [
    { m: top, key: msg.key },
    { m: quoted, key: { remoteJid: msg.key.remoteJid, id: ctx?.stanzaId, participant: ctx?.participant } },
  ];
  for (const { m, key } of candidates) {
    if (!m) continue;
    for (const kind of kinds) {
      if (m[kind]) return { kind, node: m[kind], message: { key, message: m } };
    }
  }
  return null;
}

const download = (found) => downloadMediaMessage(found.message, 'buffer', {});

function quotedText(msg) {
  const q = unwrap(ctxOf(unwrap(msg.message))?.quotedMessage);
  return q?.conversation || q?.extendedTextMessage?.text || q?.imageMessage?.caption || q?.videoMessage?.caption || '';
}

async function getBuffer(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Runs ffmpeg on a buffer and returns the converted buffer
function runFfmpeg(input, inExt, outExt, args) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomBytes(6).toString('hex');
    const inFile = path.join(os.tmpdir(), `tl-${id}.${inExt}`);
    const outFile = path.join(os.tmpdir(), `tl-${id}-out.${outExt}`);
    const cleanup = () => {
      fs.rm(inFile, { force: true }, () => {});
      fs.rm(outFile, { force: true }, () => {});
    };
    fs.writeFileSync(inFile, input);
    const p = spawn('ffmpeg', ['-y', '-i', inFile, ...args, outFile], { stdio: 'ignore' });
    const timer = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.on('error', () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('NOFFMPEG'));
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      try {
        if (code !== 0) throw new Error('convert failed');
        const out = fs.readFileSync(outFile);
        cleanup();
        resolve(out);
      } catch (e) {
        cleanup();
        reject(e);
      }
    });
  });
}

const convertFail = (reply, e) =>
  reply(e?.message === 'NOFFMPEG' ? '❌ ffmpeg is not installed on the server.' : '❌ Could not convert that.');

// Who the command is about: @mention, replied-to person, a typed number, or the sender
function targetJid(msg, args, sender) {
  const ctx = ctxOf(unwrap(msg.message));
  if (ctx?.mentionedJid?.[0]) return ctx.mentionedJid[0];
  if (ctx?.participant && ctx?.quotedMessage) return ctx.participant;
  const n = String(args[0] || '').replace(/\D/g, '');
  if (n.length >= 7) return `${n}@s.whatsapp.net`;
  return sender;
}

// Sticker maker (needs the wa-sticker-formatter package)
async function toSticker(buf, pack, author) {
  let mod;
  try {
    mod = await import('wa-sticker-formatter');
  } catch {
    throw new Error('NOSTICKERPKG');
  }
  const api = mod.Sticker ? mod : mod.default;
  return new api.Sticker(buf, { pack, author, type: api.StickerTypes.FULL, quality: 60 }).toBuffer();
}

const stickerFail = (reply, e) =>
  reply(
    e?.message === 'NOSTICKERPKG'
      ? '❌ The sticker maker is not installed. Add it with: npm install wa-sticker-formatter'
      : '❌ Could not make the sticker.'
  );

function packAndAuthor(args, msg, config) {
  const [p, a] = args.join(' ').split('|').map((s) => s.trim());
  return [p || config.botName, a || msg.pushName || config.botName];
}

// Fancy fonts
const mk = (upper, lower, digit) => (s) =>
  Array.from(s)
    .map((c) => {
      const code = c.codePointAt(0);
      if (code >= 65 && code <= 90) return String.fromCodePoint(upper + code - 65);
      if (code >= 97 && code <= 122) return String.fromCodePoint(lower + code - 97);
      if (digit && code >= 48 && code <= 57) return String.fromCodePoint(digit + code - 48);
      return c;
    })
    .join('');

const FONTS = {
  bold: mk(0x1d5d4, 0x1d5ee, 0x1d7ec),
  italic: mk(0x1d608, 0x1d622),
  bolditalic: mk(0x1d63c, 0x1d656),
  script: mk(0x1d4d0, 0x1d4ea),
  gothic: mk(0x1d56c, 0x1d586),
  mono: mk(0x1d670, 0x1d68a, 0x1d7f6),
  circle: mk(0x24b6, 0x24d0),
};

// ---------- Commands ----------

const takeRun = async ({ sock, msg, from, args, config, reply }) => {
  const found = findMedia(msg, ['stickerMessage']);
  if (!found) return reply('Reply to a sticker. Example: !take My Pack | My Name');
  try {
    const [pack, author] = packAndAuthor(args, msg, config);
    const out = await toSticker(await download(found), pack, author);
    await sock.sendMessage(from, { sticker: out }, { quoted: msg });
  } catch (e) {
    await stickerFail(reply, e);
  }
};

export default [
  {
    name: 'qr',
    category: 'TOOLS',
    description: 'Make a QR code. Example: !qr https://example.com',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type the text or link. Example: !qr https://example.com');
      if (text.length > 1000) return reply('❌ That is too long for a QR code.');
      try {
        const buf = await getBuffer(
          `https://api.qrserver.com/v1/create-qr-code/?size=500x500&margin=10&data=${encodeURIComponent(text)}`
        );
        await sock.sendMessage(from, { image: buf, caption: '✅ Here is your QR code' }, { quoted: msg });
      } catch {
        await reply('❌ Could not make the QR code right now.');
      }
    },
  },
  {
    name: 'tts',
    category: 'TOOLS',
    description: 'Text to speech. Example: !tts hello or !tts -sw habari',
    async run({ sock, msg, from, args, reply }) {
      let lang = 'en';
      if (/^-[a-z]{2}(-[A-Za-z]{2})?$/.test(args[0] || '')) lang = args.shift().slice(1);
      const text = args.join(' ').trim();
      if (!text) return reply('Type some text. Example: !tts hello  (other language: !tts -fr bonjour)');
      if (text.length > 200) return reply('❌ Keep it under 200 characters.');
      try {
        const buf = await getBuffer(
          `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(text)}`,
          { 'User-Agent': 'Mozilla/5.0' }
        );
        await sock.sendMessage(from, { audio: buf, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      } catch {
        await reply('❌ Could not make the audio. Check the language code and try again.');
      }
    },
  },
  {
    name: 'time',
    category: 'TOOLS',
    description: 'Current time. Example: !time Africa/Nairobi',
    async run({ args, reply }) {
      const zone = args[0] || process.env.TIMEZONE || 'UTC';
      let fmt;
      try {
        fmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'full', timeStyle: 'medium' });
      } catch {
        return reply('❌ Unknown time zone. Use a name like Africa/Nairobi or Europe/London.');
      }
      await reply(`🕒 *${zone}*\n${fmt.format(new Date())}`);
    },
  },
  {
    name: 'getpp',
    category: 'TOOLS',
    description: 'Get someone\'s profile photo (@mention, reply or number)',
    async run({ sock, msg, from, sender, args, reply }) {
      const jid = targetJid(msg, args, sender);
      const url = await sock.profilePictureUrl(jid, 'image').catch(() => null);
      if (!url) return reply('❌ No profile photo found (they may have none or hide it).');
      await sock.sendMessage(from, { image: { url }, caption: '🖼️ Profile photo' }, { quoted: msg });
    },
  },
  {
    name: 'getpp2',
    category: 'TOOLS',
    description: 'Get the photo of this chat (group icon)',
    async run({ sock, msg, from, reply }) {
      const url = await sock.profilePictureUrl(from, 'image').catch(() => null);
      if (!url) return reply('❌ This chat has no photo.');
      await sock.sendMessage(from, { image: { url }, caption: '🖼️ Chat photo' }, { quoted: msg });
    },
  },
  {
    name: 'setpp',
    category: 'TOOLS',
    owner: true,
    description: 'Set the bot photo (reply to a photo). Use "!setpp group" for the group',
    async run({ sock, msg, from, args, isGroup, reply }) {
      const found = findMedia(msg, ['imageMessage']);
      if (!found) return reply('Reply to a photo with !setpp');
      try {
        const buf = await download(found);
        if ((args[0] || '').toLowerCase() === 'group') {
          if (!isGroup) return reply('❌ "!setpp group" works in groups only.');
          await sock.updateProfilePicture(from, buf);
        } else {
          await sock.updateProfilePicture(jidNormalizedUser(sock.user.id), buf);
        }
        await reply('✅ Photo updated.');
      } catch {
        await reply('❌ Could not change the photo.');
      }
    },
  },
  {
    name: 'getid',
    category: 'TOOLS',
    description: 'Show the IDs of this chat and the person',
    async run({ msg, from, sender, args, reply }) {
      const who = targetJid(msg, args, sender);
      await reply(`🆔 *Chat:* ${from}\n👤 *Person:* ${who}`);
    },
  },
  {
    name: 'debugid',
    category: 'TOOLS',
    owner: true,
    description: 'Show the raw IDs of a message (for fixing problems)',
    async run({ msg, reply }) {
      const k = msg.key;
      await reply(
        '```' +
          JSON.stringify(
            {
              remoteJid: k.remoteJid,
              remoteJidAlt: k.remoteJidAlt,
              participant: k.participant,
              participantAlt: k.participantAlt,
              fromMe: k.fromMe,
              pushName: msg.pushName,
            },
            null,
            2
          ) +
          '```'
      );
    },
  },
  {
    name: 'translate',
    category: 'TOOLS',
    aliases: ['tr'],
    description: 'Translate. Example: !translate fr hello (or reply with !translate sw)',
    async run({ args, msg, reply }) {
      const lang = args[0] || '';
      if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang)) {
        return reply('Use: !translate <language code> <text>\nExample: !translate fr good morning\nOr reply to a message with: !translate sw');
      }
      const text = args.slice(1).join(' ').trim() || quotedText(msg);
      if (!text) return reply('Type some text after the language code, or reply to a message.');
      try {
        const res = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(text)}`,
          { signal: AbortSignal.timeout(15000) }
        );
        if (!res.ok) throw new Error('bad response');
        const data = await res.json();
        const out = (data?.[0] || []).map((p) => p?.[0] || '').join('');
        if (!out) throw new Error('empty');
        await reply(`🌐 *${data?.[2] || 'auto'} → ${lang}*\n\n${out}`);
      } catch {
        await reply('❌ Could not translate that. Check the language code (fr, es, sw, ar...).');
      }
    },
  },
  {
    name: 'removebg',
    category: 'TOOLS',
    description: 'Remove a photo background (needs REMOVEBG_KEY)',
    async run({ sock, msg, from, reply }) {
      const key = process.env.REMOVEBG_KEY;
      if (!key) return reply('❌ Not set up. Get a free key at remove.bg and add it as REMOVEBG_KEY.');
      const found = findMedia(msg, ['imageMessage']);
      if (!found) return reply('Reply to a photo with !removebg');
      try {
        const buf = await download(found);
        const form = new FormData();
        form.append('size', 'auto');
        form.append('image_file', new Blob([buf]), 'image.png');
        const res = await fetch('https://api.remove.bg/v1.0/removebg', {
          method: 'POST',
          headers: { 'X-Api-Key': key },
          body: form,
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const out = Buffer.from(await res.arrayBuffer());
        await sock.sendMessage(
          from,
          { document: out, mimetype: 'image/png', fileName: 'no-background.png' },
          { quoted: msg }
        );
      } catch {
        await reply('❌ Could not remove the background.');
      }
    },
  },
  {
    name: 'tomp3',
    category: 'TOOLS',
    description: 'Video or voice note to MP3 (reply to it)',
    async run({ sock, msg, from, reply }) {
      const found = findMedia(msg, ['videoMessage', 'audioMessage']);
      if (!found) return reply('Reply to a video or audio with !tomp3');
      try {
        const out = await runFfmpeg(await download(found), 'bin', 'mp3', ['-vn', '-b:a', '128k']);
        await sock.sendMessage(from, { audio: out, mimetype: 'audio/mpeg' }, { quoted: msg });
      } catch (e) {
        await convertFail(reply, e);
      }
    },
  },
  {
    name: 'toptt',
    category: 'TOOLS',
    description: 'Audio or video to a voice note (reply to it)',
    async run({ sock, msg, from, reply }) {
      const found = findMedia(msg, ['audioMessage', 'videoMessage']);
      if (!found) return reply('Reply to an audio or video with !toptt');
      try {
        const out = await runFfmpeg(await download(found), 'bin', 'ogg', [
          '-vn', '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1',
        ]);
        await sock.sendMessage(from, { audio: out, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
      } catch (e) {
        await convertFail(reply, e);
      }
    },
  },
  {
    name: 'toimg',
    category: 'TOOLS',
    description: 'Sticker to photo (reply to a sticker)',
    async run({ sock, msg, from, reply }) {
      const found = findMedia(msg, ['stickerMessage']);
      if (!found) return reply('Reply to a sticker with !toimg');
      try {
        const out = await runFfmpeg(await download(found), 'webp', 'png', ['-frames:v', '1']);
        await sock.sendMessage(from, { image: out, caption: '✅ Done' }, { quoted: msg });
      } catch (e) {
        await convertFail(reply, e);
      }
    },
  },
  {
    name: 'blur',
    category: 'TOOLS',
    description: 'Blur a photo (reply to it). Example: !blur 10',
    async run({ sock, msg, from, args, reply }) {
      const found = findMedia(msg, ['imageMessage']);
      if (!found) return reply('Reply to a photo with !blur  (strength 1-30, default 8)');
      const n = Math.min(30, Math.max(1, Number(args[0]) || 8));
      try {
        const out = await runFfmpeg(await download(found), 'jpg', 'jpg', ['-vf', `gblur=sigma=${n}`]);
        await sock.sendMessage(from, { image: out, caption: '✅ Blurred' }, { quoted: msg });
      } catch (e) {
        await convertFail(reply, e);
      }
    },
  },
  {
    name: 'sticker',
    category: 'TOOLS',
    aliases: ['s'],
    description: 'Make a sticker from a photo or short video. Example: !sticker Pack | Name',
    async run({ sock, msg, from, args, config, reply }) {
      const found = findMedia(msg, ['imageMessage', 'videoMessage']);
      if (!found) return reply('Reply to a photo or a short video with !sticker');
      if (found.kind === 'videoMessage' && Number(found.node.seconds || 0) > 10) {
        return reply('❌ Videos must be 10 seconds or shorter.');
      }
      try {
        const [pack, author] = packAndAuthor(args, msg, config);
        const out = await toSticker(await download(found), pack, author);
        await sock.sendMessage(from, { sticker: out }, { quoted: msg });
      } catch (e) {
        await stickerFail(reply, e);
      }
    },
  },
  {
    name: 'take',
    category: 'TOOLS',
    description: 'Change a sticker\'s pack and author. Example: !take Pack | Name',
    run: takeRun,
  },
  {
    name: 'steal',
    category: 'TOOLS',
    description: 'Same as take: copy a sticker under your own name',
    run: takeRun,
  },
  {
    name: 'ss',
    category: 'TOOLS',
    aliases: ['screenshot'],
    description: 'Screenshot of a website. Example: !ss example.com',
    async run({ sock, msg, from, text, reply }) {
      if (!text) return reply('Type a website. Example: !ss example.com');
      let url = text.trim();
      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      try {
        new URL(url);
      } catch {
        return reply('❌ That is not a valid website address.');
      }
      try {
        const buf = await getBuffer(`https://image.thum.io/get/width/1280/crop/800/${url}`);
        await sock.sendMessage(from, { image: buf, caption: `🖥️ ${url}` }, { quoted: msg });
      } catch {
        await reply('❌ Could not take a screenshot of that site.');
      }
    },
  },
  {
    name: 'botip',
    category: 'TOOLS',
    owner: true,
    description: 'Show the server\'s public IP',
    async run({ reply }) {
      try {
        const res = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(10000) });
        const { ip } = await res.json();
        await reply(`🌍 Server IP: *${ip}*`);
      } catch {
        await reply('❌ Could not get the IP right now.');
      }
    },
  },
  {
    name: 'font',
    category: 'TOOLS',
    description: 'Fancy text. Example: !font bold hello  or  !font all hello',
    async run({ args, msg, reply }) {
      const names = Object.keys(FONTS);
      const style = (args[0] || '').toLowerCase();
      const text = args.slice(1).join(' ').trim() || quotedText(msg);
      if (![...names, 'all'].includes(style) || !text) {
        return reply(`Use: !font <style> <text>\nStyles: ${names.join(', ')}, all\nExample: !font bold hello`);
      }
      if (style === 'all') return reply(names.map((n) => FONTS[n](text)).join('\n'));
      await reply(FONTS[style](text));
    },
  },
  {
    name: 'vv2',
    category: 'TOOLS',
    owner: true,
    description: 'Save a view once photo/video/voice note to your own chat (reply to it)',
    async run({ sock, msg, reply }) {
      const found = findMedia(msg, ['imageMessage', 'videoMessage', 'audioMessage']);
      if (!found) return reply('Reply to a view once message with !vv2');
      try {
        const buf = await download(found);
        const me = jidNormalizedUser(sock.user.id);
        const caption = found.node.caption || '';
        if (found.kind === 'imageMessage') await sock.sendMessage(me, { image: buf, caption });
        else if (found.kind === 'videoMessage') await sock.sendMessage(me, { video: buf, caption });
        else await sock.sendMessage(me, { audio: buf, mimetype: 'audio/mp4', ptt: !!found.node.ptt });
      } catch {
        await reply('❌ Could not open that message. It may be an empty view once placeholder.');
      }
    },
  },
];
