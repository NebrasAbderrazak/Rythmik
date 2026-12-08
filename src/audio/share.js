// Beat links: a pattern packed into a short URL-safe code. No DOM.
import { normalizePattern, parsePattern, serializePattern, defaultStep, defaultChannel } from './pattern.js';
import { defaultSends, FX_NAMES, defaultFx } from './fx.js';
import { isSampleId } from './constants.js';

export const SHARE_VERSION = 1;
export const MAX_SHARE_CODE = 8000;
export const MAX_SHARE_JSON = 256 * 1024;

const FORMAT_PLAIN = '0';
const FORMAT_DEFLATE = '1';

const TOO_BIG = 'This beat is too big to share as a link.';
const BROKEN = 'This beat link is broken or incomplete.';
const TOO_LARGE = 'This beat link holds more data than a beat can.';
const UNKNOWN = 'This beat link was made by a newer version of Rythmik.';
const NO_INFLATE = 'This browser cannot open compressed beat links.';
const NOT_A_BEAT = 'This beat link does not contain a beat.';

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const hasStreams = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

// ---- base64url, no padding, no btoa/atob so size is never an issue ----

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i;

export function toBase64Url(bytes) {
  const parts = [];
  const CHUNK = 3 * 4096;
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length);
    let s = '';
    for (let i = start; i < end; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      const left = end - i;
      s += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
      if (left > 1) s += ALPHABET[(n >> 6) & 63];
      if (left > 2) s += ALPHABET[n & 63];
    }
    parts.push(s);
  }
  return parts.join('');
}

/** Null for anything that is not clean base64url. */
export function fromBase64Url(text) {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    const count = Math.min(4, text.length - i);
    for (let k = 0; k < 4; k++) {
      let d = 0;
      if (k < count) {
        const c = text.charCodeAt(i + k);
        d = c < 128 ? LOOKUP[c] : -1;
        if (d < 0) return null;
      }
      n = (n << 6) | d;
    }
    out[o++] = (n >> 16) & 255;
    if (count > 2) out[o++] = (n >> 8) & 255;
    if (count > 3) out[o++] = n & 255;
  }
  return out;
}

// ---- streams ----

async function readAll(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

async function deflate(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return readAll(cs.readable, Infinity);
}

// null when the output passes the limit
async function inflate(bytes, limit) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return readAll(ds.readable, limit);
}

// ---- compact form: defaults left out, parsePattern fills them back in ----

function stripSamples(p) {
  const dropped = p.tracks.filter(isSampleId);
  if (!dropped.length) return dropped;
  p.tracks = p.tracks.filter((id) => !isSampleId(id));
  for (const id of dropped) {
    delete p.mixer[id];
    if (p.fx?.sends) delete p.fx.sends[id];
    for (const sec of Object.values(p.sections)) if (sec?.steps) delete sec.steps[id];
  }
  return dropped;
}

function compactStep(s, id, i) {
  if (!s) return 0;
  const d = defaultStep(id, i);
  const out = {};
  for (const k of ['v', 'r', 'c', 'p', 'f']) if (s[k] !== d[k]) out[k] = s[k];
  if (s.t) out.t = s.t;
  return Object.keys(out).length ? out : 1;
}

function compactSection(sec, tracks) {
  if (!sec) return null;
  const steps = {};
  for (const id of tracks) {
    const row = sec.steps[id].map((s, i) => compactStep(s, id, i));
    while (row.length && row[row.length - 1] === 0) row.pop();
    if (row.length) steps[id] = row;
  }
  return { length: sec.length, steps };
}

function diff(value, base) {
  const out = {};
  for (const k of Object.keys(value)) if (value[k] !== base[k]) out[k] = value[k];
  return out;
}

function compactPattern(p) {
  const mixer = {};
  const base = defaultChannel();
  for (const id of p.tracks) {
    const ch = diff(p.mixer[id], base);
    if (Object.keys(ch).length) mixer[id] = ch;
  }
  const fxBase = defaultFx([]);
  const fx = {};
  for (const name of FX_NAMES) if (p.fx[name] !== fxBase[name]) fx[name] = p.fx[name];
  const sends = {};
  for (const id of p.tracks) {
    const s = diff(p.fx.sends[id], defaultSends(id));
    if (Object.keys(s).length) sends[id] = s;
  }
  if (Object.keys(sends).length) fx.sends = sends;
  const sections = { A: compactSection(p.sections.A, p.tracks) };
  if (p.sections.B) sections.B = compactSection(p.sections.B, p.tracks);
  return {
    version: p.version, bpm: p.bpm, swing: p.swing, master: p.master,
    tracks: p.tracks, mixer, fx, sections, chain: p.chain,
  };
}

// ---- public ----

/**
 * Packs a pattern into a link code. Sample tracks cannot travel in a link and
 * are left out; their ids come back in `dropped`.
 * @returns {Promise<{ code: string, dropped: string[] }>}
 */
export async function encodeShare(pattern) {
  const p = JSON.parse(serializePattern(pattern));
  const dropped = stripSamples(p);
  const json = JSON.stringify(compactPattern(p));
  const bytes = new TextEncoder().encode(json);
  let code;
  if (hasStreams()) code = FORMAT_DEFLATE + toBase64Url(await deflate(bytes));
  else code = FORMAT_PLAIN + toBase64Url(bytes);
  if (code.length > MAX_SHARE_CODE) throw new Error(TOO_BIG);
  return { code, dropped };
}

/**
 * Unpacks a link code into a normalized pattern without sample tracks.
 * Throws an Error with a plain sentence for anything that is not a good code.
 */
export async function decodeShare(code) {
  if (typeof code !== 'string' || code.length < 2) throw new Error(BROKEN);
  if (code.length > MAX_SHARE_CODE) throw new Error(TOO_LARGE);
  const format = code[0];
  if (format !== FORMAT_PLAIN && format !== FORMAT_DEFLATE) {
    throw new Error(/[2-9]/.test(format) ? UNKNOWN : BROKEN);
  }
  let bytes = fromBase64Url(code.slice(1));
  if (!bytes) throw new Error(BROKEN);
  if (format === FORMAT_DEFLATE) {
    if (typeof DecompressionStream !== 'function') throw new Error(NO_INFLATE);
    try {
      bytes = await inflate(bytes, MAX_SHARE_JSON);
    } catch {
      throw new Error(BROKEN);
    }
    if (!bytes) throw new Error(TOO_LARGE);
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(BROKEN);
  }
  let p;
  try {
    p = parsePattern(text);
  } catch (err) {
    const newer = err instanceof Error && /newer version/.test(err.message);
    throw new Error(newer ? 'This beat was made by a newer version of Rythmik.' : NOT_A_BEAT);
  }
  // a hand-made link could still name sample tracks
  stripSamples(p);
  return normalizePattern(p);
}
