import { getGroup, setGroup, part, idsOf } from '../lib/groupcfg.js';

const NOTE = '\n(The bot must be a group admin for this to work.)';

// ---------- Helpers ----------

function ctxOf(m) {
  if (!m) return undefined;
  for (const k of Object.keys(m)) {
    const c = m[k]?.contextInfo;
    if (c) return c;
  }
  return undefined;
}

// Who the command is about: @mention, replied-to person, or a typed number
function targetOf(msg, args) {
  const m = msg.message?.ephemeralMessage?.message || msg.message;
  const ctx = ctxOf(m);
  if (ctx?.mentionedJid?.[0]) return { jid: ctx.mentionedJid[0] };
  if (ctx?.participant && ctx?.quotedMessage) return { jid: ctx.participant };
  const n = String(args[0] || '').replace(/\D/g, '');
  if (n.length >= 7) return { jid: `${n}@s.whatsapp.net` };
  return null;
}

const simpleToggle = (name, key, about) => ({
  name,
  category: 'GROUP',
  group: true,
  admin: true,
  description: `${about}. Use: on / off`,
  async run({ sessionId, from, args, reply }) {
    const a = (args[0] || '').toLowerCase();
    if (a === 'on' || a === 'off') {
      await setGroup(sessionId, from, { [key]: a === 'on' });
      return reply(`✅ *${name}* is now *${a}* in this group.${a === 'on' ? NOTE : ''}`);
    }
    await reply(`*${name}* is *${getGroup(sessionId, from)[key] ? 'on' : 'off'}* here.\nUse: !${name} on  or  !${name} off`);
  },
});

const greeting = (name, onKey, textKey, example) => ({
  name,
  category: 'GROUP',
  group: true,
  admin: true,
  description: `Message when someone ${name === 'welcome' ? 'joins' : 'leaves'}. Use: on / off / set <text>`,
  async run({ sessionId, from, args, reply }) {
    const a = (args[0] || '').toLowerCase();
    if (a === 'on' || a === 'off') {
      await setGroup(sessionId, from, { [onKey]: a === 'on' });
      return reply(`✅ *${name}* messages are now *${a}*.`);
    }
    if (a === 'set') {
      const text = args.slice(1).join(' ').trim();
      if (!text) return reply(`Type the message after "set".\nExample: !${name} set ${example}`);
      await setGroup(sessionId, from, { [textKey]: text, [onKey]: true });
      return reply(`✅ *${name}* message saved and turned on.`);
    }
    const g = getGroup(sessionId, from);
    await reply(
      `*${name}* is *${g[onKey] ? 'on' : 'off'}* here.\n\n` +
        `Use: !${name} on / off / set <text>\n` +
        `In your text, @user = the person, {group} = group name, {count} = member count.\n` +
        `Example: !${name} set ${example}`
    );
  },
});

// ---------- Commands ----------

