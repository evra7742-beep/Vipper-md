// Observer: watches every incoming message on a linked number. When a view-once
// photo, video or voice note arrives, it downloads it right away, while the
// download link is still fresh, and keeps it in memory for a short time so the
// .v1 command can hand it over. Nothing is written to disk or to the database.
//
// With the "auto" switch on (.v1 auto on), it also sends a copy to the number's
// own chat the moment the view-once message arrives.

const MAX_FILE = 15 * 1024 * 1024; // biggest single item kept
const MAX_TOTAL = 80 * 1024 * 1024; // memory used for ALL numbers together
const MAX_ITEMS = 100;
const KEEP_MS = 30 * 60 * 1000; // items are forgotten after 30 minutes

const store = new Map(); // "session:messageId" -> { buffer, mimetype, kind, caption, ptt, at, who, chat }
const seen = new Map(); // session -> { at, kind, ok, note } (last view-once event, for diagnosis)
const counts = new Map(); // session -> how many view-once messages were seen since start
let total = 0;

const keyOf = (sessionId, id) => `${sessionId}:${id}`;

function drop(key) {
  const item = store.get(key);
  if (item) {
    total -= item.buffer.length;
    store.delete(key);
  }
}

function trim() {
  const now = Date.now();
  for (const [k, v] of store) if (now - v.at > KEEP_MS) drop(k);
  // oldest first (a Map keeps insertion order)
  while (store.size > MAX_ITEMS || total > MAX_TOTAL) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    drop(oldest);
  }
}

setInterval(trim, 5 * 60 * 1000).unref();

// ---------- Used by the .v1 command ----------
export const getCaptured = (sessionId, id) => {
  trim();
  return store.get(keyOf(sessionId, id)) || null;
};
export const capturedCount = (sessionId) =>
  [...store.keys()].filter((k) => k.startsWith(`${sessionId}:`)).length;
export const seenCount = (sessionId) => counts.get(sessionId) || 0;
export const lastSeen = (sessionId) => seen.get(sessionId) || null;

// ---------- Recognising a view-once message ----------
function findViewOnce(message) {
  const m = message?.ephemeralMessage?.message || message;
  const wrapper =
    m?.viewOnceMessage?.message ||
    m?.viewOnceMessageV2?.message ||
    m?.viewOnceMessageV2Extension?.message;
  const inner = wrapper || m;
  for (const key of ['imageMessage', 'videoMessage', 'audioMessage']) {
    const node = inner?.[key];
    if (node && (wrapper || node.viewOnce)) return { kind: key.replace('Message', ''), node };
  }
  return null;
}

// ---------- Plugged in by index.js for every linked number ----------
export function attach(sock, sessionId, { baileys, getSettings, logger }) {
  const { downloadMediaMessage, jidNormalizedUser } = baileys;
  const log = (...a) => console.log(`[viewonce:${sessionId}]`, ...a);

  async function handle(msg, type) {
    // Messages that arrive empty (could not be opened) are noted, for diagnosis
    if (!msg.message) {
      if (msg.messageStubType) {
        seen.set(sessionId, { at: Date.now(), kind: '?', ok: false, note: `arrived empty (stub ${msg.messageStubType}, ${type})` });
      }
      return;
    }

    const found = findViewOnce(msg.message);
    if (!found) return;
    if (msg.key.fromMe) return; // only what other people sent to this number

    counts.set(sessionId, (counts.get(sessionId) || 0) + 1);
    const size = Number(found.node.fileLength?.toString?.() ?? found.node.fileLength ?? 0) || 0;

    if (size > MAX_FILE) {
      seen.set(sessionId, { at: Date.now(), kind: found.kind, ok: false, note: 'too big to keep' });
      log(`view-once ${found.kind} is too big to keep (${Math.round(size / 1048576)} MB)`);
      return;
    }

    let buffer;
    try {
      buffer = await downloadMediaMessage(
        { key: msg.key, message: msg.message },
        'buffer',
        {},
        { logger, reuploadRequest: sock.updateMediaMessage }
      );
    } catch (err) {
      seen.set(sessionId, { at: Date.now(), kind: found.kind, ok: false, note: `download failed: ${err.message}` });
      log(`view-once ${found.kind} arrived but could not be downloaded:`, err.message);
      return;
    }
    if (buffer.length > MAX_FILE) {
      seen.set(sessionId, { at: Date.now(), kind: found.kind, ok: false, note: 'too big to keep' });
      return;
    }

    const item = {
      buffer,
      kind: found.kind,
      mimetype: found.node.mimetype || undefined,
      caption: found.node.caption || '',
      ptt: !!found.node.ptt,
      at: Date.now(),
      who: msg.pushName || String(msg.key.participant || msg.key.remoteJid || '').split('@')[0],
      chat: msg.key.remoteJid,
    };
    drop(keyOf(sessionId, msg.key.id));
    store.set(keyOf(sessionId, msg.key.id), item);
    total += buffer.length;
    trim();

    seen.set(sessionId, { at: Date.now(), kind: found.kind, ok: true, note: 'saved' });
    log(`captured a view-once ${found.kind} (${Math.max(1, Math.round(buffer.length / 1024))} KB) from ${item.who}`);

    // Optional: send a copy to this number's own chat straight away
    if (getSettings(sessionId).autoviewonce) {
      const me = jidNormalizedUser(sock.user.id);
      const caption = `👁️ View once from ${item.who}${item.caption ? `\n${item.caption}` : ''}`;
      try {
        if (item.kind === 'image') await sock.sendMessage(me, { image: buffer, caption });
        else if (item.kind === 'video') await sock.sendMessage(me, { video: buffer, caption, mimetype: item.mimetype });
        else {
          await sock.sendMessage(me, { text: caption });
          await sock.sendMessage(me, { audio: buffer, mimetype: item.mimetype || 'audio/ogg; codecs=opus', ptt: item.ptt });
        }
      } catch (err) {
        log('could not send the copy to your own chat:', err.message);
      }
    }
  }

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      try {
        await handle(msg, type);
      } catch (err) {
        console.error(`[viewonce:${sessionId}] error:`, err.message);
      }
    }
  });

  log('watching for view-once messages');
}
