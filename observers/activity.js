// Counts how many messages each person sends in each group.
// Used by the !listactive and !listinactive commands.
// The counts live in memory, so they start again from zero when the bot restarts.

const part = (j) => String(j || '').split('@')[0].split(':')[0];

export function attach(sock, sessionId) {
  const store = (globalThis.__vmActivity ||= new Map()); // "session:group" -> { since, counts }

  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages) {
      try {
        const jid = m.key?.remoteJid;
        if (!m.message || !jid?.endsWith('@g.us') || m.key.fromMe) continue;

        const key = `${sessionId}:${jid}`;
        let entry = store.get(key);
        if (!entry) {
          entry = { since: Date.now(), counts: new Map() };
          store.set(key, entry);
        }

        // Count under every ID we know for this person (phone number and hidden ID)
        for (const id of new Set([m.key.participant, m.key.participantAlt].filter(Boolean).map(part))) {
          entry.counts.set(id, (entry.counts.get(id) || 0) + 1);
        }
      } catch {
        /* counting must never break message handling */
      }
    }
  });
}
