// Saves the group protection settings (welcome, antilink, ban list...) for each group.
// They are kept inside your normal per-number settings, so they are saved in
// Supabase together with everything else.
import { getSettings, updateSettings } from './settings.js';

export const part = (j) => String(j || '').split('@')[0].split(':')[0];

export const DEFAULTS = {
  welcome: false,
  welcomeText: '',
  goodbye: false,
  goodbyeText: '',
  antilink: 'off', // 'off' | 'delete' | 'kick'
  antisticker: false,
  antitag: false,
  antibot: false,
  antidemote: false,
  antigroupmention: false,
  antistatusgroupmention: false,
  antiforeign: [], // allowed country codes, e.g. ['254']
  banned: [], // [{ ids: ['2547...'], label: '+2547...' }]
};

export function getGroup(sessionId, groupJid) {
  const saved = getSettings(sessionId).groups?.[groupJid];
  return { ...DEFAULTS, ...(saved || {}) };
}

export async function setGroup(sessionId, groupJid, patch) {
  const groups = { ...(getSettings(sessionId).groups || {}) };
  groups[groupJid] = { ...DEFAULTS, ...(groups[groupJid] || {}), ...patch };
  await updateSettings({ groups }, sessionId);
  return groups[groupJid];
}

// Group members can be plain strings (older Baileys) or objects (newer Baileys)
export function normPerson(p) {
  return typeof p === 'string' ? { id: p, phoneNumber: null } : p;
}

// Every ID we know for one person (phone number and hidden ID)
export const idsOf = (p) => [p?.id, p?.lid, p?.phoneNumber].filter(Boolean).map(part);
