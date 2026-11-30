import * as baileysNs from '@whiskeysockets/baileys';
import { getStoredMessage, getViewOnceCopy, unwrapViewOnce } from '../lib/messageStore.js';

// Works with both Baileys 6.x (CommonJS) and 7.x (ESM)
const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadMediaMessage, downloadContentFromMessage, jidNormalizedUser, normalizeMessageContent } = baileys;

const silentLogger = {
  level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
  child() { return silentLogger; },
};

const numberOf = (jid) => String(jid || '').split('@')[0].split(':')[0];

export default {
  name: 'vv',
  aliases: ['viewonce', 'vo', 'rvo', 'v', 'unlock', 'reveal'],
  category: 'GENERAL',
  owner: true, // only the linked number's owner can use it
  description: 'Save a view once photo, video or voice note to your own chat',

  async run({ sock, sessionId, msg, from, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';
    const dm = jidNormalizedUser(sock.user.id); // results always go to your own chat
    const tell = (text) => sock.sendMessage(dm, { text }).catch(() => {});
    const react = (emoji) => sock.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
    const notes = [];

    try {
      const own = (normalizeMessageContent && normalizeMessageContent(msg.message)) || msg.message || {};
      const ctx = Object.values(own).find((v) => v && typeof v === 'object' && v.contextInfo?.stanzaId)?.contextInfo;
      if (!ctx?.stanzaId) return reply(`Reply to a view once photo, video or voice note with ${p}vv`);

      let buffer = null;
      let found = null; // { type, media: { mimetype, caption, ptt } }

      // 1) the copy saved the moment the message arrived
      const copy = getViewOnceCopy(sessionId, ctx.stanzaId);
      if (copy) {
        notes.push('saved copy: yes');
        buffer = copy.buffer;
        found = { type: copy.type, media: { mimetype: copy.mimetype, caption: copy.caption, ptt: copy.ptt } };
      } else {
        notes.push('saved copy: no');
      }

      // 2) otherwise try to download it now, from the stored original or the quoted copy
      if (!buffer) {
        const key = {
          remoteJid: from,
          id: ctx.stanzaId,
          ...(ctx.participant ? { participant: ctx.participant } : {}),
          ...(msg.key.remoteJidAlt ? { remoteJidAlt: msg.key.remoteJidAlt } : {}),
        };
        const sources = [
          ['original copy', getStoredMessage(sessionId, key)],
          ['quoted copy', ctx.quotedMessage],
        ].filter(([, m]) => m);
        if (!sources.length) notes.push('The bot has no copy of that message (it arrived before the bot was running).');

        for (const [label, source] of sources) {
          const u = unwrapViewOnce(source);
          if (!u.type) { notes.push(`${label}: no photo/video/voice inside`); continue; }
          notes.push(`${label}: ${u.type}${u.viewOnce ? ' (view once)' : ''}, mediaKey ${u.media.mediaKey ? 'yes' : 'NO'}, directPath ${u.media.directPath ? 'yes' : 'NO'}`);
          try {
            buffer = await downloadMediaMessage({ key, message: u.cur }, 'buffer', {}, {
              logger: silentLogger,
              reuploadRequest: (m) => sock.updateMediaMessage(m),
            });
          } catch (e1) {
            notes.push(`${label} download error: ${e1?.message || e1}`);
            try {
              const stream = await downloadContentFromMessage(u.media, u.type);
              const chunks = [];
              for await (const chunk of stream) chunks.push(chunk);
              buffer = Buffer.concat(chunks);
            } catch (e2) {
              notes.push(`${label} retry error: ${e2?.message || e2}`);
              buffer = null;
            }
          }
          if (Buffer.isBuffer(buffer) && buffer.length) { found = { type: u.type, media: u.media }; break; }
          buffer = null;
        }
      }

      if (!buffer || !found) throw new Error('Could not get the media');

      const caption =
        `🔓 View once saved\n💬 Chat: ${numberOf(from)}` +
        (ctx.participant ? `\n👤 Sender: ${numberOf(ctx.participant)}` : '') +
        (found.media.caption ? `\n📝 ${found.media.caption}` : '');

      if (found.type === 'image') {
        await sock.sendMessage(dm, { image: buffer, caption, mimetype: found.media.mimetype || 'image/jpeg' });
      } else if (found.type === 'video') {
        await sock.sendMessage(dm, { video: buffer, caption, mimetype: found.media.mimetype || 'video/mp4' });
      } else {
        await sock.sendMessage(dm, { audio: buffer, mimetype: found.media.mimetype || 'audio/ogg; codecs=opus', ptt: !!found.media.ptt });
        await sock.sendMessage(dm, { text: caption });
      }
      await react('🔓');
    } catch (e) {
      await tell(
        `❌ ${p}vv failed\n💬 Chat: ${numberOf(from)}\n⚠️ ${e?.message || e}\n\n🔎 Details:\n${notes.join('\n') || '(none)'}\n\n` +
          '💡 Reply to the view once BEFORE opening it on your phone, and make sure the bot was online when it arrived.'
      );
      await react('❌');
    }
  },
};
