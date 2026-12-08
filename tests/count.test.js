import { describe, it, expect } from 'vitest';
import { count, ACTIONS } from '../src/ui/count.js';

const env = (protocol = 'https:') => {
  const sent = [];
  return { sent, location: { protocol }, navigator: { sendBeacon: (url, body) => (sent.push([url, body]), true) } };
};

describe('usage counts', () => {
  it('sends only the action name, with no body', () => {
    const e = env();
    expect(count('export-beat', {}, e)).toBe(true);
    expect(e.sent).toEqual([['/e/export-beat', undefined]]);
  });

  it('never sends from http, local dev or tests', () => {
    const e = env('http:');
    expect(count('play', {}, e)).toBe(false);
    expect(e.sent).toHaveLength(0);
    expect(count('play')).toBe(false);
  });

  it('ignores unknown actions', () => {
    const e = env();
    expect(count('anything-else', {}, e)).toBe(false);
    expect(e.sent).toHaveLength(0);
  });

  it('counts a once action only once per page', () => {
    const e = env();
    count('shared-open', { once: true }, e);
    count('shared-open', { once: true }, e);
    expect(e.sent).toHaveLength(1);
  });

  it('never throws when beacons are missing', () => {
    expect(count('clip', {}, { location: { protocol: 'https:' }, navigator: {} })).toBe(false);
  });

  it('lists every action the UI counts', () => {
    expect(ACTIONS).toContain('play');
    expect(new Set(ACTIONS).size).toBe(ACTIONS.length);
  });
});
