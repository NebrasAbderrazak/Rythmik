// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { studioTarget } from '../src/landing/forward.js';
import { SOCIAL_LINKS } from '../src/landing/links.js';
import { renderSocials } from '../src/landing/socials.js';
import { GROOVES, STEPS, createDemo, stepMs } from '../src/landing/demo.js';
import { siteMetaTags, normalizeSiteUrl } from '../scripts/site-meta.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const parse = (path) => new DOMParser().parseFromString(read(path), 'text/html');

describe('forwarding old links to the studio', () => {
  it('forwards the routes the studio knows, keeping the hash', () => {
    expect(studioTarget('#beat')).toBe('studio/#beat');
    expect(studioTarget('#booth')).toBe('studio/#booth');
    expect(studioTarget('#remix')).toBe('studio/#remix');
    expect(studioTarget('#guide')).toBe('studio/#guide');
    expect(studioTarget('#/BOOTH')).toBe('studio/#/BOOTH');
  });

  it('forwards shared beats', () => {
    expect(studioTarget('#beat?b=abc123')).toBe('studio/#beat?b=abc123');
    expect(studioTarget('#?b=abc123')).toBe('studio/#?b=abc123');
    expect(studioTarget('#b=abc123')).toBe('studio/#b=abc123');
    expect(studioTarget('#remix?x=1&b=abc')).toBe('studio/#remix?x=1&b=abc');
  });

  it('stays on the landing otherwise', () => {
    for (const hash of ['', '#', '#top', '#beats', '#about?tab=1', '#ld-feats-title', null, undefined, 'beat']) {
      expect(studioTarget(hash)).toBeNull();
    }
  });
});

