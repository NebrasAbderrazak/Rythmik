// "Export clip": a vertical video of the machine playing your beat or your take.
import { renderBeat } from '../audio/export.js';
import { clipTimeline, measureChainDelay, MAX_CLIP_BARS } from '../audio/clip.js';
import { VOICES } from '../audio/engine.js';
import { normalizePattern, loopLength } from '../audio/pattern.js';
import { clipScene, clipLayout, drawClip, envelope, CLIP_SIZES } from './clipdraw.js';
import { clipSupport, openClipAudio, recordClip } from './cliprecord.js';
import { helpLabel, helpTip } from './helptip.js';
import { el, downloadBlob, setUnavailable, isUnavailable } from './dom.js';
import { count } from './count.js';

export const CLIP_BARS = [4, 8, 16];
export const MAX_CLIP_SECONDS = 60;
// seconds of ring-out kept after the last bar
const CLIP_TAIL = 2;
const TITLE_MAX = 24;
const STEPS_PER_BAR = 16;
const SITE = import.meta.env.VITE_SITE_URL || '';

const voiceNames = new Map(VOICES.map((v) => [v.id, v.name]));
let uid = 0;

// one clip at a time across the app
let current = null;
const panels = new Set();
const syncAll = () => panels.forEach((p) => p.sync());

const barSeconds = (bpm) => 240 / bpm;

export function clipTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Track names for the picture; `nameOf` covers sample tracks. */
export function clipNames(pattern, nameOf = null) {
  return Object.fromEntries(pattern.tracks.map((id) => [id, nameOf?.(id) || voiceNames.get(id) || 'Sample']));
}

/** Sound and picture data for a clip of the beat alone. */
export async function beatClipSource(pattern, { bars, title = '', nameOf = null } = {}) {
  const buffer = await renderBeat(pattern, { bars });
  const delay = (await measureChainDelay(buffer.sampleRate)) ?? 0;
  const timeline = clipTimeline(pattern, { bars, delay });
  return {
    buffer,
    duration: Math.min(buffer.duration, timeline.duration + delay + CLIP_TAIL),
    scene: { title: title || 'My beat', kind: 'Beat maker', bpm: pattern.bpm, pattern, timeline, names: clipNames(pattern, nameOf) },
  };
}

/**
 * The steps a take's mix plays. The mix starts the loop where the take started
 * (take.loopPos, take.loopPass), so the timeline is built from the loop start and cut there.
 */
export function takeTimeline(pattern, take, delay = 0) {
  const p = normalizePattern({ ...pattern, bpm: take.bpm });
  const pos = Number.isInteger(take.loopPos) ? take.loopPos : 0;
  const pass = Number.isInteger(take.loopPass) ? take.loopPass : 0;
  const want = take.bars * STEPS_PER_BAR;
  let skip = pass * loopLength(p) + pos;
  // too far into the loop to rebuild the same chance rolls; the steps still match
  if (Math.ceil((skip + want) / STEPS_PER_BAR) > MAX_CLIP_BARS) skip = pos;
  const full = clipTimeline(p, { bars: Math.ceil((skip + want) / STEPS_PER_BAR) });
  const lead = skip * full.stepDur;
  const slots = full.slots.slice(skip, skip + want).map((s) => ({
    ...s,
    time: s.time - lead + delay,
    gridTime: s.gridTime - lead,
    hits: s.hits.map((h) => ({ ...h, time: Math.max(0, h.time - lead) + delay })),
  }));
  return { duration: want * full.stepDur, stepDur: full.stepDur, slots };
}

/** Sound and picture data for a clip of a take: the mix, the steps (over the beat) and the voice. */
export async function takeClipSource(booth, pattern, take, { nameOf = null } = {}) {
  await booth.prepareVoice?.(take.id);
  const [mix, vocal] = await Promise.all([booth.renderMix(take.id), booth.renderVocal(take.id, { processed: true })]);
  const channels = (b) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
  const overSong = take.backing?.type === 'remix';
  const panelsData = [{ label: 'Voice', env: envelope(channels(vocal), 96), span: vocal.duration }];
  let timeline = null;
  let delay = 0;
  if (overSong) {
    panelsData.unshift({ label: 'Mix', env: envelope(channels(mix), 96), span: mix.duration });
  } else {
    delay = (await measureChainDelay(mix.sampleRate)) ?? 0;
    timeline = takeTimeline(pattern, take, delay);
  }
  const bars = timeline ? timeline.duration : take.duration;
  return {
    buffer: mix,
    duration: Math.min(mix.duration, bars + delay + CLIP_TAIL),
    scene: {
      title: take.name || 'My take',
      kind: 'Rap booth',
      bpm: take.bpm,
      pattern: timeline ? { ...pattern, bpm: take.bpm } : null,
      timeline,
      names: timeline ? clipNames(pattern, nameOf) : {},
      panels: panelsData,
    },
  };
}

