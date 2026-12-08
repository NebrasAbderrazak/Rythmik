// Anonymous usage counts for the owner's stats page.
// Each count is one empty request to /e/<action>: no beat, sound, file name,
// id or cookie goes with it, and the server log that records it keeps no IP
// address. Only on the https site, so local dev and tests never send anything.

export const ACTIONS = [
  'play', 'record', 'export-beat', 'export-song', 'export-vocal', 'export-remix',
  'export-project', 'share-link', 'shared-open', 'clip',
];

const sent = new Set();

/** `once`: count the action at most once per page load (e.g. the first play). */
export function count(action, { once = false } = {}, env = globalThis) {
  if (!ACTIONS.includes(action)) return false;
  if (once && sent.has(action)) return false;
  try {
    if (env.location?.protocol !== 'https:') return false;
    if (typeof env.navigator?.sendBeacon !== 'function') return false;
    sent.add(action);
    return env.navigator.sendBeacon(`/e/${action}`);
  } catch {
    return false;
  }
}
