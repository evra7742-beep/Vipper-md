import { getSettings, updateSettings } from '../lib/settings.js';

// Counters kept by lib/features.js (loaded safely so this command always works)
let diag = {};
try {
  const mod = await import('../lib/diag.js');
  if (mod?.diag) diag = mod.diag;
} catch {
  /* optional */
}

const ago = (t) => {
  if (!t) return 'never';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
};

const onOff = (v) => (v ? 'ON ✅' : 'off');

export default {
  name: 'statuscheck',
  aliases: ['likecheck', 'statusdebug'],
  category: 'SETTINGS',
  owner: true,
  description: 'Check why status auto-like is not working, or switch it on/off',
  async run({ sessionId, text, reply }) {
    const args = String(text || '').trim().split(/\s+/);
    const word = (args[0] || '').toLowerCase();

    // ---- switches for THIS number ----
    if (word === 'on' || word === 'off') {
      await updateSettings({ autolikestatus: word === 'on' }, sessionId);
      return reply(
        word === 'on'
          ? '✅ Status auto-like is now ON for this number.\nIt likes (and views) statuses that arrive from now on.'
          : '✅ Status auto-like is now OFF for this number.'
      );
    }
    if (word === 'emoji' && args[1]) {
      await updateSettings({ statusEmoji: args[1] }, sessionId);
      return reply(`✅ Status like emoji is now ${args[1]}`);
    }

    // ---- report ----
    const s = getSettings(sessionId);
    const seen = diag.statusEvents || 0;
    const mine = diag.ownStatusEvents || 0;
    const sent = diag.likesSent || 0;
    const failed = diag.likesFailed || 0;
    const last = diag.lastLike;

    const lines = [
      '📊 *Status auto-like check*',
      '',
      `Auto-like: ${onOff(s.autolikestatus)}   (emoji ${s.statusEmoji || '❤️'})`,
      `Auto-view: ${onOff(s.autostatus)}`,
      '',
      `Statuses received since the bot started: ${seen}${mine ? ` (${mine} were yours)` : ''}`,
      `Last status from: ${diag.lastStatusFrom ? `${diag.lastStatusFrom}, ${ago(diag.lastStatusAt)}` : 'nobody yet'}`,
      `Likes sent: ${sent} · failed: ${failed}`,
    ];
    if (last) {
      lines.push(
        `Last like: ${last.ok ? `✅ worked (${last.method || 'ok'})` : `❌ failed: ${last.error || 'unknown error'}`}, ${ago(last.at)}`
      );
    }
    lines.push('(Counts are for all linked numbers together.)', '');

    // ---- what it means ----
    if (!s.autolikestatus) {
      lines.push(
        '👉 *Auto-like is OFF for this number.* Settings are separate for each linked number, so it has to be switched on for this one.',
        `Send *${'.statuscheck on'}* to turn it on.`
      );
    } else if (seen === 0) {
      lines.push(
        '👉 *No statuses have reached the bot yet.*',
        'Ask a contact to post a status, wait a minute, then send this command again.',
        'If it still shows 0, WhatsApp is not delivering statuses to this linked device, and the bot cannot like what it never receives. Only people who have you saved in their contacts (and whose privacy allows it) will show up.'
      );
    } else if (sent === 0 && failed === 0) {
      lines.push(
        '👉 *Statuses arrive, but no like was tried.*',
        'Most likely auto-like was switched on after they were posted. Ask for a new status and check again.'
      );
    } else if (last && !last.ok) {
      const err = String(last.error || '');
      lines.push(
        '👉 *WhatsApp refused the last like.*',
        /limit/i.test(err)
          ? 'The bot hit its own sending limit. Raise SEND_PER_HOUR / SEND_PER_DAY in your settings if this is too strict.'
          : 'Send me the error line above and I will look into it.'
      );
    } else {
      lines.push(`👉 *It is working.* ${sent} like${sent === 1 ? '' : 's'} sent so far.`);
    }

    return reply(lines.join('\n'));
  },
};
