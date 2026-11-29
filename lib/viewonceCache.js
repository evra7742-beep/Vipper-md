import * as baileysNs from '@whiskeysockets/baileys';

// Works with both Baileys 6.x (CommonJS) and 7.x (ESM)
const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadContentFromMessage } = baileys;

const WRAPPERS = ['viewOnceMessageV2', 'viewOnceMessageV2Extension', 'viewOnceMessage'];
const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio' };

const TTL = 60 * 60 * 1000; // keep a copy for 1 hour
const MAX_ITEMS = 30;
const MAX_BYTES = 25 * 1024 * 1024;

// "<sessionId>:<messageId>" -> { buffer, type, caption, mimetype, ptt, at }
const cache = new Map();

// Returns { type, content } if this message is a view once photo/video/voice note
export function findViewOnce(m) {
  if (!m) return null;
  const wrapper = WRAPPERS.find((w) => m[w]);
  const inner = wrapper ? m[wrapper].message : m;
  const key = Object.keys(MEDIA).find((k) => inner?.[k]);
  if (!key) return null;
  if (!wrapper && !inner[key].viewOnce) return null;
  return { type: MEDIA[key], content: inner[key] };
}

export async function download(content, type) {
  const stream = await downloadContentFromMessage(content, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function prune() {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > TTL) cache.delete(k);
  while (cache.size > MAX_ITEMS) cache.delete(cache.keys().next().value);
}

export function cachedIds(sessionId) {
  return [...cache.keys()].filter((k) => k.startsWith(`${sessionId}:`)).map((k) => k.slice(sessionId.length + 1));
}

export function getCached(sessionId, messageId) {
  prune();
  return cache.get(`${sessionId}:${messageId}`) || null;
}

// Call once per socket. Saves a temporary in-memory copy of view once media the
// moment it arrives, because WhatsApp often strips it from replies afterwards.
// Nothing is sent anywhere and nothing is written to disk.
export function attachViewOnce(sock, sessionId) {
  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const msg of messages) {
      try {
        if (!msg.key.id) continue;
        const m = msg.message?.ephemeralMessage?.message || msg.message;
        const hit = findViewOnce(m);

        // Debug line: shows up for anything that looks like a view once, or an empty message
        const top = msg.message ? Object.keys(msg.message) : [];
        if (hit || !msg.message || top.some((k) => /viewonce/i.test(k))) {
          console.log(
            `[${sessionId}] [viewonce] ${msg.key.fromMe ? 'FROM ME (skipped)' : 'incoming'} id=${msg.key.id} keys=${top.join(',') || 'none'} stub=${msg.messageStubType ?? '-'} detected=${!!hit}`
          );
        }

        if (msg.key.fromMe || !hit) continue;

        const buffer = await download(hit.content, hit.type);
        if (!buffer.length || buffer.length > MAX_BYTES) continue;

        cache.set(`${sessionId}:${msg.key.id}`, {
          buffer,
          type: hit.type,
          caption: hit.content.caption || '',
          mimetype: hit.content.mimetype,
          ptt: !!hit.content.ptt,
          at: Date.now(),
        });
        prune();
        console.log(`[${sessionId}] view once saved (${hit.type}, ${Math.round(buffer.length / 1024)} KB)`);
      } catch (err) {
        console.error(`[${sessionId}] view once capture failed:`, err?.message || err);
      }
    }
  });
}