async function loadFonts() {
  try {
    await Promise.all(['600 40px "Chakra Petch"', '700 40px "Chakra Petch"'].map((f) => document.fonts.load(f)));
  } catch {
    // the fallback font is drawn instead
  }
}

/**
 * The clip controls for one place in the app.
 * prepare({ bars }) resolves to { buffer, duration, scene }.
 * quiet() stops whatever is sounding before the clip plays; onBusy(on) lets the host lock its own controls.
 */
export function createClipPanel({
  label, prepare, lengths = false, tip = false, hint = '', quiet = () => {}, onBusy = () => {}, getBpm = () => 120,
}) {
  const id = `rk-clip-${++uid}`;
  const support = clipSupport();
  let busy = false;
  let abort = null;
  let blocked = false; // the host says not now (no take, a take is recording)

  const barsSelect = el('select', { id: `${id}-bars`, class: 'rk-select' }, CLIP_BARS.map((n) => el('option', { value: n })));
  barsSelect.value = '8';
  const titleInput = el('input', {
    id: `${id}-title`, type: 'text', class: 'rk-textfield', maxlength: TITLE_MAX, autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Preset or take name',
  });
  const sizeSelect = el('select', { id: `${id}-size`, class: 'rk-select' }, CLIP_SIZES.map((s) => el('option', { value: s.id, text: s.text })));
  const btnLabel = el('span', { text: label });
  const btn = el('button', { type: 'button', class: 'rk-key rk-clip__go' }, [btnLabel]);
  const cancelBtn = el('button', { type: 'button', class: 'rk-key rk-clip__cancel', hidden: true, text: 'Cancel clip' });
  const canvas = el('canvas', { class: 'rk-clip__screen', role: 'img', 'aria-label': 'Preview of the clip being recorded', width: 0, height: 0 });
  const bar = el('progress', { class: 'rk-clip__bar', max: 1, value: 0, 'aria-label': 'Clip recording progress' });
  const clock = el('span', { class: 'rk-clip__clock', 'aria-hidden': 'true' });
  const stage = el('div', { class: 'rk-clip__stage', hidden: true }, [canvas, el('div', { class: 'rk-clip__meter' }, [bar, clock])]);
  const msg = el('p', { class: 'rk-msg', role: 'status' });
  const note = el('p', { class: 'rk-hint', text: support.ok ? hint : support.reason });

  const node = el('div', { class: 'rk-clip' }, [
    lengths ? el('div', { class: 'rk-field' }, [helpLabel('clipBars', { forId: barsSelect.id }), barsSelect]) : null,
    el('div', { class: 'rk-subpanel rk-adv' }, [
      el('div', { class: 'rk-field' }, [helpLabel('clipTitle', { forId: titleInput.id }), titleInput]),
      el('div', { class: 'rk-field' }, [helpLabel('clipSize', { forId: sizeSelect.id }), sizeSelect]),
    ]),
    el('div', { class: 'rk-btnrow' }, [btn, tip ? helpTip('clipTake') : null, cancelBtn]),
    stage,
    msg,
    note,
  ]);

  const advancedOn = () => node.closest('.rk-machine')?.dataset.advanced === 'true';

  function setMsg(t, error = false) {
    msg.textContent = t;
    msg.classList.toggle('is-error', error);
  }

  // Lengths past a minute are greyed out at slow tempos.
  function renderBars() {
    if (!lengths) return;
    const bpm = getBpm() || 120;
    for (const opt of barsSelect.options) {
      const n = Number(opt.value);
      const seconds = n * barSeconds(bpm);
      opt.textContent = `${n} bars, about ${Math.round(seconds)} s`;
      opt.disabled = seconds > MAX_CLIP_SECONDS && n !== CLIP_BARS[0];
    }
    if (barsSelect.selectedOptions[0]?.disabled) {
      const ok = [...barsSelect.options].filter((o) => !o.disabled).pop();
      if (ok) barsSelect.value = ok.value;
    }
  }

  function sync() {
    const other = !!current && current !== api;
    setUnavailable(btn, { hard: !support.ok || blocked || other, soft: busy });
    for (const c of [barsSelect, titleInput, sizeSelect]) c.disabled = busy || !support.ok;
    if (busy) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    cancelBtn.hidden = !busy;
  }

  let hiddenSeen = false;
  const onVisibility = () => {
    if (document.visibilityState !== 'hidden' || !busy) return;
    hiddenSeen = true;
    setMsg('This tab is hidden, so the video can freeze. Come back and keep it in front until the clip is done.');
  };

  async function start() {
    if (busy || current || isUnavailable(btn)) return;
    current = api;
    busy = true;
    hiddenSeen = false;
    abort = new AbortController();
    const { signal } = abort;
    let audio = null;
    sync();
    syncAll();
    onBusy(true);
    setMsg('Rendering the sound…');
    document.addEventListener('visibilitychange', onVisibility);
    try {
      audio = openClipAudio();
      const adv = advancedOn();
      const size = (adv && CLIP_SIZES.find((s) => s.id === sizeSelect.value)) || CLIP_SIZES[0];
      const src = await prepare({ bars: Number(barsSelect.value) });
      await loadFonts();
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx2d = canvas.getContext('2d', { alpha: false });
      if (!ctx2d) throw new Error('no-canvas');
      const custom = adv ? titleInput.value.trim().slice(0, TITLE_MAX) : '';
      const scene = clipScene({ ...src.scene, title: custom || src.scene.title, width: size.width, height: size.height, duration: src.duration, site: SITE });
      const layout = clipLayout(scene);
      const total = clipTime(src.duration);
      let shownSecond = -1;
      quiet();
      bar.value = 0;
      clock.textContent = `0:00 / ${total}`;
      stage.hidden = false;
      setMsg(`Recording your clip. It takes ${total}, as long as the clip itself. Keep this tab open and in front.`);
      const out = await recordClip({
        canvas,
        buffer: src.buffer,
        duration: src.duration,
        audioContext: audio,
        signal,
        draw: (t) => drawClip(ctx2d, scene, t, layout),
        onProgress(f) {
          const second = Math.floor(f * src.duration);
          if (second === shownSecond) return;
          shownSecond = second;
          bar.value = f;
          clock.textContent = `${clipTime(second)} / ${total}`;
        },
      });
      const filename = `rythmik-clip.${out.ext}`;
      downloadBlob(out.blob, filename, out.mime);
      count('clip');
      const extra = [];
      if (hiddenSeen) extra.push('This tab was hidden for a moment, so check the video and record it again if it stutters.');
      if (out.ext === 'webm') extra.push('This browser saves WebM video; if an app refuses it, make the clip in Chrome, Edge or Safari to get MP4.');
      setMsg([`Saved ${filename}.`, ...extra].join(' '));
    } catch (err) {
      if (err?.name === 'AbortError') {
        setMsg('Clip cancelled.');
      } else {
        console.error('Rythmik: clip export', err);
        setMsg('Could not make the clip.', true);
      }
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
      try {
        Promise.resolve(audio?.close?.()).catch(() => {});
      } catch {
        // already closed
      }
      const hadFocus = document.activeElement === cancelBtn;
      busy = false;
      abort = null;
      current = null;
      stage.hidden = true;
      // frees the frame memory
      canvas.width = 0;
      canvas.height = 0;
      sync();
      syncAll();
      onBusy(false);
      if (hadFocus && !btn.disabled) btn.focus();
    }
  }

  function cancel() {
    if (!busy || !abort) return false;
    abort.abort();
    setMsg('Cancelling…');
    return true;
  }

  btn.addEventListener('click', start);
  cancelBtn.addEventListener('click', cancel);

  const api = {
    el: node,
    sync,
    get busy() {
      return busy;
    },
    get supported() {
      return support.ok;
    },
    /** The host cannot make a clip right now (no take picked, a take is recording). */
    setBlocked(on) {
      blocked = !!on;
      sync();
    },
    /** Call when the tempo changes: lengths are shown in seconds. */
    refresh() {
      renderBars();
    },
    cancel,
  };
  panels.add(api);
  renderBars();
  sync();
  return api;
}
