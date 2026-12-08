import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  encodeShare, decodeShare, SHARE_VERSION, MAX_SHARE_CODE, toBase64Url, fromBase64Url,
} from '../src/audio/share.js';
import { PRESETS } from '../src/audio/presets.js';
import { emptyPattern, normalizePattern, defaultStep, defaultChannel } from '../src/audio/pattern.js';
import { defaultSends } from '../src/audio/fx.js';

const URL_SAFE = /^[A-Za-z0-9_-]+$/;
// a plain sentence: capital first, full stop last, no parser jargon
const PLAIN = /^[A-Z][^\n]*\.$/;

async function deflateBytes(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const w = cs.writable.getWriter();
  w.write(bytes);
  w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
const utf8 = (s) => new TextEncoder().encode(s);

async function expectPlainError(code) {
  let err = null;
  try { await decodeShare(code); } catch (e) { err = e; }
  expect(err, String(code).slice(0, 40)).toBeInstanceOf(Error);
  expect(err.message).toMatch(PLAIN);
  expect(err.message).not.toMatch(/JSON|Unexpected|token|undefined|null|stream|zlib|inflate/i);
  return err.message;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('share codes', () => {
  it('exports the format constants', () => {
    expect(SHARE_VERSION).toBe(1);
    expect(MAX_SHARE_CODE).toBe(8000);
  });

  it('base64url roundtrips every length without padding', () => {
    const rnd = seeded(7);
    for (let n = 0; n < 70; n++) {
      const bytes = Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));
      const text = toBase64Url(bytes);
      expect(text).not.toContain('=');
      if (n) expect(text).toMatch(URL_SAFE);
      expect(fromBase64Url(text)).toEqual(bytes);
    }
    // large input in one go
    const big = Uint8Array.from({ length: 300000 }, (_, i) => (i * 31) & 255);
    expect(fromBase64Url(toBase64Url(big))).toEqual(big);
    expect(fromBase64Url('A')).toBeNull();
    expect(fromBase64Url('AB+/')).toBeNull();
    expect(fromBase64Url('AB==')).toBeNull();
  });

  it('roundtrips every preset, compressed and short', async () => {
    for (const [id, preset] of Object.entries(PRESETS)) {
      const { code, dropped } = await encodeShare(preset.pattern);
      expect(code[0], id).toBe('1');
      expect(code, id).toMatch(URL_SAFE);
      expect(code.length, id).toBeLessThan(1500);
      expect(dropped).toEqual([]);
      expect(await decodeShare(code), id).toEqual(normalizePattern(preset.pattern));
    }
  });

  it('keeps everything a pattern can hold', async () => {
    const p = emptyPattern(133);
    p.swing = 0.37;
    p.master = 0.55;
    p.tracks.push('logdrum', 'crash');
    p.mixer.logdrum = { ...defaultChannel(), volume: 0.3, swing: 0.1, nudge: -0.2 };
    p.mixer.crash = { ...defaultChannel(), mute: true };
    p.mixer.kick.solo = true;
    p.fx = { ...p.fx, reverb: 0.4, echo: 0.2, echoTime: '3/16', filter: -0.6, drive: 0.1 };
    p.fx.sends = { ...p.fx.sends, logdrum: { reverb: 0.9, echo: 0 }, crash: defaultSends('crash') };
    p.sections.A = { length: 32, steps: {} };
    p.sections.B = { length: 16, steps: {} };
    for (const id of p.tracks) {
      p.sections.A.steps[id] = new Array(32).fill(null);
      p.sections.B.steps[id] = new Array(16).fill(null);
    }
    p.sections.A.steps.kick[0] = defaultStep('kick');
    p.sections.A.steps.kick[31] = { v: 0.2, r: 3, c: 0.5, p: -4, f: true, t: -0.1 };
    p.sections.A.steps.logdrum[5] = { ...defaultStep('logdrum'), p: 45 };
    p.sections.A.steps.hat[3] = defaultStep('hat', 3);
    p.sections.B.steps.crash[0] = defaultStep('crash');
    p.sections.B.steps.hat[2] = { ...defaultStep('hat', 2), v: 0 };
    p.chain = ['A', 'B', 'B', 'A'];
    const want = normalizePattern(p);
    const { code } = await encodeShare(p);
    expect(await decodeShare(code)).toEqual(want);
  });

  it('drops sample tracks everywhere and reports them', async () => {
    const p = normalizePattern(PRESETS.amapiano.pattern);
    p.tracks.push('smp-abc', 'smp-x_1');
    p.sections.B = JSON.parse(JSON.stringify(p.sections.A));
    p.chain = ['A', 'B'];
    for (const id of ['smp-abc', 'smp-x_1']) {
      p.mixer[id] = defaultChannel();
      p.fx.sends[id] = { reverb: 0.5, echo: 0.5 };
      p.sections.A.steps[id] = new Array(p.sections.A.length).fill(null);
      p.sections.B.steps[id] = new Array(p.sections.B.length).fill(null);
      p.sections.A.steps[id][0] = defaultStep(id);
      p.sections.B.steps[id][4] = defaultStep(id);
    }
    const { code, dropped } = await encodeShare(p);
    expect(dropped).toEqual(['smp-abc', 'smp-x_1']);
    const back = await decodeShare(code);
    const text = JSON.stringify(back);
    expect(text).not.toContain('smp-');
    expect(back.tracks).toEqual(normalizePattern(PRESETS.amapiano.pattern).tracks);
    expect(back.sections.A).toEqual(normalizePattern(PRESETS.amapiano.pattern).sections.A);
    expect(back.chain).toEqual(['A', 'B']);
  });

  it('strips sample tracks from a hand-made link too', async () => {
    const p = normalizePattern(emptyPattern());
    p.tracks.push('smp-evil');
    p.mixer['smp-evil'] = defaultChannel();
    p.sections.A.steps['smp-evil'] = [1];
    const code = '0' + toBase64Url(utf8(JSON.stringify(p)));
    const back = await decodeShare(code);
    expect(JSON.stringify(back)).not.toContain('smp-');
  });

  it('falls back to plain codes without CompressionStream', async () => {
    const pattern = PRESETS.trap.pattern;
    const compressed = await encodeShare(pattern);
    vi.stubGlobal('CompressionStream', undefined);
    const { code } = await encodeShare(pattern);
    expect(code[0]).toBe('0');
    expect(code).toMatch(URL_SAFE);
    expect(code.length).toBeGreaterThan(compressed.code.length);
    expect(await decodeShare(code)).toEqual(normalizePattern(pattern));
    // a compressed link still opens while only CompressionStream is missing
    expect(await decodeShare(compressed.code)).toEqual(normalizePattern(pattern));
    vi.stubGlobal('DecompressionStream', undefined);
    expect(await decodeShare(code)).toEqual(normalizePattern(pattern));
    expect(await expectPlainError(compressed.code)).toMatch(/cannot open/);
  });

  it('refuses a beat too big for a link', async () => {
    const rnd = seeded(42);
    const p = emptyPattern();
    p.tracks = ['kick', 'snare', 'clap', 'hat', 'openhat', 'rim', 'shaker', 'bass',
      'tomlo', 'tomhi', 'crash', 'ride', 'cowbell', 'conga', 'snap', 'logdrum'];
    p.sections = { A: { length: 32, steps: {} }, B: { length: 32, steps: {} } };
    for (const sec of [p.sections.A, p.sections.B]) {
      for (const id of p.tracks) {
        sec.steps[id] = Array.from({ length: 32 }, () => ({
          v: rnd(), r: 1 + Math.floor(rnd() * 4), c: rnd(), p: Math.floor(rnd() * 24) - 12, t: rnd() / 2 - 0.25,
        }));
      }
    }
    p.chain = ['A', 'B'];
    await expect(encodeShare(p)).rejects.toThrow('This beat is too big to share as a link.');
    vi.stubGlobal('CompressionStream', undefined);
    await expect(encodeShare(p)).rejects.toThrow('This beat is too big to share as a link.');
  });

  it('rejects garbage with plain sentences', async () => {
    const notBeat = '0' + toBase64Url(utf8('{"foo":1}'));
    const notJson = '0' + toBase64Url(utf8('hello'));
    const badUtf8 = '0' + toBase64Url(Uint8Array.of(0xff, 0xfe, 0x7b));
    const array = '0' + toBase64Url(utf8('[1,2,3]'));
    const deep = '0' + toBase64Url(utf8('['.repeat(5000)));
    const proto = '0' + toBase64Url(utf8('{"__proto__":{"x":1},"version":4,"sections":{"A":{"__proto__":1}}}'));
    const codes = [
      undefined, null, 42, {}, '', '1', '0', 'x', 'zabc', ' 1abc', '1AB+/', '1A', '1AAAA', '1////',
      '1' + 'A'.repeat(MAX_SHARE_CODE), notBeat, notJson, badUtf8, array, deep,
    ];
    for (const c of codes) await expectPlainError(c);
    expect(await expectPlainError('9AAAA')).toMatch(/newer version/);
    const newer = '0' + toBase64Url(utf8('{"version":99,"sections":{"A":{}}}'));
    expect(await expectPlainError(newer)).toMatch(/newer version/);
    // odd keys never reach the object prototype
    const back = await decodeShare(proto).catch(() => null);
    expect({}.x).toBeUndefined();
    if (back) expect(back.version).toBe(4);
  });

  it('survives tampered codes', async () => {
    const { code } = await encodeShare(PRESETS.boomBap.pattern);
    const rnd = seeded(3);
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let k = 0; k < 150; k++) {
      const at = 1 + Math.floor(rnd() * (code.length - 1));
      const swap = chars[Math.floor(rnd() * chars.length)];
      const bad = code.slice(0, at) + swap + code.slice(at + 1);
      try {
        const p = await decodeShare(bad);
        expect(p).toEqual(normalizePattern(p));
      } catch (e) {
        expect(e.message).toMatch(PLAIN);
      }
    }
    // cut short
    for (const n of [2, 10, code.length >> 1, code.length - 1]) {
      try {
        const p = await decodeShare(code.slice(0, n));
        expect(p).toEqual(normalizePattern(p));
      } catch (e) {
        expect(e.message).toMatch(PLAIN);
      }
    }
  });

  it('stops inflating a deflate bomb early', async () => {
    const huge = utf8('{"version":4,"x":"' + ' '.repeat(5 * 1024 * 1024) + '"}');
    const code = '1' + toBase64Url(await deflateBytes(huge));
    expect(code.length).toBeLessThanOrEqual(MAX_SHARE_CODE);
    const t0 = performance.now();
    expect(await expectPlainError(code)).toMatch(/more data/);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