export default [
  greeting('welcome', 'welcome', 'welcomeText', 'Welcome @user to {group}! 🎉 You are member {count}.'),
  greeting('goodbye', 'goodbye', 'goodbyeText', 'Goodbye @user 👋'),
  {
    name: 'antilink',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Block links. Use: on (delete) / kick (delete + remove) / off',
    async run({ sessionId, from, args, reply }) {
      const a = (args[0] || '').toLowerCase();
      const modes = { on: 'delete', delete: 'delete', kick: 'kick', off: 'off' };
      if (modes[a]) {
        await setGroup(sessionId, from, { antilink: modes[a] });
        return reply(`✅ *antilink* is now *${modes[a]}*.${modes[a] !== 'off' ? NOTE : ''}`);
      }
      await reply(`*antilink* is *${getGroup(sessionId, from).antilink}* here.\nUse: !antilink on / kick / off\nAdmins can always post links.`);
    },
  },
  simpleToggle('antisticker', 'antisticker', 'Delete stickers sent by non-admins'),
  simpleToggle('antitag', 'antitag', 'Delete messages from non-admins that tag 6 or more people'),
  simpleToggle('antibot', 'antibot', 'Remove people whose messages come from another bot (not always detectable)'),
  simpleToggle('antidemote', 'antidemote', 'Give admin back to anyone demoted, and demote whoever did it'),
  simpleToggle('antigroupmention', 'antigroupmention', 'Delete non-admin messages that tag the whole group'),
  simpleToggle('antistatusgroupmention', 'antistatusgroupmention', 'Delete non-admin "group mentioned in a status" messages'),
  {
    name: 'antiforeign',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Remove new members whose number is not from your country. Example: !antiforeign on 254',
    async run({ sessionId, from, args, reply }) {
      const a = (args[0] || '').toLowerCase();
      if (a === 'off') {
        await setGroup(sessionId, from, { antiforeign: [] });
        return reply('✅ *antiforeign* is now *off*.');
      }
      if (a === 'on') {
        const codes = args.slice(1).map((c) => c.replace(/\D/g, '')).filter(Boolean);
        if (!codes.length) return reply('Add the allowed country code(s). Example: !antiforeign on 254\nSeveral: !antiforeign on 254 255 256');
        await setGroup(sessionId, from, { antiforeign: codes });
        return reply(`✅ New members must have a number starting with: *${codes.join(', ')}*.${NOTE}`);
      }
      const now = getGroup(sessionId, from).antiforeign;
      await reply(
        now.length
          ? `*antiforeign* is *on*. Allowed codes: ${now.join(', ')}\nUse: !antiforeign off`
          : '*antiforeign* is *off*.\nUse: !antiforeign on 254'
      );
    },
  },
  {
    name: 'ban',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Remove someone and block them from rejoining (@mention, reply or number)',
    async run({ sock, sessionId, from, args, msg, reply }) {
      const target = targetOf(msg, args);
      if (!target) return reply('Tag the person, reply to their message, or type their number.\nExample: !ban 254712345678');

      const meta = await sock.groupMetadata(from);
      const wanted = part(target.jid);
      const member = meta.participants.find((p) => idsOf(p).includes(wanted));

      if (member?.admin) return reply('❌ I will not ban an admin. Demote them first.');
      const mine = [part(sock.user?.id), part(sock.user?.lid)].filter(Boolean);
      if (member && idsOf(member).some((i) => mine.includes(i))) return reply('❌ I cannot ban myself.');

      const ids = member ? idsOf(member) : [wanted];
      const raw = member?.phoneNumber || (String(member?.id || target.jid).endsWith('@s.whatsapp.net') ? target.jid : null);
      const label = raw ? `+${part(raw)}` : `ID ${ids[0]}`;

      const g = getGroup(sessionId, from);
      if (!g.banned.some((b) => b.ids.some((i) => ids.includes(i)))) {
        await setGroup(sessionId, from, { banned: [...g.banned, { ids, label }] });
      }
      if (member) await sock.groupParticipantsUpdate(from, [member.id], 'remove');
      await reply(`🚫 *${label}* is banned. If they rejoin, they will be removed again.`);
    },
  },
  {
    name: 'unban',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Allow a banned person back (@mention, reply or number)',
    async run({ sessionId, from, args, msg, reply }) {
      const target = targetOf(msg, args);
      if (!target) return reply('Tag the person, reply to their message, or type their number.\nExample: !unban 254712345678');
      const wanted = part(target.jid);
      const g = getGroup(sessionId, from);
      const left = g.banned.filter((b) => !b.ids.includes(wanted));
      if (left.length === g.banned.length) return reply('❌ That person is not on the ban list.');
      await setGroup(sessionId, from, { banned: left });
      await reply('✅ Unbanned. They can join again.');
    },
  },
  {
    name: 'banlist',
    category: 'GROUP',
    group: true,
    admin: true,
    description: 'Show the banned people of this group',
    async run({ sessionId, from, reply }) {
      const { banned } = getGroup(sessionId, from);
      if (!banned.length) return reply('✅ Nobody is banned in this group.');
      await reply(`🚫 *Banned (${banned.length})*\n\n${banned.map((b, i) => `${i + 1}. ${b.label}`).join('\n')}`);
    },
  },
];
