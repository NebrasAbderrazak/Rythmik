// Old bookmarks and shared beats point at the site root. Send them to the studio.
const STUDIO_ROUTES = ['beat', 'booth', 'remix', 'guide'];

// Returns the studio URL for a hash the studio understands, or null.
export function studioTarget(hash) {
  const raw = String(hash ?? '');
  if (!raw.startsWith('#') || raw.length < 2) return null;
  const body = raw.slice(1).replace(/^\//, '');
  const name = body.split(/[/?&]/)[0].trim().toLowerCase();
  const shared = /(^|[?&])b=/.test(body);
  return STUDIO_ROUTES.includes(name) || shared ? `studio/${raw}` : null;
}
