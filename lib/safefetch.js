// Safe downloading of pictures that an outside website tells us about.
// Only public https links, every redirect is checked, only images, with a size limit.
const DEFAULT_MAX = 8 * 1024 * 1024;

export function isSafeUrl(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
  if (h.startsWith('[') || h.includes(':')) return false;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return false;
    }
  }
  return true;
}

export async function fetchImage(url, maxBytes = DEFAULT_MAX) {
  let current = url;
  for (let i = 0; i < 4; i++) {
    if (!isSafeUrl(current)) throw new Error('unsafe link');
    const res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('bad redirect');
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`image download failed (${res.status})`);
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!type.startsWith('image/')) throw new Error('not an image');
    if (Number(res.headers.get('content-length') || 0) > maxBytes) throw new Error('image too big');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of res.body) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error('image too big');
      chunks.push(chunk);
    }
    return { buffer: Buffer.concat(chunks), type };
  }
  throw new Error('too many redirects');
}
