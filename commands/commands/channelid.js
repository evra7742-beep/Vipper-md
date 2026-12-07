// TEMPORARY: reply to a post forwarded from your channel with !channelid
function find(obj) {
  if (!obj || typeof obj !== 'object' || obj instanceof Uint8Array) return null;
  if (obj.newsletterJid) return obj.newsletterJid;
  for (const v of Object.values(obj)) {
    const hit = find(v);
    if (hit) return hit;
  }
  return null;
}

export default {
  name: 'channelid',
  category: 'GENERAL',
  hidden: true,
  owner: true,
  description: 'Temporary: show a channel ID',
  async run({ msg, reply }) {
    const id = find(msg.message);
    await reply(
      id
        ? `✅ Channel ID:\n\n${id}`
        : '❌ No channel ID found. Reply to a post that was forwarded from your channel.'
    );
  },
};