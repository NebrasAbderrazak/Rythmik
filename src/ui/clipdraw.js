// Draws one frame of a vertical clip. Pure: a 2D context and plain data in, pixels out.
const BAR = 16;
const FLASH_SECONDS = 0.24;
const FONT = '"Chakra Petch", ui-monospace, Consolas, monospace';
// phone apps cover the bottom fifth of a vertical video; nothing that matters goes there
const SAFE_BOTTOM = 0.8;

export const CLIP_SIZES = [
  { id: '1080', width: 1080, height: 1920, text: '1080 x 1920' },
  { id: '720', width: 720, height: 1280, text: '720 x 1280' },
];

const C = {
  page: '#12100e',
  chassis: '#221e1a',
  edge: '#0c0a08',
  recess: '#141210',
  pad: '#3c362f',
  line: '#5a5147',
  text: '#f0e9dd',
  dim: '#c4bbab',
  silk: '#cfc5b4',
  accent: '#7ed957',
  deep: '#4f9a33',
  ledOff: '#3a3129',
};

const clamp01 = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);

/**
 * Peak envelope of some audio, 0..1 per bin, scaled so the loudest bin is 1.
 * @param {ArrayLike<number>[]} channels sample arrays of equal length
 */
export function envelope(channels, bins = 96) {
  const out = new Float32Array(bins);
  const length = channels[0]?.length || 0;
  if (!length) return out;
  const size = length / bins;
  // a few hundred samples per bin are plenty for a picture
  const stride = Math.max(1, Math.floor(size / 400));
  let top = 0;
  for (let b = 0; b < bins; b++) {
    const end = Math.min(length, Math.floor((b + 1) * size));
    let peak = 0;
    for (const ch of channels) {
      for (let i = Math.floor(b * size); i < end; i += stride) {
        const v = ch[i] < 0 ? -ch[i] : ch[i];
        if (v > peak) peak = v;
      }
    }
    out[b] = peak;
    if (peak > top) top = peak;
  }
  if (top > 0) for (let b = 0; b < bins; b++) out[b] /= top;
  return out;
}

/**
 * Everything a clip needs, fixed for the whole recording.
 * timeline: clipTimeline() result, or null for a clip without a step grid.
 * panels: [{ label, env, span }] waveforms under the grid; span = seconds the envelope covers.
 */
export function clipScene({
  width = 1080, height = 1920, title = '', kind = 'Beat maker', bpm = null, pattern = null, timeline = null,
  names = {}, panels = [], duration = 0, site = '',
} = {}) {
  const tracks = pattern && timeline ? pattern.tracks.slice() : [];
  return {
    width,
    height,
    title: String(title || '').trim().toUpperCase(),
    kind: String(kind || '').toUpperCase(),
    bpm: Number.isFinite(bpm) ? Math.round(bpm) : null,
    pattern,
    timeline,
    tracks,
    names: Object.fromEntries(tracks.map((id) => [id, String(names[id] || id).toUpperCase()])),
    panels: panels.filter((p) => p?.env?.length),
    bars: timeline ? Math.max(1, Math.ceil(timeline.slots.length / BAR)) : 0,
    duration: duration > 0 ? duration : timeline?.duration || 1,
    site: String(site || '').replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
  };
}

