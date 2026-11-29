import * as baileysNs from '@whiskeysockets/baileys';

// Works with both Baileys 6.x (CommonJS) and 7.x (ESM)
const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadContentFromMessage, jidNormalizedUser } = baileys;

const WRAPPERS = ['viewOnceMessageV2', 'viewOnceMessageV2Extension', 'viewOnceMessage'];
const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' };

async function download(content, type) {
  const stream = await downloadContentFromMessage(content, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default {
  name: 'viewonce',
  aliases: ['vv', 'unlock', 'reveal'],
  owner: true, // only the linked number's owner (the actual recipient) can use it

  async run({ sock, msg, reply, config }) {
    const p = [config.prefix].flat()[0] || '!';

    const m = msg.message?.ephemeralMessage?.message || msg.message;
    const quoted = m?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (!quoted) return reply(`Reply to a view once photo, video or voice note with ${p}viewonce`);

    // Is it view once? (wrapped, or flagged on the media itself)
    const wrapper = WRAPPERS.find((w) => quoted[w]);
    const inner = wrapper ? quoted[wrapper].message : quoted;
    const key = Object.keys(MEDIA).find((k) => inner?.[k]);
    if (!key) return reply('❌ That isn’t a photo, video or voice note.');
    if (!wrapper && !inner[key].viewOnce) return reply('❌ That isn’t a view once message.');

    const content = inner[key];
    const type = MEDIA[key];

    let buffer;
    try {
      buffer = await download(content, type);
      if (!buffer.length) throw new Error('empty');
    } catch {
      return reply('❌ Couldn’t unlock it. WhatsApp may have already removed the media, or it was opened and expired.');
    }

    // Sent to the owner's own chat so it never lands in a group by accident
    const me = jidNormalizedUser(sock.user.id);
    const caption = content.caption || '';

    if (type === 'image') await sock.sendMessage(me, { image: buffer, caption });
    else if (type === 'video') await sock.sendMessage(me, { video: buffer, caption });
    else await sock.sendMessage(me, { audio: buffer, mimetype: content.mimetype || 'audio/ogg; codecs=opus', ptt: !!content.ptt });

    await reply('✅ Unlocked. I sent it to your own chat.');
  },
};
