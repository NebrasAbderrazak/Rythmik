import { describe, it, expect, vi } from 'vitest';
import { OfflineAudioContext } from 'node-web-audio-api';
import { clipTimeline, measureChainDelay } from '../src/audio/clip.js';
import { renderBeat } from '../src/audio/export.js';
import { emptyPattern, emptySection, defaultStep } from '../src/audio/pattern.js';
import { PRESETS } from '../src/audio/presets.js';
import { chanceRoll } from '../src/audio/sequence.js';
import { SWING_FACTOR, FLAM_SECONDS, secondsPerStep } from '../src/audio/constants.js';

vi.setConfig({ testTimeout: 30000 });

const SR = 44100;

function firstOnset(buf, threshold = 0.02, from = 0) {
  let first = -1;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = from; i < d.length; i++) {
      if (Math.abs(d[i]) > threshold) { if (first < 0 || i < first) first = i; break; }
    }
  }
  return first;
}

function only(id, steps, opts = {}) {
  const p = emptyPattern(opts.bpm ?? 120);
  p.swing = opts.swing ?? 0;
  for (const i of steps) p.sections.A.steps[id][i] = { ...defaultStep(id, i), ...(opts.step || {}) };
  return p;
}

describe('clipTimeline', () => {
  it('has one slot per 16th for 16 steps', () => {
    const p = only('kick', [0, 8]);
    const { slots, duration, stepDur } = clipTimeline(p, { bars: 2 });
    expect(stepDur).toBeCloseTo(secondsPerStep(120), 12);
    expect(duration).toBeCloseTo(32 * stepDur, 12);
    expect(slots).toHaveLength(32);
    slots.forEach((s, i) => {
      expect(s.section).toBe('A');
      expect(s.step).toBe(i % 16);
      expect(s.length).toBe(16);
      expect(s.time).toBeCloseTo(i * stepDur, 12);
    });
    expect(slots.filter((s) => s.hits.length).map((s) => s.step)).toEqual([0, 8, 0, 8]);
    expect(slots[0].hits).toEqual([{ id: 'kick', v: 0.8, r: 1, time: 0 }]);
  });

  it('counts through a 32-step section', () => {
    const p = emptyPattern();
    p.sections.A = emptySection(p.tracks, 32);
    p.sections.A.steps.snare[20] = defaultStep('snare');
    const { slots } = clipTimeline(p, { bars: 4 });
    expect(slots).toHaveLength(64);
    expect(slots.map((s) => s.step)).toEqual([...Array(32).keys(), ...Array(32).keys()]);
    expect(slots.every((s) => s.length === 32)).toBe(true);
    expect(slots.filter((s) => s.hits.length).map((s) => s.step)).toEqual([20, 20]);
  });

  it('follows the A/B chain', () => {
    const p = emptyPattern();
    p.sections.B = emptySection(p.tracks, 32);
    p.chain = ['A', 'B', 'A'];
    p.sections.A.steps.kick[0] = defaultStep('kick');
    p.sections.B.steps.clap[0] = defaultStep('clap');
    const { slots } = clipTimeline(p, { bars: 6 });
    expect(slots).toHaveLength(96);
    // A(16) B(32) A(16), then the chain starts over
    const order = [];
    for (const s of slots) if (s.step === 0) order.push(s.section);
    expect(order).toEqual(['A', 'B', 'A', 'A', 'B']);
    expect(slots[16]).toMatchObject({ section: 'B', step: 0, length: 32 });
    expect(slots[16].hits.map((h) => h.id)).toEqual(['clap']);
    expect(slots[48].hits.map((h) => h.id)).toEqual(['kick']);
  });

  it('applies swing, track swing, nudge, micro timing and flams', () => {
    const p = only('hat', [1, 2, 3], { swing: 0.4 });
    p.sections.A.steps.snare[3] = { ...defaultStep('snare'), f: true };
    p.sections.A.steps.kick[5] = { ...defaultStep('kick'), t: -0.1 };
    p.mixer.snare.swing = 0;
    p.mixer.kick.nudge = 0.2;
    const spb = secondsPerStep(120);
    const { slots } = clipTimeline(p, { bars: 1 });
    expect(slots[1].time).toBeCloseTo(spb + 0.4 * spb * SWING_FACTOR, 12);
    expect(slots[2].time).toBeCloseTo(2 * spb, 12);
    expect(slots[1].hits[0].time).toBeCloseTo(slots[1].time, 12);
    const snare = slots[3].hits.find((h) => h.id === 'snare');
    expect(snare.time).toBeCloseTo(3 * spb - FLAM_SECONDS, 12);
    const hat = slots[3].hits.find((h) => h.id === 'hat');
    expect(hat.time).toBeCloseTo(3 * spb + 0.4 * spb * SWING_FACTOR, 12);
    expect(slots[5].hits[0].time).toBeCloseTo(5 * spb + 0.4 * spb * SWING_FACTOR + 0.1 * spb, 12);
  });

  it('never puts a hit before zero', () => {
    const p = only('kick', [0], { step: { t: -0.25 } });
    p.mixer.kick.nudge = -0.5;
    expect(clipTimeline(p, { bars: 1 }).slots[0].hits[0].time).toBe(0);
  });

  it('leaves out muted tracks and chance misses like the render', () => {
    const p = only('hat', [...Array(16).keys()], { step: { c: 0.5 } });
    p.sections.A.steps.kick[0] = defaultStep('kick');
    p.sections.A.steps.snare[4] = defaultStep('snare');
    p.mixer.snare.mute = true;
    const { slots } = clipTimeline(p, { bars: 4 });
    expect(slots.some((s) => s.hits.some((h) => h.id === 'snare'))).toBe(false);
    slots.forEach((s, i) => {
      const played = chanceRoll(Math.floor(i / 16), i % 16, 'hat') < 0.5;
      expect(s.hits.some((h) => h.id === 'hat'), `slot ${i}`).toBe(played);
    });
    p.mixer.snare.mute = false;
    p.mixer.snare.solo = true;
    const solo = clipTimeline(p, { bars: 1 }).slots;
    expect(solo.flatMap((s) => s.hits.map((h) => h.id))).toEqual(['snare']);
  });

  it('works for every preset', () => {
    for (const [id, preset] of Object.entries(PRESETS)) {
      const { slots, duration } = clipTimeline(preset.pattern, { bars: 4 });
      expect(slots, id).toHaveLength(64);
      for (let i = 1; i < slots.length; i++) expect(slots[i].time).toBeGreaterThan(slots[i - 1].time);
      expect(slots[63].time).toBeLessThan(duration);
    }
  });

  it('rejects bad bar counts', () => {
    for (const bars of [0, -1, 1.5, 65, NaN, '4']) {
      expect(() => clipTimeline(emptyPattern(), { bars })).toThrow(RangeError);
    }
    expect(clipTimeline(emptyPattern()).slots).toHaveLength(64);
  });

  it('lines up with the rendered audio', async () => {
    // a swung, nudged kick on step 5 of bar 2
    const p = only('kick', [5], { swing: 0.3, bpm: 100 });
    p.mixer.kick.nudge = 0.15;
    const delay = await measureChainDelay(SR, OfflineAudioContext);
    expect(delay).toBeGreaterThanOrEqual(0);
    expect(delay).toBeLessThan(0.03);
    const clip = clipTimeline(p, { bars: 2, delay });
    const plain = clipTimeline(p, { bars: 2 });
    const hit = clip.slots[21].hits[0];
    expect(hit.id).toBe('kick');
    expect(hit.time - plain.slots[21].hits[0].time).toBeCloseTo(delay, 12);
    const tail = 0.5;
    const buf = await renderBeat(p, { bars: 2, tail, sampleRate: SR, OfflineAudioContext });
    expect(buf.length / SR - tail).toBeCloseTo(clip.duration, 3);
    // find each kick in its own bar, the attack crosses the threshold within a few ms
    const first = firstOnset(buf, 0.02) / SR;
    expect(Math.abs(first - clip.slots[5].hits[0].time)).toBeLessThan(0.004);
    const from = Math.round(clip.slots[16].gridTime * SR);
    const onset = firstOnset(buf, 0.02, from) / SR;
    expect(Math.abs(onset - hit.time)).toBeLessThan(0.004);
  });
});
