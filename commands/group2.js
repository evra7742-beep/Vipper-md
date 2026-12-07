import * as baileysNs from '@whiskeysockets/baileys';

const baileys =
  baileysNs.default && typeof baileysNs.default === 'object' ? baileysNs.default : baileysNs;
const { downloadMediaMessage } = baileys;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const part = (j) => String(j || '').split('@')[0].split(':')[0];

// ---------- Helpers ----------

function unwrap(m) {
  for (let i = 0; i < 3; i++) {
    const n =
      m?.ephemeralMessage?.message ||
      m?.viewOnceMessage?.message ||
      m?.viewOnceMessageV2?.message ||
      m?.documentWithCaptionMessage?.message;
    if (!n) break;
    m = n;
  }
  return m;
}

function ctxOf(m) {
  if (!m) return undefined;
  for (const k of Object.keys(m)) {
    const c = m[k]?.contextInfo;
    if (c) return c;
  }
  return undefined;
}

function findImage(msg) {
  const top = unwrap(msg.message);
  const ctx = ctxOf(top);
  const quoted = unwrap(ctx?.quotedMessage);
  const candidates = [
    { m: top, key: msg.key },
    { m: quoted, key: { remoteJid: msg.key.remoteJid, id: ctx?.stanzaId, participant: ctx?.participant } },
  ];
  for (const { m, key } of candidates) {
    if (m?.imageMessage) return { message: { key, message: m } };
  }
  return null;
}

// Best phone number we can show for a member (some members only have a hidden ID)
function shownNumber(p) {
  const raw = p.phoneNumber || (String(p.id).endsWith('@s.whatsapp.net') ? p.id : null);
  return raw ? `+${part(raw)}` : '(hidden number)';
}

const isBot = (sock, p) => {
  const mine = [part(sock.user?.id), part(sock.user?.lid)].filter(Boolean);
  return [p.id, p.lid, p.phoneNumber].some((x) => x && mine.includes(part(x)));
};

// Every member as one entry per person, with all the IDs we know for them
const idsOf = (p) => [p.id, p.lid, p.phoneNumber].filter(Boolean).map(part);

function activityFor(sessionId, groupJid) {
  return globalThis.__vmActivity?.get(`${sessionId}:${groupJid}`) || null;
}

function countFor(entry, p) {
  return Math.max(0, ...idsOf(p).map((i) => entry.counts.get(i) || 0));
}

async function inChunks(list, size, fn) {
  for (let i = 0; i < list.length; i += size) {
    await fn(list.slice(i, i + size));
    if (i + size < list.length) await sleep(1500);
  }
}

// ---------- Commands ----------