/** What is lit at time t (seconds from the start of the clip's audio). */
export function clipState(scene, t) {
  const state = {
    progress: clamp01(t / scene.duration),
    section: 'A',
    page: 0,
    step: -1,
    bar: 0,
    flashes: new Map(),
  };
  const slots = scene.timeline?.slots;
  if (!slots?.length) return state;
  const stepDur = scene.timeline.stepDur;
  let lo = 0;
  let hi = slots.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (slots[mid].time <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const shown = slots[Math.max(0, idx)];
  const ended = t >= slots[slots.length - 1].time + stepDur;
  state.section = shown.section;
  state.page = Math.floor(shown.step / BAR);
  state.step = idx >= 0 && !ended ? shown.step % BAR : -1;
  state.bar = idx < 0 ? 0 : Math.floor(idx / BAR) + 1;
  // a flash outlives its step, and a swung or nudged hit can sound before its slot starts
  const from = Math.max(0, idx - 8);
  const to = Math.min(slots.length - 1, idx + 1);
  for (let i = from; i <= to; i++) {
    const slot = slots[i];
    if (slot.section !== state.section || Math.floor(slot.step / BAR) !== state.page) continue;
    for (const hit of slot.hits) {
      if (t < hit.time) continue;
      let start = hit.time;
      // a roll flashes once per hit
      if (hit.r > 1) {
        const sub = stepDur / hit.r;
        start += Math.min(hit.r - 1, Math.floor((t - start) / sub)) * sub;
      }
      const level = (1 - (t - start) / FLASH_SECONDS) * (0.6 + 0.4 * clamp01(hit.v));
      if (level <= 0) continue;
      const key = `${hit.id}:${slot.step % BAR}`;
      if (level > (state.flashes.get(key) || 0)) state.flashes.set(key, level);
    }
  }
  return state;
}

/** Where things sit, in pixels. Everything important stays above the bottom fifth. */
export function clipLayout(scene) {
  const { width: W, height: H } = scene;
  const u = W / 1080;
  const mx = 90 * u;
  const cw = W - 2 * mx;
  const top = 0.075 * H;
  const safe = SAFE_BOTTOM * H;
  const name = { x: mx, y: top, w: cw, h: 104 * u };
  const lcd = { x: mx, y: name.y + name.h + 34 * u, w: cw, h: 196 * u };
  const brand = { x: mx, y: safe - 48 * u, w: cw, h: 40 * u };
  const progress = { x: mx, y: brand.y - 50 * u, w: cw, h: 12 * u };
  const hasGrid = scene.tracks.length > 0;
  const leds = { x: mx, y: progress.y - 56 * u, w: cw, h: 22 * u };
  const body = { x: mx, y: lcd.y + lcd.h + 48 * u, w: cw };
  body.h = (hasGrid ? leds.y : progress.y) - 36 * u - body.y;

  const panelCount = scene.panels.length;
  const gapY = 30 * u;
  let grid = null;
  const panels = [];
  if (hasGrid) {
    const panelH = 150 * u;
    const gridH = body.h - panelCount * (panelH + gapY);
    const rows = scene.tracks.length;
    const rowGap = 8 * u;
    const rowH = Math.min(88 * u, (gridH - (rows - 1) * rowGap) / rows);
    const used = rows * rowH + (rows - 1) * rowGap;
    const labelW = 104 * u;
    const gap = 6 * u;
    const groupGap = 14 * u;
    const padW = (cw - labelW - 3 * groupGap - 12 * gap) / BAR;
    const x0 = mx + labelW;
    const cols = [];
    let x = x0;
    for (let i = 0; i < BAR; i++) {
      cols.push(x);
      x += padW + (i % 4 === 3 ? groupGap : gap);
    }
    grid = { x: mx, y: body.y + (gridH - used) / 2, labelW, cols, padW, rowH, rowGap, h: used };
    for (let i = 0; i < panelCount; i++) {
      panels.push({ x: mx, y: body.y + gridH + gapY + i * (panelH + gapY), w: cw, h: panelH });
    }
  } else if (panelCount) {
    const panelH = Math.min(420 * u, (body.h - (panelCount - 1) * gapY) / panelCount);
    const used = panelCount * panelH + (panelCount - 1) * gapY;
    const y0 = body.y + (body.h - used) / 2;
    for (let i = 0; i < panelCount; i++) panels.push({ x: mx, y: y0 + i * (panelH + gapY), w: cw, h: panelH });
  }
  return { u, W, H, safe, name, lcd, body, grid, panels, leds: hasGrid ? leds : null, progress, brand };
}

// ---- small drawing helpers ----

function box(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function fillBox(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  box(ctx, x, y, w, h, r);
  ctx.fill();
}

function write(ctx, text, x, y, { size, weight = 600, color = C.text, align = 'left', spacing = 0, baseline = 'alphabetic' }) {
  ctx.font = `${weight} ${Math.round(size)}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing.toFixed(1)}px`;
  ctx.fillText(text, x, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

// Cuts a text until it fits; the font must be set by the caller's size and weight.
function fit(ctx, text, maxWidth, size, weight) {
  ctx.font = `${weight} ${Math.round(size)}px ${FONT}`;
  let out = text;
  while (out.length > 1 && ctx.measureText(out).width > maxWidth) out = out.slice(0, -1).trimEnd();
  return out;
}

function glow(ctx, color, blur) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function led(ctx, x, y, r, on) {
  ctx.save();
  if (on) glow(ctx, C.accent, r * 2.2);
  ctx.fillStyle = on ? C.accent : C.ledOff;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (on) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    ctx.arc(x - r * 0.28, y - r * 0.3, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }
}

function screw(ctx, x, y, r) {
  ctx.fillStyle = '#3a342e';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = Math.max(1, r * 0.28);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.6, y - r * 0.6);
  ctx.lineTo(x + r * 0.6, y + r * 0.6);
  ctx.stroke();
}

// ---- parts ----

function drawChassis(ctx, L) {
  const { u, W, H } = L;
  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);
  const inset = 26 * u;
  fillBox(ctx, inset, inset, W - 2 * inset, H - 2 * inset, 20 * u, C.chassis);
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 3 * u;
  box(ctx, inset, inset, W - 2 * inset, H - 2 * inset, 20 * u);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 240, 220, 0.07)';
  ctx.lineWidth = 2 * u;
  box(ctx, inset + 4 * u, inset + 4 * u, W - 2 * inset - 8 * u, H - 2 * inset - 8 * u, 17 * u);
  ctx.stroke();
  const s = inset + 34 * u;
  for (const [x, y] of [[s, s], [W - s, s], [s, H - s], [W - s, H - s]]) screw(ctx, x, y, 11 * u);
  // speaker grille: fills the part of the frame that phone apps cover anyway
  ctx.fillStyle = C.recess;
  const cols = 22;
  const rows = 7;
  const gx = L.name.x + 40 * u;
  const gw = W - 2 * gx;
  const gy = L.safe + 0.035 * H;
  const gh = 0.105 * H;
  const dot = 12 * u;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      box(ctx, gx + (c / (cols - 1)) * (gw - dot), gy + (r / (rows - 1)) * (gh - dot), dot, dot, dot / 2);
      ctx.fill();
    }
  }
}

