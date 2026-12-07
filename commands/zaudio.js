import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import * as baileysNs from '@whiskeysockets/baileys';

const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadMediaMessage } = baileys;

const MAX_SECONDS = 300; // longest audio it will process
const MAX_BYTES = 20 * 1024 * 1024;

// ---------- Helpers ----------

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

function ctxOf(m) {
  if (!m) return undefined;
  for (const k of Object.keys(m)) {
    const c = m[k]?.contextInfo;
    if (c) return c;
  }
  return undefined;
}

// Finds an audio or video in the command message or in the message it replies to
function findAudio(msg) {
  const top = unwrap(msg.message);
  const ctx = ctxOf(top);
  const quoted = unwrap(ctx?.quotedMessage);
  const candidates = [
    { m: top, key: msg.key },
    { m: quoted, key: { remoteJid: msg.key.remoteJid, id: ctx?.stanzaId, participant: ctx?.participant } },
  ];
  for (const { m, key } of candidates) {
    if (!m) continue;
    for (const kind of ['audioMessage', 'videoMessage']) {
      if (m[kind]) return { kind, node: m[kind], message: { key, message: m } };
    }
  }
  return null;
}

function quotedText(msg) {
  const q = unwrap(ctxOf(unwrap(msg.message))?.quotedMessage);
  return q?.conversation || q?.extendedTextMessage?.text || '';
}

function runFfmpeg(input, filter) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomBytes(6).toString('hex');
    const inFile = path.join(os.tmpdir(), `fx-${id}.bin`);
    const outFile = path.join(os.tmpdir(), `fx-${id}-out.mp3`);
    const cleanup = () => {
      fs.rm(inFile, { force: true }, () => {});
      fs.rm(outFile, { force: true }, () => {});
    };
    fs.writeFileSync(inFile, input);
    const p = spawn('ffmpeg', ['-y', '-i', inFile, '-vn', '-af', filter, '-b:a', '128k', outFile], {
      stdio: 'ignore',
    });
    const timer = setTimeout(() => p.kill('SIGKILL'), 90000);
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

// ---------- The effects ----------
// name -> [ffmpeg filter, what it does]
const BASE = 'aresample=44100';
const EFFECTS = {
  deep: [`${BASE},asetrate=35280,atempo=1.25,aresample=44100`, 'Deeper voice'],
  smooth: ['lowpass=f=4000,acompressor=threshold=-18dB:ratio=3', 'Softer, smoother sound'],
  fat: [`${BASE},asetrate=39690,atempo=1.1111,aresample=44100,bass=g=6`, 'Fat, heavy voice'],
  blown: ['volume=8dB,acrusher=level_in=4:level_out=4:bits=6:mode=lin:aa=1', 'Blown-out speaker'],
  radio: ['highpass=f=500,lowpass=f=3000,acompressor=ratio=6', 'Old radio'],
  robot: ["afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75", 'Robot voice'],
  chipmunk: [`${BASE},asetrate=66150,atempo=0.6667,aresample=44100`, 'High squeaky voice'],
  nightcore: [`${BASE},asetrate=55125,aresample=44100`, 'Faster and higher'],
  earrape: ['volume=12dB,acrusher=level_in=4:level_out=4:bits=8:mode=log', 'VERY loud and distorted'],
  bass: ['bass=g=20:f=110:w=0.6', 'Bass boost'],
  slow: ['atempo=0.7', 'Slower'],
  fast: ['atempo=1.6', 'Faster'],
  baby: [`${BASE},asetrate=79380,atempo=0.5556,aresample=44100`, 'Baby voice'],
  demon: [`${BASE},asetrate=26460,atempo=1.6667,aresample=44100,aecho=0.8:0.88:60:0.4`, 'Demon voice'],
};

function makeEffect(name, filter, about) {
  return {
    name,
    category: 'AUDIO EFFECTS',
    description: `${about} (reply to an audio or voice note)`,
    async run({ sock, msg, from, reply }) {
      const found = findAudio(msg);
      if (!found) return reply(`Reply to an audio, voice note or video with !${name}`);
      if (Number(found.node.seconds || 0) > MAX_SECONDS) {
        return reply(`❌ That is too long. Keep it under ${MAX_SECONDS / 60} minutes.`);
      }
      try {
        const input = await downloadMediaMessage(found.message, 'buffer', {});
        if (input.length > MAX_BYTES) return reply('❌ That file is too big.');
        const out = await runFfmpeg(input, filter);
        await sock.sendMessage(from, { audio: out, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      } catch (e) {
        await reply(
          e?.message === 'NOFFMPEG'
            ? '❌ ffmpeg is not installed on the server.'
            : '❌ Could not apply that effect to this audio.'
        );
      }
    },
  };
}

const list = Object.entries(EFFECTS).map(([name, [filter, about]]) => makeEffect(name, filter, about));

// "reverse" already exists in tools.js as a TEXT command. This one does both:
// reply to audio and it reverses the sound, otherwise it reverses text like before.
const audioReverse = makeEffect('reverse', 'areverse', 'Play audio backwards');
const reverseAudio = audioReverse.run;
audioReverse.description = 'Reverse text, or play audio backwards (reply to an audio)';
audioReverse.run = async (ctx) => {
  if (findAudio(ctx.msg)) return reverseAudio(ctx);
  const t = ctx.args.length ? ctx.args.join(' ') : quotedText(ctx.msg);
  if (!t) return ctx.reply('Type some text, or reply to an audio. Example: !reverse hello');
  await ctx.reply(Array.from(t).reverse().join(''));
};

export default [...list, audioReverse];
