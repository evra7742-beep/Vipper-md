import * as baileysNs from '@whiskeysockets/baileys';
import { findViewOnce, download, getCached, cachedIds, numberOf } from '../lib/viewonceCache.js';

const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { jidNormalizedUser } = baileys;

export default {
  name: 'viewonce',
  aliases: ['vv', 'v', 'unlock', 'reveal'],
  owner: true, // only the linked number's owner (the actual recipient) can use it

  async run({ sock, sessionId, msg, from, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';

    const m = msg.message?.ephemeralMessage?.message || msg.message;
    const ctx = m?.extendedTextMessage?.contextInfo;
    if (!ctx?.quotedMessage) {
      return reply(`Reply to a view once photo, video or voice note with ${p}viewonce`);
    }

    // 1) Copy saved when the message arrived (most reliable)
    let item = ctx.stanzaId ? getCached(sessionId, ctx.stanzaId) : null;

    // 2) Fallback: try to download the quoted message itself
    if (!item) {
      console.log(`[${sessionId}] [viewonce] no saved copy for ${ctx.stanzaId}. Saved ids: [${cachedIds(sessionId).join(', ')}]`);
      console.log(`[${sessionId}] [viewonce] quoted keys:`, Object.keys(ctx.quotedMessage));

      const hit = findViewOnce(ctx.quotedMessage);
      if (!hit) {
        return reply(
          '❌ I can’t see a view once in that message. I can only unlock view once messages that arrived while the bot was online, and WhatsApp removes the media from replies to ones you already opened.'
        );
      }
      try {
        const key = {
          remoteJid: from,
          id: ctx.stanzaId,
          fromMe: false,
          participant: ctx.participant,
        };
        const buffer = await download(sock, key, hit.content, hit.type);
        if (!buffer?.length) throw new Error('empty');
        const who = ctx.participant || from;
        item = {
          buffer,
          type: hit.type,
          caption: hit.content.caption || '',
          mimetype: hit.content.mimetype,
          ptt: !!hit.content.ptt,
          fromName: '',
          fromNumber: numberOf(who),
        };
      } catch (err) {
        console.error(`[${sessionId}] [viewonce] download failed:`, err?.message || err);
        return reply(
          '❌ Couldn’t unlock it. I have no saved copy of this one, and WhatsApp no longer lets me download it (it was probably opened already, or arrived before the bot saved it). Ask for a new view once, and run this command *before* you open it.'
        );
      }
    }

    // Sent to the owner's own chat so it never lands in a group by accident
    const me = jidNormalizedUser(sock.user.id);
    const sender = [item.fromName, item.fromNumber && `+${item.fromNumber}`].filter(Boolean).join(' ');
    const caption = `👁️ View once${sender ? ` from ${sender}` : ''}${item.caption ? `\n\n${item.caption}` : ''}`;

    if (item.type === 'image') await sock.sendMessage(me, { image: item.buffer, caption });
    else if (item.type === 'video') await sock.sendMessage(me, { video: item.buffer, caption });
    else {
      await sock.sendMessage(me, { audio: item.buffer, mimetype: item.mimetype || 'audio/ogg; codecs=opus', ptt: item.ptt });
      if (sender) await sock.sendMessage(me, { text: caption });
    }

    await reply('✅ Unlocked. I sent it to your own chat.');
  },
};