export default [
  {
    name: 'poll',
    category: 'GROUP',
    description: 'Make a poll. Example: !poll Best fruit? | Mango | Banana | Apple',
    async run({ sock, from, text, reply }) {
      const [question, ...options] = text.split('|').map((s) => s.trim()).filter(Boolean);
      if (!question || options.length < 2) {
        return reply('Use: !poll Question | Option 1 | Option 2\nExample: !poll Best fruit? | Mango | Banana');
      }
      if (options.length > 12) return reply('❌ A poll can have at most 12 options.');
      await sock.sendMessage(from, { poll: { name: question, values: options, selectableCount: 1 } });
    },
  },
  {
    name: 'listadmin',
    category: 'GROUP',
    group: true,
    description: 'List the group admins (without tagging them)',
    async run({ sock, from, reply }) {
      const meta = await sock.groupMetadata(from);
      const admins = meta.participants.filter((p) => p.admin);
      const lines = admins.map(
        (p, i) => `${i + 1}. ${shownNumber(p)}${p.admin === 'superadmin' ? ' 👑' : ''}`
      );
      await reply(`👮 *Admins of ${meta.subject}* (${admins.length})\n\n${lines.join('\n')}`);
    },
  },
  {
    name: 'totalmembers',
    category: 'GROUP',
    group: true,
    description: 'Count the members of this group',
    async run({ sock, from, reply }) {
      const meta = await sock.groupMetadata(from);
      const admins = meta.participants.filter((p) => p.admin).length;
      await reply(
        `👥 *${meta.subject}*\n\nMembers: *${meta.participants.length}*\nAdmins: *${admins}*\nOther members: *${meta.participants.length - admins}*`
      );
    },
  },
  {
    name: 'getname',
    category: 'GROUP',
    group: true,
    description: 'Show the group name',
    async run({ sock, from, reply }) {
      const meta = await sock.groupMetadata(from);
      const made = meta.creation ? new Date(meta.creation * 1000).toDateString() : 'unknown';
      await reply(`📛 *${meta.subject}*\n🗓️ Created: ${made}`);
    },
  },
  {
    name: 'getdeskgc',
    category: 'GROUP',
    group: true,
    description: 'Show the group description',
    async run({ sock, from, reply }) {
      const meta = await sock.groupMetadata(from);
      await reply(meta.desc ? `📝 *Description*\n\n${meta.desc}` : '📝 This group has no description.');
    },
  },
  {
    name: 'getppgc',
    category: 'GROUP',
    group: true,
    description: 'Get the group photo',
    async run({ sock, msg, from, reply }) {
      const url = await sock.profilePictureUrl(from, 'image').catch(() => null);
      if (!url) return reply('❌ This group has no photo.');
      await sock.sendMessage(from, { image: { url }, caption: '🖼️ Group photo' }, { quoted: msg });
    },
  },
  {
    name: 'setppgc',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Set the group photo (reply to a photo)',
    async run({ sock, msg, from, reply }) {
      const found = findImage(msg);
      if (!found) return reply('Reply to a photo with !setppgc');
      try {
        const buf = await downloadMediaMessage(found.message, 'buffer', {});
        await sock.updateProfilePicture(from, buf);
        await reply('✅ Group photo updated.');
      } catch (err) {
        if (/not-authorized|forbidden/i.test(String(err?.message))) throw err;
        await reply('❌ Could not change the group photo.');
      }
    },
  },
  {
    name: 'vcf',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Export the group members as a contacts file',
    async run({ sock, msg, from, reply }) {
      const meta = await sock.groupMetadata(from);
      const cards = [];
      for (const p of meta.participants) {
        const raw = p.phoneNumber || (String(p.id).endsWith('@s.whatsapp.net') ? p.id : null);
        if (!raw) continue; // hidden numbers cannot be exported
        const n = part(raw);
        cards.push(`BEGIN:VCARD\nVERSION:3.0\nFN:${meta.subject} ${cards.length + 1}\nTEL;type=CELL;waid=${n}:+${n}\nEND:VCARD`);
      }
      if (!cards.length) return reply('❌ No phone numbers are visible in this group.');
      const skipped = meta.participants.length - cards.length;
      await sock.sendMessage(
        from,
        {
          document: Buffer.from(cards.join('\n')),
          mimetype: 'text/vcard',
          fileName: `${meta.subject.replace(/[^\w ]/g, '').trim() || 'group'}.vcf`,
          caption: `📇 ${cards.length} contacts${skipped ? ` (${skipped} hidden numbers skipped)` : ''}`,
        },
        { quoted: msg }
      );
    },
  },
  {
    name: 'approveall',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Approve everyone waiting to join',
    async run({ sock, from, reply }) {
      const pending = await sock.groupRequestParticipantsList(from);
      if (!pending?.length) return reply('✅ Nobody is waiting to join.');
      const jids = pending.map((p) => p.jid || p.phone_number).filter(Boolean);
      await inChunks(jids, 20, (chunk) => sock.groupRequestParticipantsUpdate(from, chunk, 'approve'));
      await reply(`✅ Approved ${jids.length} request(s).`);
    },
  },
  {
    name: 'invite',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Send this group\'s link to a number. Example: !invite 254712345678',
    async run({ sock, from, args, reply }) {
      const number = String(args[0] || '').replace(/\D/g, '');
      if (number.length < 7) return reply('Type the number with country code. Example: !invite 254712345678');
      const [exists] = (await sock.onWhatsApp(`${number}@s.whatsapp.net`)) || [];
      if (!exists?.exists) return reply('❌ That number is not on WhatsApp.');
      const code = await sock.groupInviteCode(from);
      const meta = await sock.groupMetadata(from);
      await sock.sendMessage(exists.jid, {
        text: `You are invited to join *${meta.subject}*:\nhttps://chat.whatsapp.com/${code}`,
      });
      await reply(`✅ Invite sent to +${number}.`);
    },
  },
  {
    name: 'promoteall',
    category: 'GROUP',
    group: true,
    owner: true,
    description: 'Make EVERYONE an admin. Confirm with: !promoteall confirm',
    async run({ sock, from, args, reply }) {
      if ((args[0] || '').toLowerCase() !== 'confirm') {
        return reply('⚠️ This makes every member an admin.\nIf you are sure, send: !promoteall confirm');
      }
      const meta = await sock.groupMetadata(from);
      const ids = meta.participants.filter((p) => !p.admin).map((p) => p.id);
      if (!ids.length) return reply('✅ Everyone is already an admin.');
      await inChunks(ids, 20, (chunk) => sock.groupParticipantsUpdate(from, chunk, 'promote'));
      await reply(`✅ Promoted ${ids.length} member(s).`);
    },
  },
  {
    name: 'demoteall',
    category: 'GROUP',
    group: true,
    owner: true,
    description: 'Remove admin from all admins except the group owner. Confirm with: !demoteall confirm',
    async run({ sock, from, args, reply }) {
      if ((args[0] || '').toLowerCase() !== 'confirm') {
        return reply('⚠️ This removes admin from every admin (except the group creator and this bot).\nIf you are sure, send: !demoteall confirm');
      }
      const meta = await sock.groupMetadata(from);
      const ids = meta.participants
        .filter((p) => p.admin === 'admin' && !isBot(sock, p))
        .map((p) => p.id);
      if (!ids.length) return reply('✅ There are no admins to demote.');
      await inChunks(ids, 20, (chunk) => sock.groupParticipantsUpdate(from, chunk, 'demote'));
      await reply(`✅ Demoted ${ids.length} admin(s).`);
    },
  },
  {
    name: 'listactive',
    category: 'GROUP',
    group: true,
    description: 'Most active members (counted since the bot started)',
    async run({ sock, sessionId, from, reply }) {
      const entry = activityFor(sessionId, from);
      if (!entry) return reply('📊 Nothing counted yet. Counting starts when people send messages here.');
      const meta = await sock.groupMetadata(from);
      const ranked = meta.participants
        .map((p) => ({ p, n: countFor(entry, p) }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 15);
      if (!ranked.length) return reply('📊 Nobody has sent a message since counting began.');
      const lines = ranked.map((x, i) => `${i + 1}. ${shownNumber(x.p)}: *${x.n}*`);
      await reply(`📊 *Most active* (since ${new Date(entry.since).toUTCString()})\n\n${lines.join('\n')}`);
    },
  },
  {
    name: 'listinactive',
    category: 'GROUP',
    group: true,
    description: 'Members who have not sent a message (since the bot started counting)',
    async run({ sock, sessionId, from, reply }) {
      const entry = activityFor(sessionId, from);
      if (!entry) return reply('📊 Nothing counted yet. Counting starts when people send messages here.');
      const meta = await sock.groupMetadata(from);
      const quiet = meta.participants.filter((p) => !isBot(sock, p) && countFor(entry, p) === 0);
      if (!quiet.length) return reply('✅ Everyone has sent at least one message.');
      const shown = quiet.slice(0, 40).map((p, i) => `${i + 1}. ${shownNumber(p)}`);
      const more = quiet.length > 40 ? `\n...and ${quiet.length - 40} more` : '';
      await reply(
        `😴 *Quiet members* (${quiet.length})\nCounted since ${new Date(entry.since).toUTCString()}. The count resets when the bot restarts.\n\n${shown.join('\n')}${more}`
      );
    },
  },
];