function drawNameplate(ctx, scene, L) {
  const { u, name } = L;
  const mid = name.y + name.h * 0.5;
  led(ctx, name.x + 16 * u, mid - 4 * u, 14 * u, true);
  write(ctx, 'RYTHMIK', name.x + 52 * u, mid, { size: 92 * u, weight: 700, spacing: 4 * u, baseline: 'middle' });
  if (scene.kind) {
    write(ctx, scene.kind, name.x + name.w, mid + 6 * u, {
      size: 26 * u, color: C.silk, align: 'right', spacing: 5 * u, baseline: 'middle',
    });
  }
  ctx.fillStyle = C.edge;
  ctx.fillRect(name.x, name.y + name.h + 8 * u, name.w, 3 * u);
  ctx.fillStyle = 'rgba(255, 240, 220, 0.06)';
  ctx.fillRect(name.x, name.y + name.h + 11 * u, name.w, 2 * u);
}

function drawLcd(ctx, scene, state, L) {
  const { u, lcd } = L;
  fillBox(ctx, lcd.x, lcd.y, lcd.w, lcd.h, 8 * u, '#0d0b0a');
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3 * u;
  box(ctx, lcd.x, lcd.y, lcd.w, lcd.h, 8 * u);
  ctx.stroke();
  const pad = 30 * u;
  const title = fit(ctx, scene.title || 'MY BEAT', lcd.w - 2 * pad, 66 * u, 700);
  ctx.save();
  glow(ctx, 'rgba(126, 217, 87, 0.45)', 14 * u);
  write(ctx, title, lcd.x + pad, lcd.y + 84 * u, { size: 66 * u, weight: 700, color: C.accent, spacing: 2 * u });
  ctx.restore();
  const y2 = lcd.y + lcd.h - 34 * u;
  if (scene.bpm != null) {
    write(ctx, `${scene.bpm} BPM`, lcd.x + pad, y2, { size: 44 * u, color: C.text, spacing: 2 * u });
  }
  let right = '';
  if (scene.bars) {
    const bar = Math.max(1, Math.min(scene.bars, state.bar || 1));
    right = `${scene.pattern?.sections?.B ? `${state.section}  ` : ''}BAR ${bar}/${scene.bars}`;
  }
  if (right) write(ctx, right, lcd.x + lcd.w - pad, y2, { size: 44 * u, color: C.dim, align: 'right', spacing: 2 * u });
}

function drawGrid(ctx, scene, state, L) {
  const { u, grid } = L;
  const section = scene.pattern.sections?.[state.section] || scene.pattern.sections?.A;
  const offset = state.page * BAR;
  const labelSize = Math.max(14 * u, Math.min(27 * u, grid.rowH * 0.42));
  const r = 5 * u;
  scene.tracks.forEach((id, row) => {
    const y = grid.y + row * (grid.rowH + grid.rowGap);
    const label = fit(ctx, scene.names[id], grid.labelW - 14 * u, labelSize, 600);
    write(ctx, label, grid.x, y + grid.rowH / 2, { size: labelSize, color: C.silk, spacing: 1.5 * u, baseline: 'middle' });
    const steps = section?.steps?.[id] || [];
    for (let i = 0; i < BAR; i++) {
      const x = grid.cols[i];
      const on = !!steps[offset + i];
      const flash = state.flashes.get(`${id}:${i}`) || 0;
      fillBox(ctx, x, y, grid.padW, grid.rowH, r, i % 8 < 4 ? C.pad : '#463f37');
      if (on) {
        ctx.globalAlpha = 0.72;
        fillBox(ctx, x, y, grid.padW, grid.rowH, r, C.deep);
        ctx.globalAlpha = 1;
      }
      if (flash > 0) {
        ctx.save();
        glow(ctx, C.accent, 26 * u * flash);
        ctx.globalAlpha = Math.min(1, flash * 1.15);
        fillBox(ctx, x, y, grid.padW, grid.rowH, r, C.accent);
        ctx.restore();
        ctx.globalAlpha = 0.5 * flash;
        fillBox(ctx, x + 3 * u, y + 3 * u, grid.padW - 6 * u, Math.max(2 * u, grid.rowH * 0.22), r, '#efffe4');
        ctx.globalAlpha = 1;
      }
      if (i === state.step) {
        ctx.fillStyle = 'rgba(255, 240, 220, 0.13)';
        box(ctx, x, y, grid.padW, grid.rowH, r);
        ctx.fill();
      }
    }
  });
}