describe('landing page HTML', () => {
  const doc = parse('index.html');

  it('has one primary link into the studio', () => {
    const links = [...doc.querySelectorAll('a[href="studio/"]')];
    expect(links).toHaveLength(1);
    expect(links[0].textContent.trim()).toBe('Open the studio');
  });

  it('has a title, description and link preview tags', () => {
    expect(doc.title).toMatch(/Rythmik/);
    expect(doc.querySelector('meta[name="description"]').content.length).toBeGreaterThan(50);
    for (const prop of ['og:type', 'og:site_name', 'og:title', 'og:description']) {
      expect(doc.querySelector(`meta[property="${prop}"]`)?.content, prop).toBeTruthy();
    }
    expect(doc.querySelector('meta[name="twitter:card"]').content).toBe('summary_large_image');
    expect(doc.querySelector('link[rel="icon"]')).not.toBeNull();
    expect(doc.querySelector('link[rel="apple-touch-icon"]')).not.toBeNull();
  });

  it('keeps headings in order and names the product once', () => {
    const levels = [...doc.querySelectorAll('h1, h2, h3, h4')].map((h) => Number(h.tagName[1]));
    expect(levels[0]).toBe(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    levels.reduce((prev, level) => {
      expect(level - prev).toBeLessThanOrEqual(1);
      return level;
    });
    expect(doc.querySelector('main')).not.toBeNull();
    expect(doc.querySelector('footer').textContent).toMatch(/Nebras Abderrazak/);
    expect(doc.querySelector('footer a[href="https://github.com/NebrasAbderrazak/Rythmik"]')).not.toBeNull();
  });

  it('lists the five things the studio does and the promise', () => {
    const names = [...doc.querySelectorAll('.ld-feat__name')].map((n) => n.textContent.trim());
    expect(names).toEqual(['Beat', 'Booth', 'Remix', 'Samples', 'Export']);
    expect(doc.querySelector('.ld-promise').textContent).toMatch(/Free\.\s+No account\.\s+Your sounds stay in your browser./);
  });

  it('ships the first groove as a static lit grid', () => {
    const rows = [...doc.querySelectorAll('[data-row]')];
    expect(rows).toHaveLength(GROOVES[0].rows.length);
    rows.forEach((row, r) => {
      const cells = [...row.querySelectorAll('.ld-pad')].map((pad) =>
        pad.classList.contains('is-soft') ? 'o' : pad.classList.contains('is-lit') ? 'x' : '.',
      );
      expect(cells.join('')).toBe(GROOVES[0].rows[r]);
    });
    expect(doc.querySelectorAll('.ld-step')).toHaveLength(STEPS);
  });

  it('shows every social as a "soon" item, never a dead link', () => {
    const items = [...doc.querySelectorAll('[data-socials] [data-social]')];
    expect(items.map((i) => i.dataset.social)).toEqual(SOCIAL_LINKS.map((l) => l.id));
    expect(doc.querySelectorAll('[data-socials] a')).toHaveLength(0);
  });
});

describe('studio page HTML', () => {
  const doc = parse('studio/index.html');

  it('mounts the app and points assets one level up', () => {
    expect(doc.getElementById('app')).not.toBeNull();
    expect(doc.querySelector('script[type="module"]').getAttribute('src')).toBe('/src/main.js');
    expect(doc.querySelector('link[rel="icon"]').getAttribute('href')).toBe('../favicon.svg');
  });

  it('has its own title and link preview tags', () => {
    expect(doc.title).toMatch(/Rythmik Studio/);
    for (const prop of ['og:type', 'og:title', 'og:description']) {
      expect(doc.querySelector(`meta[property="${prop}"]`)?.content, prop).toBeTruthy();
    }
    expect(doc.querySelector('meta[name="twitter:card"]').content).toBe('summary_large_image');
  });
});

describe('content security: nothing inline', () => {
  for (const page of ['index.html', 'studio/index.html']) {
    it(`${page} has no inline script, style or handlers`, () => {
      const doc = parse(page);
      expect(doc.querySelectorAll('style')).toHaveLength(0);
      expect(doc.querySelectorAll('[style]')).toHaveLength(0);
      for (const script of doc.querySelectorAll('script')) {
        expect(script.getAttribute('src')).toBeTruthy();
        expect(script.textContent.trim()).toBe('');
      }
      for (const node of doc.querySelectorAll('*')) {
        for (const attr of node.attributes) expect(attr.name.startsWith('on'), `${attr.name} on ${node.tagName}`).toBe(false);
      }
      expect(read(page)).not.toMatch(/javascript:/i);
    });
  }
});

describe('social links', () => {
  const list = () => document.createElement('ul');

  it('list the four platforms', () => {
    expect(SOCIAL_LINKS.map((l) => l.id)).toEqual(['tiktok', 'instagram', 'youtube', 'soundcloud']);
    for (const link of SOCIAL_LINKS) expect(typeof link.url).toBe('string');
  });

  it('render empty ones as disabled "soon" items', () => {
    const ul = renderSocials(list(), SOCIAL_LINKS.map((l) => ({ ...l, url: '' })));
    expect(ul.children).toHaveLength(4);
    expect(ul.querySelectorAll('a')).toHaveLength(0);
    for (const item of ul.querySelectorAll('[data-social]')) {
      expect(item.tagName).toBe('SPAN');
      expect(item.classList.contains('is-off')).toBe(true);
      expect(item.hasAttribute('href')).toBe(false);
      expect(item.textContent).toMatch(/Soon/);
    }
    expect(ul.textContent).toMatch(/TikTok/);
  });

  it('render filled ones as real links', () => {
    const ul = renderSocials(list(), [
      { id: 'tiktok', label: 'TikTok', url: 'https://www.tiktok.com/@example' },
      { id: 'youtube', label: 'YouTube', url: '' },
    ]);
    const link = ul.querySelector('a');
    expect(link.getAttribute('href')).toBe('https://www.tiktok.com/@example');
    expect(link.classList.contains('is-off')).toBe(false);
    expect(link.textContent).not.toMatch(/Soon/);
    expect(ul.querySelectorAll('a')).toHaveLength(1);
    expect(ul.querySelector('[data-social="youtube"]').tagName).toBe('SPAN');
  });

  it('refuse anything that is not an https URL', () => {
    const ul = renderSocials(list(), [
      { id: 'a', label: 'A', url: 'javascript:alert(1)' },
      { id: 'b', label: 'B', url: 'http://example.com' },
      { id: 'c', label: 'C', url: '@handle' },
    ]);
    expect(ul.querySelectorAll('a')).toHaveLength(0);
  });
});

describe('demo grid', () => {
  afterEach(() => vi.useRealTimers());

  const mount = () => {
    document.body.innerHTML = parse('index.html').body.innerHTML;
    return document.querySelector('[data-demo]');
  };

  it('has well formed grooves', () => {
    for (const groove of GROOVES) {
      expect(groove.rows).toHaveLength(4);
      for (const row of groove.rows) expect(row).toMatch(/^[xo.]{16}$/);
      expect(groove.bpm).toBeGreaterThanOrEqual(60);
      expect(groove.bpm).toBeLessThanOrEqual(180);
    }
    expect(stepMs(120)).toBe(125);
  });

  it('stays still when asked not to autoplay', () => {
    vi.useFakeTimers();
    const root = mount();
    const demo = createDemo(root, { autoplay: false });
    vi.advanceTimersByTime(2000);
    expect(demo.isRunning()).toBe(false);
    expect(root.querySelectorAll('.is-current, .is-hit, .ld-step.is-on')).toHaveLength(0);
    expect(root.querySelectorAll('.ld-pad.is-lit').length).toBeGreaterThan(0);
    expect(root.querySelector('[data-run]').getAttribute('aria-pressed')).toBe('false');
  });

  it('runs a playhead and stops from the Run key', () => {
    vi.useFakeTimers();
    const root = mount();
    const demo = createDemo(root, { autoplay: true });
    const run = root.querySelector('[data-run]');
    expect(run.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('.ld-step.is-on')).toHaveLength(1);
    expect(root.querySelectorAll('.ld-pad.is-current')).toHaveLength(4);
    vi.advanceTimersByTime(stepMs(GROOVES[0].bpm) * 3 + 5);
    expect([...root.querySelectorAll('.ld-step')].findIndex((s) => s.classList.contains('is-on'))).toBe(3);
    for (const hit of root.querySelectorAll('.is-hit')) expect(hit.classList.contains('is-lit')).toBe(true);
    run.click();
    expect(demo.isRunning()).toBe(false);
    expect(root.querySelectorAll('.is-current, .is-hit, .ld-step.is-on')).toHaveLength(0);
    run.click();
    expect(demo.isRunning()).toBe(true);
    demo.stop();
  });

  it('moves to the next groove after two bars', () => {
    const root = mount();
    const demo = createDemo(root, { autoplay: false });
    for (let i = 0; i < STEPS * 2 + 1; i++) demo.advance();
    expect(demo.groove()).toBe(GROOVES[1]);
    expect(root.querySelector('[data-lcd="name"]').textContent).toBe(GROOVES[1].name);
  });
});

describe('absolute link preview tags', () => {
  it('are left out when no site URL is set', () => {
    expect(siteMetaTags('', '/index.html')).toEqual([]);
    expect(siteMetaTags(undefined, '/index.html')).toEqual([]);
    expect(siteMetaTags('rythmik.example.com', '/index.html')).toEqual([]);
  });

  it('use absolute URLs for both pages', () => {
    const find = (tags, key) => tags.find((t) => t.attrs.property === key || t.attrs.name === key || t.attrs.rel === key);
    const home = siteMetaTags('https://rythmik.example.com/', '/index.html');
    expect(find(home, 'og:url').attrs.content).toBe('https://rythmik.example.com/');
    expect(find(home, 'og:image').attrs.content).toBe('https://rythmik.example.com/og.png');
    expect(find(home, 'twitter:image').attrs.content).toBe('https://rythmik.example.com/og.png');
    expect(find(home, 'canonical').attrs.href).toBe('https://rythmik.example.com/');
    const studio = siteMetaTags('https://rythmik.example.com', '/studio/index.html');
    expect(find(studio, 'og:url').attrs.content).toBe('https://rythmik.example.com/studio/');
    expect(find(studio, 'og:image').attrs.content).toBe('https://rythmik.example.com/og.png');
    expect(normalizeSiteUrl(' https://a.example/// ')).toBe('https://a.example');
  });
});

describe('landing stays light and self contained', () => {
  it('never imports the audio engine or the studio UI', () => {
    const dir = join(root, 'src/landing');
    for (const file of readdirSync(dir)) {
      const source = readFileSync(join(dir, file), 'utf8');
      expect(source, file).not.toMatch(/\/(audio|ui)\//);
    }
  });

  it('has its preview image, touch icon and robots file', () => {
    for (const file of ['og.png', 'apple-touch-icon.png', 'favicon.svg', 'robots.txt']) {
      expect(existsSync(join(root, 'public', file)), file).toBe(true);
    }
    const png = readFileSync(join(root, 'public/og.png'));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    const icon = readFileSync(join(root, 'public/apple-touch-icon.png'));
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([180, 180]);
  });
});
