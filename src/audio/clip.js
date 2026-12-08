// Step timeline for drawing a video in sync with renderBeat. No DOM.
import { STEPS, FLAM_SECONDS, secondsPerStep, swingOffset } from './constants.js';
import { normalizePattern, loopLength, locate } from './pattern.js';
import { chanceRoll, isAudible } from './sequence.js';

export { measureChainDelay } from './takes.js';

export const MAX_CLIP_BARS = 64;

/**
 * Every step renderBeat(pattern, { bars }) plays, in time order.
 * Slot time is the grid time plus the pattern swing. Each hit carries its own
 * `time`: the moment it first sounds (track swing, nudge, micro timing, flam).
 * Chance uses the same per-pass rolls as the render, so a skipped hit is left
 * out here too. Muted or soloed-away tracks are left out.
 * The master chain sounds everything a little late (compressor look-ahead,
 * around 17 ms); pass delay = await measureChainDelay(sampleRate) to match
 * the rendered audio to the sample.
 * @param {object} pattern
 * @param {{ bars?: number, delay?: number }} [opts] bars of 16 steps across the chain
 *   (default 4); delay in seconds added to slot and hit times (default 0)
 * @returns {{ duration: number, stepDur: number, slots: Array<{
 *   time: number, gridTime: number, section: 'A'|'B', step: number, length: number,
 *   hits: Array<{ id: string, v: number, r: number, time: number }> }> }}
 */
export function clipTimeline(pattern, opts = {}) {
  const { bars = 4 } = opts;
  const delay = Number.isFinite(opts.delay) ? opts.delay : 0;
  if (!Number.isInteger(bars) || bars < 1 || bars > MAX_CLIP_BARS) {
    throw new RangeError(`bars must be a whole number from 1 to ${MAX_CLIP_BARS}`);
  }
  const p = normalizePattern(pattern);
  const spb = secondsPerStep(p.bpm);
  const len = loopLength(p);
  const total = bars * STEPS;
  const slots = [];
  for (let i = 0; i < total; i++) {
    const at = i % len;
    const pass = Math.floor(i / len);
    const loc = locate(p, at);
    const sec = p.sections[loc.section];
    const gridTime = i * spb;
    const hits = [];
    for (const id of p.tracks) {
      const s = sec.steps[id]?.[loc.step];
      if (!s || !isAudible(p.mixer, id)) continue;
      if (s.c < 1 && chanceRoll(pass, at, id) >= s.c) continue;
      const ch = p.mixer[id];
      const swing = ch.swing ?? p.swing;
      const t0 = gridTime + swingOffset(loc.step, swing, spb) + ((ch.nudge || 0) + (s.t || 0)) * spb;
      // the render never plays before 0
      const time = Math.max(0, s.f ? t0 - FLAM_SECONDS : t0) + delay;
      hits.push({ id, v: s.v, r: s.r, time });
    }
    slots.push({
      time: gridTime + swingOffset(loc.step, p.swing, spb) + delay,
      gridTime,
      section: loc.section,
      step: loc.step,
      length: sec.length,
      hits,
    });
  }
  return { duration: total * spb, stepDur: spb, slots };
}
