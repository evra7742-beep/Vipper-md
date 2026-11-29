import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';

// Random pictures and reaction GIFs from obitotechapis.devs.surf
const API = 'https://obitotechapis.devs.surf/anime/random';
const MAX_BYTES = 8 * 1024 * 1024;

// Only public https links, never the server itself or a private network
function isSafeUrl(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
  if (h.startsWith('[') || h.includes(':')) return false;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return false;
    }
  }
  return true;
}

// Download an image with a size limit, checking every redirect
async function fetchImage(url) {
  let current = url;
  for (let i = 0; i < 4; i++) {
    if (!isSafeUrl(current)) throw new Error('unsafe link');
    const res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('bad redirect');
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`image download failed (${res.status})`);
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) throw new Error('not an image');
    if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('image too big');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of res.body) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) throw new Error('image too big');
      chunks.push(chunk);
    }
    return { buffer: Buffer.concat(chunks), type };
  }
  throw new Error('too many redirects');
}

// WhatsApp plays short MP4 videos as GIFs, so convert
async function gifToMp4(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gif-'));
  try {
    const input = path.join(dir, 'in.gif');
    const output = path.join(dir, 'out.mp4');
    fs.writeFileSync(input, buffer);
    await new Promise((resolve, reject) => {
      const p = spawn(process.env.FFMPEG_PATH || ffmpegPath, [
        '-y', '-i', input, '-an', '-movflags', 'faststart', '-pix_fmt', 'yuv420p',
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', output,
      ], { stdio: 'ignore' });
      const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('conversion timed out')); }, 20000);
      p.on('error', (e) => { clearTimeout(timer); reject(e); });
      p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('conversion failed')); });
    });
    return fs.readFileSync(output);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function randomImage(type) {
  const res = await fetch(`${API}?type=${encodeURIComponent(type)}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`api ${res.status}`);
  const data = await res.json();
  const url = data?.result?.url;
  if (!data?.status || typeof url !== 'string') throw new Error('unexpected api answer');
  return fetchImage(url);
}

function mentionedJids(msg) {
  const m = msg.message?.ephemeralMessage?.message || msg.message;
  return m?.extendedTextMessage?.contextInfo?.mentionedJid || [];
}

async function sendPicture({ sock, msg, from, reply }, type, caption = '', mentions = []) {
  try {
    const { buffer, type: mime } = await randomImage(type);
    if (mime === 'image/gif') {
      try {
        const video = await gifToMp4(buffer);
        return await sock.sendMessage(from, { video, gifPlayback: true, caption, mentions }, { quoted: msg });
      } catch (err) {
        console.error('[anime] gif conversion failed, sending as a picture:', err.message);
      }
    }
    await sock.sendMessage(from, { image: buffer, caption, mentions }, { quoted: msg });
  } catch (err) {
    console.error(`[anime] ${type} failed:`, err.message);
    await reply('❌ Could not get a picture right now. Try again in a moment.');
  }
}

// name, API type, menu section, caption
const PICTURES = [
  { name: 'foxgirl', aliases: ['kitsune', 'fox'], type: 'fox_girl', category: 'ANIME', description: 'Random fox girl picture', caption: '🦊' },
  { name: 'gecg', category: 'ANIME', type: 'gecg', description: 'Random catgirl picture', caption: '🐱' },
  { name: 'avatar', category: 'ANIME', type: 'avatar', description: 'Random anime avatar', caption: '🌸' },
  { name: 'woof', aliases: ['dog'], category: 'FUN', type: 'woof', description: 'Random dog picture', caption: '🐶' },
  { name: 'meow', aliases: ['cat'], category: 'FUN', type: 'meow', description: 'Random cat picture', caption: '🐱' },
  { name: 'goose', category: 'FUN', type: 'goose', description: 'Random goose picture', caption: '🪿' },
  { name: 'lizard', category: 'FUN', type: 'lizard', description: 'Random lizard picture', caption: '🦎' },
].map((p) => ({
  name: p.name,
  aliases: p.aliases || [],
  category: p.category,
  description: p.description,
  async run(ctx) {
    await sendPicture(ctx, p.type, p.caption);
  },
}));

// Reaction GIFs: mention someone to aim it at them
const REACTIONS = [
  { name: 'feed', type: 'feed', emoji: '🍜', verb: 'feeds', alone: 'Feeding time!' },
  { name: 'tickle', type: 'tickle', emoji: '🤭', verb: 'tickles', alone: 'Tickle tickle!' },
].map((r) => ({
  name: r.name,
  aliases: [],
  category: 'ANIME',
  description: `${r.name[0].toUpperCase()}${r.name.slice(1)} GIF (mention someone)`,
  async run(ctx) {
    const targets = mentionedJids(ctx.msg);
    const who = ctx.msg.pushName || 'Someone';
    const caption = targets.length
      ? `${r.emoji} *${who}* ${r.verb} ${targets.map((j) => `@${j.split('@')[0]}`).join(' ')}`
      : `${r.emoji} ${r.alone}`;
    await sendPicture(ctx, r.type, caption, targets);
  },
}));

const RANDOM_ANIME = ['fox_girl', 'gecg', 'avatar'];

export default [
  ...PICTURES,
  ...REACTIONS,
  {
    name: 'animepic',
    aliases: [],
    category: 'ANIME',
    description: 'Random anime picture',
    async run(ctx) {
      await sendPicture(ctx, RANDOM_ANIME[Math.floor(Math.random() * RANDOM_ANIME.length)], '🌸');
    },
  },
];
