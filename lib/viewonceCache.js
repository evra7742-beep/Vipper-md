// Auto-saves incoming view once messages (kept under this file name so the
// existing `import { attachViewOnce } from './lib/viewonceCache.js'` in index.js still works)
import * as baileysNs from '@whiskeysockets/baileys';

// Works with both Baileys 6.x (CommonJS) and 7.x (ESM)
const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadMediaMessage, jidNormalizedUser } = baileys;

async function viewOnceObserver(sock, msg, { from, isGroup }) {
  try {
    const message = msg.message;
    if (!message) return;

    // Detect view once in ALL possible locations
    let viewOnceInner = null;

    if (message.viewOnceMessage?.message) {
      viewOnceInner = message.viewOnceMessage.message;
    } else if (message.viewOnceMessageV2?.message) {
      viewOnceInner = message.viewOnceMessageV2.message;
    } else if (message.viewOnceMessageV2Extension?.message) {
      viewOnceInner = message.viewOnceMessageV2Extension.message;
    }

    if (!viewOnceInner) return;

    // Get media type
    let mediaType = null;
    let mediaMessage = null;

    if (viewOnceInner.imageMessage) {
      mediaType = 'image';
      mediaMessage = viewOnceInner.imageMessage;
    } else if (viewOnceInner.videoMessage) {
      mediaType = 'video';
      mediaMessage = viewOnceInner.videoMessage;
    } else if (viewOnceInner.audioMessage) {
      mediaType = 'audio';
      mediaMessage = viewOnceInner.audioMessage;
    }

    if (!mediaType || !mediaMessage) return;

    const sender = msg.key.participant || msg.key.remoteJid;
    const senderName = msg.pushName || sender?.split('@')[0] || 'Unknown';
    // CHANGED: sent to the linked number's own chat (was OWNER_NUMBER)
    const ownerJid = jidNormalizedUser(sock.user.id);
    const chatType = isGroup ? '👥 Group' : '👤 Private';

    console.log(`👁️ View once detected: ${mediaType} from ${sender}`);

    const caption =
      `⚡️ *View Once Auto-Saved!*\n\n` +
      `👤 *From:* ${senderName}\n` +
      `📍 *Chat:* ${chatType}\n` +
      `📱 *Number:* +${sender?.split('@')[0]}\n\n` +
      `_Auto-saved by ngoge-shan MD⚡`;

    // Download media
    const buffer = await downloadMediaMessage(
      {
        key: msg.key,
        message: {
          [`${mediaType}Message`]: mediaMessage,
        },
      },
      'buffer',
      {},
      {
        logger: {
          debug: () => {},
          info: () => {},
          warn: () => {},
          error: () => {},
        },
        reuploadRequest: sock.updateMediaMessage,
      }
    );

    if (!buffer || buffer.length === 0) {
      console.log('⚠️ Empty buffer for view once');
      return;
    }

    console.log(`✅ Downloaded view once: ${buffer.length} bytes`);

    // Send to owner
    if (mediaType === 'image') {
      await sock.sendMessage(ownerJid, {
        image: buffer,
        caption: caption,
        mimetype: mediaMessage.mimetype || 'image/jpeg',
      });
    } else if (mediaType === 'video') {
      await sock.sendMessage(ownerJid, {
        video: buffer,
        caption: caption,
        mimetype: mediaMessage.mimetype || 'video/mp4',
      });
    } else if (mediaType === 'audio') {
      await sock.sendMessage(ownerJid, {
        audio: buffer,
        mimetype: mediaMessage.mimetype || 'audio/mpeg',
        pttAudio: mediaMessage.ptt || false,
      });
    }

    // React with ⚡️
    await sock.sendMessage(from, {
      react: {
        text: '⚡️',
        key: msg.key,
      },
    });

    console.log(`✅ View once saved and sent to owner`);

  } catch (err) {
    console.error('❌ ViewOnce observer error:', err.message);
  }
}

// Hook for index.js: runs the observer on every new incoming message of this number
export function attachViewOnce(sock, sessionId) {
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      const from = msg.key?.remoteJid;
      if (!from || from === 'status@broadcast') continue;
      await viewOnceObserver(sock, msg, { from, isGroup: from.endsWith('@g.us') });
    }
  });
}