function drawLeds(ctx, state, L) {
  const { u, leds, grid } = L;
  const y = leds.y + leds.h / 2;
  write(ctx, 'STEP', leds.x, y, { size: 22 * u, color: C.silk, spacing: 4 * u, baseline: 'middle' });
  for (let i = 0; i < BAR; i++) led(ctx, grid.cols[i] + grid.padW / 2, y, (i % 4 === 0 ? 10 : 8) * u, i === state.step);
}

function drawPanel(ctx, panel, rect, t, u) {
  fillBox(ctx, rect.x, rect.y, rect.w, rect.h, 8 * u, C.recess);
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 2 * u;
  box(ctx, rect.x, rect.y, rect.w, rect.h, 8 * u);
  ctx.stroke();
  write(ctx, String(panel.label || '').toUpperCase(), rect.x + 18 * u, rect.y + 34 * u, { size: 22 * u, color: C.silk, spacing: 4 * u });
  const env = panel.env;
  const n = env.length;
  const padX = 18 * u;
  const top = rect.y + 48 * u;
  const h = rect.h - 48 * u - 16 * u;
  const slot = (rect.w - 2 * padX) / n;
  const barW = Math.max(1, slot * 0.62);
  const span = panel.span > 0 ? panel.span : 1;
  const head = clamp01(t / span) * n;
  const mid = top + h / 2;
  for (let i = 0; i < n; i++) {
    const half = Math.max(1.5 * u, (env[i] * h) / 2);
    const played = i + 0.5 < head;
    const now = i <= head && head < i + 1 && t < span;
    ctx.fillStyle = now ? C.accent : played ? C.deep : C.line;
    ctx.fillRect(rect.x + padX + i * slot, mid - half, barW, half * 2);
  }
}

function drawProgress(ctx, state, L) {
  const { u, progress } = L;
  fillBox(ctx, progress.x, progress.y, progress.w, progress.h, progress.h / 2, C.recess);
  const w = Math.max(progress.h, progress.w * state.progress);
  fillBox(ctx, progress.x, progress.y, w, progress.h, progress.h / 2, C.accent);
  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 1.5 * u;
  box(ctx, progress.x, progress.y, progress.w, progress.h, progress.h / 2);
  ctx.stroke();
}

function drawBrand(ctx, scene, L) {
  const { u, brand } = L;
  const y = brand.y + brand.h / 2;
  write(ctx, 'MADE WITH RYTHMIK', brand.x, y, { size: 26 * u, color: C.silk, spacing: 5 * u, baseline: 'middle' });
  if (!scene.site) return;
  ctx.font = `600 ${Math.round(26 * u)}px ${FONT}`;
  const taken = ctx.measureText('MADE WITH RYTHMIK').width + 17 * 5 * u + 36 * u;
  const site = fit(ctx, scene.site, brand.w - taken, 28 * u, 600);
  write(ctx, site, brand.x + taken, y, { size: 28 * u, color: C.text, spacing: 1 * u, baseline: 'middle' });
}

/** Paints the whole frame for time t. */
export function drawClip(ctx, scene, t, layout = clipLayout(scene)) {
  const state = clipState(scene, t);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  drawChassis(ctx, layout);
  drawNameplate(ctx, scene, layout);
  drawLcd(ctx, scene, state, layout);
  if (layout.grid) {
    drawGrid(ctx, scene, state, layout);
    drawLeds(ctx, state, layout);
  }
  scene.panels.forEach((p, i) => drawPanel(ctx, p, layout.panels[i], t, layout.u));
  drawProgress(ctx, state, layout);
  drawBrand(ctx, scene, layout);
  ctx.restore();
  return state;
}
