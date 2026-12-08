// Records a canvas plus a rendered sound into a video file, in real time.
export const CLIP_FPS = 30;
const FADE_SECONDS = 0.25;
const START_LEAD = 0.12;
const END_PAD = 0.15;
// audio that never starts must not leave the recording hanging
const STALL_SECONDS = 6;

// MP4 first: every phone app takes it. WebM is the fallback.
const FORMATS = [
  { mime: 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

export const NO_CLIP_REASON =
  'This browser cannot record video, so clips are not available here. Try a recent Chrome, Edge, Firefox or Safari.';

/** The first video format this browser can record, or null. */
export function pickClipFormat(Recorder = globalThis.MediaRecorder) {
  if (typeof Recorder?.isTypeSupported !== 'function') return null;
  for (const f of FORMATS) {
    try {
      if (Recorder.isTypeSupported(f.mime)) return f;
    } catch {
      // try the next one
    }
  }
  return null;
}

/** @returns {{ ok: boolean, reason: string }} */
export function clipSupport(env = globalThis) {
  const Ctx = env.AudioContext || env.webkitAudioContext;
  const ok =
    typeof env.MediaRecorder === 'function' &&
    typeof env.MediaStream === 'function' &&
    typeof env.HTMLCanvasElement?.prototype?.captureStream === 'function' &&
    typeof Ctx === 'function' &&
    typeof Ctx.prototype?.createMediaStreamDestination === 'function' &&
    !!pickClipFormat(env.MediaRecorder);
  return { ok, reason: ok ? '' : NO_CLIP_REASON };
}

/** Call inside the click that starts a clip, so the browser lets the sound play. */
export function openClipAudio(env = globalThis) {
  const Ctx = env.AudioContext || env.webkitAudioContext;
  const ctx = new Ctx({ latencyHint: 'playback' });
  try {
    Promise.resolve(ctx.resume?.()).catch(() => {});
  } catch {
    // starts on its own in most browsers
  }
  return ctx;
}

/**
 * Calls fn about every `ms`. Timers in a worker keep their pace when the page's
 * own timers and animation frames are slowed down; plain setInterval is the fallback.
 * @returns {() => void} stop
 */
export function createTicker(fn, ms) {
  let worker = null;
  let url = '';
  let timer = 0;
  const useInterval = () => {
    if (!timer) timer = setInterval(fn, ms);
  };
  const dropWorker = () => {
    if (worker) worker.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = '';
  };
  try {
    if (typeof Worker === 'function' && typeof URL.createObjectURL === 'function') {
      const code = `setInterval(function () { postMessage(0); }, ${Number(ms) || 33});`;
      url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = () => fn();
      worker.onerror = (e) => {
        e.preventDefault?.();
        dropWorker();
        useInterval();
      };
    }
  } catch {
    dropWorker();
  }
  if (!worker) useInterval();
  return () => {
    dropWorker();
    if (timer) clearInterval(timer);
    timer = 0;
  };
}

function abortError() {
  const err = new Error('Clip cancelled');
  err.name = 'AbortError';
  return err;
}

/**
 * Plays `buffer` into a recorder while `draw(t)` paints the canvas.
 * Takes as long as the clip. Rejects with an AbortError when `signal` aborts.
 * Everything it opens (tracks, nodes, timers) is released before it settles;
 * the audio context belongs to the caller.
 * @returns {Promise<{ blob: Blob, mime: string, ext: string }>}
 */
export function recordClip({
  canvas, buffer, duration, draw, audioContext, signal = null, onProgress = () => {},
  format = pickClipFormat(), fps = CLIP_FPS, monitor = true, ticker = createTicker,
}) {
  return new Promise((resolve, reject) => {
    if (!format) {
      reject(new Error('no-format'));
      return;
    }
    const ctx = audioContext;
    const length = Math.max(0.1, Math.min(duration, buffer.duration));
    let settled = false;
    let stopTicker = null;
    let recorder = null;
    let video = null;
    let dest = null;
    let source = null;
    let gain = null;
    const chunks = [];

    function release() {
      stopTicker?.();
      stopTicker = null;
      signal?.removeEventListener('abort', onAbort);
      try {
        source?.stop();
      } catch {
        // never started
      }
      source?.disconnect();
      gain?.disconnect();
      for (const track of [...(video?.getTracks() || []), ...(dest?.stream.getTracks() || [])]) track.stop();
    }

    function fail(err) {
      if (settled) return;
      settled = true;
      try {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
      } catch {
        // already stopped
      }
      release();
      reject(err);
    }

    function onAbort() {
      fail(abortError());
    }

    try {
      if (signal?.aborted) throw abortError();
      dest = ctx.createMediaStreamDestination();
      gain = ctx.createGain();
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(dest);
      if (monitor) gain.connect(ctx.destination);
      video = canvas.captureStream(fps);
      const stream = new MediaStream([...video.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      recorder = new MediaRecorder(stream, {
        mimeType: format.mime,
        videoBitsPerSecond: canvas.width >= 1000 ? 8_000_000 : 5_000_000,
        audioBitsPerSecond: 192_000,
      });
      recorder.ondataavailable = (e) => {
        if (e.data?.size) chunks.push(e.data);
      };
      recorder.onerror = (e) => fail(e?.error || new Error('recorder-error'));
      recorder.onstop = () => {
        if (settled) return;
        settled = true;
        release();
        const mime = format.mime.split(';')[0];
        resolve({ blob: new Blob(chunks, { type: mime }), mime, ext: format.ext });
      };
      signal?.addEventListener('abort', onAbort);

      draw(0);
      recorder.start();
      const t0 = ctx.currentTime + START_LEAD;
      source.start(t0, 0, length);
      // a cut ring-out fades instead of clicking
      if (buffer.duration > length + 0.01) {
        gain.gain.setValueAtTime(1, t0 + length - FADE_SECONDS);
        gain.gain.linearRampToValueAtTime(0, t0 + length);
      }
      const wallStart = performance.now();
      stopTicker = ticker(() => {
        if (settled) return;
        const t = ctx.currentTime - t0;
        const wall = (performance.now() - wallStart) / 1000;
        if (wall > length + STALL_SECONDS && t < length) {
          fail(new Error('audio-stalled'));
          return;
        }
        try {
          draw(Math.max(0, Math.min(length, t)));
        } catch (err) {
          fail(err);
          return;
        }
        onProgress(Math.max(0, Math.min(1, t / length)));
        if (t >= length + END_PAD && recorder.state !== 'inactive') {
          stopTicker?.();
          stopTicker = null;
          recorder.stop();
        }
      }, 1000 / fps);
    } catch (err) {
      fail(err);
    }
  });
}
