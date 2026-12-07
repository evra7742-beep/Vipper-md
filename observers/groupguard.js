// Enforces the group settings (antilink, antisticker, antitag, antibot, antidemote,
// antiforeign, ban list) and sends the welcome and goodbye messages.
// The settings themselves are changed with the commands in commands/group3.js.
import { getGroup, part, idsOf, normPerson } from '../lib/groupcfg.js';

const LINK = /(https?:\/\/\S+|www\.\S+|chat\.whatsapp\.com\/\S+)/i;
const TAG_LIMIT = 6; // antitag triggers at this many tagged people
const WARN_EVERY_MS = 30 * 1000; // at most one warning per person every 30 seconds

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

const textOf = (m) =>
  m?.conversation ||
  m?.extendedTextMessage?.text ||
  m?.imageMessage?.caption ||
  m?.videoMessage?.caption ||
  '';

export function attach(sock, sessionId) {
  const log = (what, err) => console.error(`[${sessionId}] [groupguard] ${what}:`, err?.message || err);
  const metaCache = new Map(); // group -> { t, meta }
  const warned = new Map(); // group:person -> time

  async function metaOf(jid) {
    const c = metaCache.get(jid);
    if (c && Date.now() - c.t < 60000) return c.meta;
    const meta = await sock.groupMetadata(jid);
    metaCache.set(jid, { t: Date.now(), meta });
    return meta;
  }

  const botIds = () => [part(sock.user?.id), part(sock.user?.lid)].filter(Boolean);
  const isBotPerson = (p) => idsOf(p).some((i) => botIds().includes(i));

  // ---------- Messages ----------
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try {
        const jid = m.key?.remoteJid;
        if (!m.message || !jid?.endsWith('@g.us') || m.key.fromMe) continue;

        const cfg = getGroup(sessionId, jid);
        const anyRule =
          cfg.antilink !== 'off' || cfg.antisticker || cfg.antitag || cfg.antibot ||
          cfg.antigroupmention || cfg.antistatusgroupmention;
        if (!anyRule) continue;

        const content = unwrap(m.message);
        const ctx = ctxOf(content);
        let reason = null;
        let kick = false;

        if (cfg.antisticker && content?.stickerMessage) reason = 'Stickers are not allowed here.';
        else if (cfg.antilink !== 'off' && LINK.test(textOf(content))) {
          reason = 'Links are not allowed here.';
          kick = cfg.antilink === 'kick';
        } else if (cfg.antitag && (ctx?.mentionedJid?.length || 0) >= TAG_LIMIT) reason = 'Mass tagging is not allowed here.';
        else if (cfg.antigroupmention && ctx?.groupMentions?.length) reason = 'Tagging the whole group is not allowed here.';
        else if (cfg.antistatusgroupmention && content?.groupStatusMentionMessage) reason = 'Tagging this group in a status is not allowed.';
        else if (cfg.antibot && /^BAE5/.test(m.key.id || '')) {
          reason = 'Bot messages are not allowed here.';
          kick = true;
        }
        if (!reason) continue;

        // Admins are never touched
        const senderJid = m.key.participant || m.key.participantAlt;
        const senderIds = [m.key.participant, m.key.participantAlt].filter(Boolean).map(part);
        const meta = await metaOf(jid);
        const sender = meta.participants.find((p) => idsOf(p).some((i) => senderIds.includes(i)));
        if (sender?.admin) continue;

        await sock.sendMessage(jid, { delete: m.key });

        if (kick && sender) await sock.groupParticipantsUpdate(jid, [sender.id], 'remove');

        const wkey = `${jid}:${senderIds[0]}`;
        if (!kick && Date.now() - (warned.get(wkey) || 0) > WARN_EVERY_MS && senderJid) {
          warned.set(wkey, Date.now());
          await sock.sendMessage(jid, {
            text: `⚠️ @${part(senderJid)}, ${reason}`,
            mentions: [senderJid],
          });
        }
      } catch (err) {
        log('message rule failed (is the bot an admin?)', err);
      }
    }
  });

  // ---------- Members joining, leaving, being demoted ----------
  sock.ev.on('group-participants.update', async (ev) => {
    try {
      const jid = ev.id;
      const cfg = getGroup(sessionId, jid);
      const people = (ev.participants || []).map(normPerson).filter((p) => p?.id && !isBotPerson(p));
      if (!people.length) return;
      metaCache.delete(jid); // membership changed

      const render = (template, fallback, list, meta) =>
        (template || fallback)
          .replaceAll('@user', list.map((p) => `@${part(p.id)}`).join(', '))
          .replaceAll('{group}', meta.subject)
          .replaceAll('{count}', String(meta.participants.length));

      if (ev.action === 'add') {
        const isBanned = (p) => cfg.banned.some((b) => b.ids.some((i) => idsOf(p).includes(i)));
        const isForeign = (p) => {
          if (!cfg.antiforeign.length) return false;
          const raw = p.phoneNumber || (String(p.id).endsWith('@s.whatsapp.net') ? p.id : null);
          return raw ? !cfg.antiforeign.some((c) => part(raw).startsWith(c)) : false; // hidden numbers cannot be checked
        };

        const out = people.filter((p) => isBanned(p) || isForeign(p));
        const stay = people.filter((p) => !out.includes(p));
        if (out.length) await sock.groupParticipantsUpdate(jid, out.map((p) => p.id), 'remove');

        if (cfg.welcome && stay.length) {
          const meta = await sock.groupMetadata(jid);
          await sock.sendMessage(jid, {
            text: render(cfg.welcomeText, '👋 Welcome @user to *{group}*! You are member {count}.', stay, meta),
            mentions: stay.map((p) => p.id),
          });
        }
      } else if (ev.action === 'remove' && cfg.goodbye) {
        const meta = await sock.groupMetadata(jid);
        await sock.sendMessage(jid, {
          text: render(cfg.goodbyeText, '👋 Goodbye @user.', people, meta),
          mentions: people.map((p) => p.id),
        });
      } else if (ev.action === 'demote' && cfg.antidemote) {
        const author = ev.author;
        if (!author || botIds().includes(part(author))) return; // the bot's own change
        await sock.groupParticipantsUpdate(jid, people.map((p) => p.id), 'promote');
        const meta = await sock.groupMetadata(jid);
        if (part(meta.owner) !== part(author)) {
          await sock.groupParticipantsUpdate(jid, [author], 'demote').catch(() => {});
        }
      }
    } catch (err) {
      log('member update failed (is the bot an admin?)', err);
    }
  });
}
