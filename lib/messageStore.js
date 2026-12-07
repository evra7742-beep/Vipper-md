// Keeps recent incoming messages in memory, per linked number:
//  1. so WhatsApp can ask for a message again when it could not be read (getMessage), and
//  2. so !vv can find the ORIGINAL view once message (replies only carry a stripped copy).
// View once photos, videos and voice notes are also saved the moment they arrive,
// because once the phone opens them WhatsApp may delete the file.
// Everything stays in memory only: nothing is written to disk or sent anywhere.

const MESSAGE_LIMIT = 1500;
const VIEWONCE_LIMIT = 30;
const VIEWONCE_TTL = 60 * 60 * 1000; // 1 hour
const VIEWONCE_MAX_BYTES = 25 * 1024 * 1024;

const silentLogger = {
  level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
  child() { return silentLogger; },
};

const stores = new Map(); // sessionId -> { messages: Map, viewOnce: Map }
function store(id) {
  if (!stores.has(id)) stores.set(id, { messages: new Map(), viewOnce: new Map() });
  return stores.get(id);
}

// Forgets everything kept in memory for a number (used when it is unlinked)
export function clearMessageStore(id) {
  stores.delete(id);
}

const userPart = (j) => String(j || '').split('@')[0].split(':')[0];
const aliasSet = (jids) => new Set(jids.filter(Boolean).map(userPart));

// Looks through the wrappers around a message and reports what is inside
export function unwrapViewOnce(message) {
  let cur = message;
  let viewOnce = false;
  for (let i = 0; i < 6 && cur; i++) {
    const vo = cur.viewOnceMessage || cur.viewOnceMessageV2 || cur.viewOnceMessageV2Extension;
    if (vo?.message) { viewOnce = true; cur = vo.message; continue; }
    const wrap = cur.ephemeralMessage || cur.documentWithCaptionMessage;
    if (wrap?.message) { cur = wrap.message; continue; }
    break;
  }
  const type = cur?.imageMessage ? 'image' : cur?.videoMessage ? 'video' : cur?.audioMessage ? 'audio' : null;
  const media = type ? cur[`${type}Message`] : null;
  return { cur, type, media, viewOnce: viewOnce || !!media?.viewOnce };
}

export function rememberMessage(id, msg) {
  const key = msg?.key;
  if (!key?.id || !msg.message) return;
  const { messages } = store(id);
  messages.delete(key.id);
  messages.set(key.id, { message: msg.message, jids: aliasSet([key.remoteJid, key.remoteJidAlt]) });
  while (messages.size > MESSAGE_LIMIT) messages.delete(messages.keys().next().value);
}

// For Baileys' getMessage option
export function getStoredMessage(id, key) {
  const { messages } = store(id);
  const entry = key?.id ? messages.get(key.id) : null;
  if (!entry) return undefined;
  const wanted = aliasSet([key.remoteJid, key.remoteJidAlt]);
  if (wanted.size && entry.jids.size && ![...wanted].some((j) => entry.jids.has(j))) return undefined;
  messages.delete(key.id);
  messages.set(key.id, entry);
  return entry.message;
}

function pruneViewOnce(map) {
  const now = Date.now();
  for (const [k, v] of map) if (now - v.at > VIEWONCE_TTL) map.delete(k);
  while (map.size > VIEWONCE_LIMIT) map.delete(map.keys().next().value);
}

export function getViewOnceCopy(id, messageId) {
  const { viewOnce } = store(id);
  pruneViewOnce(viewOnce);
  return viewOnce.get(messageId) || null;
}

async function saveViewOnce(sock, id, m, u, downloadMediaMessage) {
  try {
    const buffer = await downloadMediaMessage(
      { key: m.key, message: u.cur },
      'buffer',
      {},
      { logger: silentLogger, reuploadRequest: (msg) => sock.updateMediaMessage(msg) }
    );
    if (!buffer?.length) { console.log(`[${id}] [viewonce] downloaded nothing`); return; }
    if (buffer.length > VIEWONCE_MAX_BYTES) { console.log(`[${id}] [viewonce] too big to keep (${Math.round(buffer.length / 1024)} KB)`); return; }
    const { viewOnce } = store(id);
    viewOnce.set(m.key.id, {
      buffer,
      type: u.type,
      mimetype: u.media.mimetype,
      caption: u.media.caption || '',
      ptt: !!u.media.ptt,
      chat: m.key.remoteJid,
      participant: m.key.participant || m.key.participantAlt || '',
      at: Date.now(),
    });
    pruneViewOnce(viewOnce);
    console.log(`[${id}] [viewonce] saved ${u.type} (${Math.round(buffer.length / 1024)} KB)`);
  } catch (err) {
    console.error(`[${id}] [viewonce] could not save it:`, err?.message || err);
  }
}

// Call once per socket
export function attachMessageStore(sock, id, baileys) {
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages) {
      try {
        rememberMessage(id, m);
        if (m.key?.fromMe || !m.message) continue;
        const u = unwrapViewOnce(m.message);
        if (!u.type || !u.viewOnce) continue;
        console.log(`[${id}] [viewonce] incoming ${u.type}, saving it now`);
        saveViewOnce(sock, id, m, u, baileys.downloadMediaMessage);
      } catch (err) {
        console.error(`[${id}] [viewonce] store error:`, err?.message || err);
      }
    }
  });
}
