// Beat links: `<studio url>#beat?b=<code>`. The code stays in the hash, so it never reaches a server.
const CODE = /(?:^|[?&])b=([^&#]*)/;

/** The share code in a location hash, or null when the hash carries none. */
export function sharedCode(hash) {
  const body = String(hash ?? '').replace(/^#\/?/, '');
  const m = CODE.exec(body);
  return m ? m[1] : null;
}

/** The studio address without its hash, plus the beat code. */
export function shareUrl(code, loc = globalThis.location) {
  return `${loc.origin}${loc.pathname}${loc.search || ''}#beat?b=${code}`;
}

/** True when the text reached the clipboard. Never throws. */
export async function copyText(text, nav = globalThis.navigator) {
  try {
    if (typeof nav?.clipboard?.writeText !== 'function') return false;
    await nav.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
