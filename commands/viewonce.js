import * as baileysNs from '@whiskeysockets/baileys';
import { findViewOnce, download, getCached, cachedIds } from '../lib/viewonceCache.js';

const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { jidNormalizedUser } = baileys;

export default {
  name: 'viewonce',
  aliases: ['vv', 'unlock', 'reveal'],
  owner: true, // only the linked number's owner (the actual recipient) can use it

  async run({ sock, sessionId, msg, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';

    const m = msg.message?.ephemeralMessage?.message || msg.message;
    const ctx = m?.extendedTextMessage?.contextInfo;
    if (!ctx?.quotedMessage) {
      return reply(`Reply to a view once photo, video or voice note with ${p}viewonce`);
    }

    // 1) Copy saved when the message arrived (most reliable)
    let item = ctx.stanzaId ? getCached(sessionId, ctx.stanzaId) : null;

    // 2) Fallback: try the quoted message itself
    if (!item) {
      console.log(`[${sessionId}] [viewonce] no saved copy for ${ctx.stanzaId}. Saved ids: [${cachedIds(sessionId).join(', ')}]`);
      const hit = findViewOnce(ctx.quotedMessage);
      if (!hit) {
        console.log(`[${sessionId}] viewonce: quoted message was`, Object.keys(ctx.quotedMessage));
        return reply(
          '❌ I don’t have that message. I can only unlock view once messages that arrived while the bot was online, and WhatsApp removes the media from replies to ones you already opened.'
        );
      }
      try {
        const buffer = await download(hit.content, hit.type);
        if (!buffer.length) throw new Error('empty');
        item = {
          buffer,
          type: hit.type,
          caption: hit.content.caption || '',
          mimetype: hit.content.mimetype,
          ptt: !!hit.content.ptt,
        };
      } catch (err) {
        console.error(`[${sessionId}] viewonce: no saved copy and download failed:`, err?.message || err);
        return reply(
          '❌ Couldn’t unlock it. I have no saved copy of this one, and WhatsApp no longer lets me download it (it was probably opened already, or arrived before the bot saved it). Ask for a new view once, and run this command *before* you open it.'
        );
      }
    }

    // Sent to the owner's own chat so it never lands in a group by accident
    const me = jidNormalizedUser(sock.user.id);
    if (item.type === 'image') await sock.sendMessage(me, { image: item.buffer, caption: item.caption });
    else if (item.type === 'video') await sock.sendMessage(me, { video: item.buffer, caption: item.caption });
    else await sock.sendMessage(me, { audio: item.buffer, mimetype: item.mimetype || 'audio/ogg; codecs=opus', ptt: item.ptt });

    await reply('✅ Unlocked. I sent it to your own chat.');
  },
};
