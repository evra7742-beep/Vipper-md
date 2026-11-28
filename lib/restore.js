// Turns a linked number's credentials into one copy-paste code, and back.
// This code is as sensitive as a password: whoever has it can act as that
// WhatsApp number. It is never shown on the public pairing page. It is sent
// once, inside the number's own WhatsApp chat, and nowhere else.
import fs from 'fs';
import path from 'path';
import { supabase } from './db.js';

const PREFIX = 'VPR1~'; // lets us reject obvious garbage before even decoding

export function credsToCode(baileys, creds) {
  const json = JSON.stringify(creds, baileys.BufferJSON.replacer);
  return PREFIX + Buffer.from(json, 'utf8').toString('base64url');
}

// Returns { id, json } where id is the WhatsApp number the code belongs to
// and json is the exact text to store (already in the right on-disk format).
export function decodeCode(baileys, code) {
  const body = String(code || '').trim();
  if (!body.startsWith(PREFIX)) {
    throw new Error("That doesn't look like a session code.");
  }

  let json, creds;
  try {
    json = Buffer.from(body.slice(PREFIX.length), 'base64url').toString('utf8');
    creds = JSON.parse(json, baileys.BufferJSON.reviver);
  } catch {
    throw new Error('That code is corrupted or incomplete.');
  }

  if (!creds?.noiseKey?.private || !creds?.signedIdentityKey?.private || !creds?.me?.id) {
    throw new Error('That code is missing required data.');
  }

  const id = String(creds.me.id).split(':')[0].split('@')[0];
  return { id, json };
}

// Writes the decoded credentials into storage before the session starts, so
// the normal loader (Supabase or local files) picks them up as already
// registered, and no new pairing code or QR is needed.
export async function seedCreds(id, json, sessionDir) {
  if (supabase) {
    const { error } = await supabase
      .from('auth_state')
      .upsert({ id: `${id}:creds`, data: json }, { onConflict: 'id' });
    if (error) throw new Error(`Could not store the session: ${error.message}`);
    return;
  }
  const dir = path.join(sessionDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'creds.json'), json);
}
