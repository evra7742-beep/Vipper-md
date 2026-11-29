import * as baileysNs from '@whiskeysockets/baileys';
import pino from 'pino';
import { getSettings, updateSettings } from '../lib/settings.js';

// Loaded this way so the command still loads (and shows in the menu) even if
// lib/features.js is an older version without the saved-copy helper.
let getViewOnce = () => null;
let viewOnceCount = () => 0;
try {
  const mod = await import('../lib/features.js');
  if (typeof mod.getViewOnce === 'function') getViewOnce = mod.getViewOnce;
  if (typeof mod.viewOnceCount === 'function') viewOnceCount = mod.viewOnceCount;
  else console.error('[v1] lib/features.js is an old version: replace it with the latest one.');
} catch (err) {
  console.error('[v1] could not load lib/features.js:', err.message);
}

// What the view-once observer caught the moment messages arrived (observers/viewonce.js)
let getCaptured = () => null;
let capturedCount = () => 0;
let seenCount = () => 0;
let lastSeen = () => null;
try {
  const mod = await import('../observers/viewonce.js');
  getCaptured = mod.getCaptured;
  capturedCount = mod.capturedCount;
  seenCount = mod.seenCount;
  lastSeen = mod.lastSeen;
} catch {
  /* the command still works without the observer, just less reliably */
}

// Works with both Baileys 6.x (CommonJS) and 7.x (ESM)
const b =
  baileysNs.default && typeof baileysNs.default === 'object'
    ? baileysNs.default
    : baileysNs;
const { downloadMediaMessage, jidNormalizedUser } = b;

const ago = (t) => {
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  return min < 60 ? `${min}m ago` : `${Math.floor(min / 60)}h ago`;
};

export default {
  name: 'v1',
  aliases: ['vv', 'viewonce'],
  category: 'TOOLS',
  owner: true,
  description: 'Save a replied-to view once photo, video or voice note (owner only)',
  async run({ sock, sessionId, msg, from, text }) {
    // Results and errors go to your own chat, so the other person sees nothing
    const me = jidNormalizedUser(sock.user.id);
    const say = (t) => sock.sendMessage(me, { text: t });

    const send = async (kind, buffer, { caption = '', mimetype, ptt } = {}) => {
      if (kind === 'image') return sock.sendMessage(me, { image: buffer, caption });
      if (kind === 'video') return sock.sendMessage(me, { video: buffer, caption, mimetype });
      return sock.sendMessage(me, { audio: buffer, mimetype: mimetype || 'audio/ogg; codecs=opus', ptt: !!ptt });
    };

    try {
      // .v1 auto on / off : copy every view once message to your own chat as it arrives
      const words = String(text || '').trim().toLowerCase().split(/\s+/);
      if (words[0] === 'auto') {
        if (words[1] === 'on' || words[1] === 'off') {
          await updateSettings({ autoviewonce: words[1] === 'on' }, sessionId);
          return say(
            words[1] === 'on'
              ? '✅ Auto copy is ON. Every view once photo, video or voice note sent to this number is copied to this chat as it arrives.'
              : '✅ Auto copy is OFF.'
          );
        }
        const on = !!getSettings(sessionId).autoviewonce;
        return say(`Auto copy of view once messages is ${on ? 'ON ✅' : 'off'}.\nSend *.v1 auto on* or *.v1 auto off* to change it.`);
      }

      const m = msg.message?.ephemeralMessage?.message || msg.message;
      const ctx =
        m?.extendedTextMessage?.contextInfo ||
        m?.imageMessage?.contextInfo ||
        m?.videoMessage?.contextInfo;
      const quoted = ctx?.quotedMessage;

      if (!quoted) {
        return say('Reply to a view once photo, video or voice note with .v1\n\nTip: send *.v1 auto on* and every view once message is copied here by itself.');
      }

      // 1. Best: the copy the observer downloaded the moment the message arrived
      const cap = getCaptured(sessionId, ctx.stanzaId);
      console.log(`[v1:${sessionId}] looking for`, ctx.stanzaId, '| caught on arrival:', !!cap);
      if (cap) {
        return send(cap.kind, cap.buffer, { caption: cap.caption, mimetype: cap.mimetype, ptt: cap.ptt });
      }

      // 2. Otherwise try to download it now (from the saved or quoted copy)
      const saved = getViewOnce(sessionId, ctx.stanzaId);
      const source = saved?.message || quoted;

      const q = source.ephemeralMessage?.message || source;
      const wrapper =
        q.viewOnceMessage?.message ||
        q.viewOnceMessageV2?.message ||
        q.viewOnceMessageV2Extension?.message;
      const inner = wrapper || q;

      const media = inner.imageMessage || inner.videoMessage || inner.audioMessage;
      // Newer WhatsApp versions mark the media itself with viewOnce: true
      if (!media || !(wrapper || media.viewOnce || saved)) {
        return say('The replied message is not a view once photo, video or voice note.');
      }

      const target = {
        key: saved?.key || { remoteJid: from, id: ctx.stanzaId, participant: ctx.participant, fromMe: false },
        message: inner,
      };

      let buffer;
      try {
        buffer = await downloadMediaMessage(
          target,
          'buffer',
          {},
          { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage }
        );
      } catch (err) {
        if (!saved) {
          const last = lastSeen(sessionId);
          return say(
            "❌ I can't unlock that one.\n\n" +
              `View once messages the bot has seen since it started: ${seenCount(sessionId)}\n` +
              `Saved right now: ${capturedCount(sessionId)}\n` +
              `Last one: ${last ? `${last.kind}, ${ago(last.at)}, ${last.note}` : 'none yet'}\n\n` +
              'Ask the person to send a NEW one while the bot is online, wait a few seconds, then reply to it with .v1\n\n' +
              'If the "seen" number stays at 0 after that, WhatsApp is not delivering view once messages to this linked device, and nothing in the bot can change that.'
          );
        }
        throw err;
      }

      const kind = inner.imageMessage ? 'image' : inner.videoMessage ? 'video' : 'audio';
      await send(kind, buffer, { caption: media.caption || '', mimetype: media.mimetype, ptt: media.ptt });
    } catch (error) {
      console.error('v1 command error:', error);
      await say('❌ Could not save that media. It may already have expired.').catch(() => {});
    }
  },
};
