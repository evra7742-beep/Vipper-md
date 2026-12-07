// TEMPORARY: forward a post from your channel to your own chat and the bot replies with the ID
function find(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || obj instanceof Uint8Array || depth > 8) return null;
  if (obj.newsletterJid) return obj.newsletterJid;
  for (const v of Object.values(obj)) {
    const hit = find(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export function attach(sock, sessionId) {
  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const msg of messages) {
      if (!msg.key.fromMe || !msg.message) continue;
      const id = find(msg.message);
      if (!id) continue;
      console.log(`[channelid-temp] ${id}`);
      try {
        await sock.sendMessage(msg.key.remoteJid, { text: `✅ Channel ID:\n\n${id}` });
      } catch {}
    }
  });
}