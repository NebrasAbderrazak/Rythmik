// The step grid on the landing page. Lights only, no sound.
// Rows: kick, snare, hat, 808. "x" is a hit, "o" a soft hit, "." is empty.
export const GROOVES = [
  { name: 'Boom bap', bpm: 90, rows: ['x......x..x.....', '....x.......x...', 'x.o.x.o.x.o.x.oo', 'x.........x.....'] },
  { name: 'Trap', bpm: 140, rows: ['x.....x...x.....', '........x.......', 'x.x.x.ooo.x.xoxo', 'x.....x...x..x..'] },
  { name: 'Afro', bpm: 108, rows: ['x...x...x...x...', '...x..x....x..x.', 'o.x.o.x.o.x.o.x.', 'x..x..x...x.x...'] },
  { name: 'House', bpm: 124, rows: ['x...x...x...x...', '....x.......x...', '..x...x...x...xo', '..x..x....x..x..'] },
];

export const STEPS = 16;
const BARS_PER_GROOVE = 2;

export function stepMs(bpm) {
  return 15000 / bpm;
}

export function createDemo(root, { autoplay = true } = {}) {
  const rows = [...root.querySelectorAll('[data-row]')].map((row) => [...row.querySelectorAll('.ld-pad')]);
  const leds = [...root.querySelectorAll('.ld-step')];
  const nameEl = root.querySelector('[data-lcd="name"]');
  const bpmEl = root.querySelector('[data-lcd="bpm"]');
  const stepEl = root.querySelector('[data-lcd="step"]');
  const runBtn = root.querySelector('[data-run]');

  let groove = 0;
  let step = -1;
  let bars = 0;
  let timer = null;
  let running = false;

  function paint() {
    const { name, bpm, rows: pattern } = GROOVES[groove];
    rows.forEach((pads, r) => {
      pads.forEach((pad, i) => {
        const cell = pattern[r][i];
        pad.classList.toggle('is-lit', cell !== '.');
        pad.classList.toggle('is-soft', cell === 'o');
      });
    });
    if (nameEl) nameEl.textContent = name;
    if (bpmEl) bpmEl.textContent = String(bpm);
  }

  function clearHead() {
    if (step < 0) return;
    leds[step]?.classList.remove('is-on');
    rows.forEach((pads) => pads[step]?.classList.remove('is-current', 'is-hit'));
  }

  function showStep() {
    if (stepEl) stepEl.textContent = step < 0 ? '01' : String(step + 1).padStart(2, '0');
  }

  function advance() {
    clearHead();
    step = (step + 1) % STEPS;
    if (step === 0) {
      bars += 1;
      if (bars > BARS_PER_GROOVE) {
        bars = 1;
        groove = (groove + 1) % GROOVES.length;
        paint();
      }
    }
    leds[step]?.classList.add('is-on');
    rows.forEach((pads) => {
      const pad = pads[step];
      if (!pad) return;
      pad.classList.add('is-current');
      if (pad.classList.contains('is-lit')) pad.classList.add('is-hit');
    });
    showStep();
  }

  function loop() {
    advance();
    timer = setTimeout(loop, stepMs(GROOVES[groove].bpm));
  }

  function halt() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function start() {
    if (running) return;
    running = true;
    runBtn?.setAttribute('aria-pressed', 'true');
    loop();
  }

  function stop() {
    running = false;
    halt();
    clearHead();
    step = -1;
    bars = 0;
    showStep();
    runBtn?.setAttribute('aria-pressed', 'false');
  }

  runBtn?.addEventListener('click', () => (running ? stop() : start()));

  // no point ticking in a background tab
  const doc = root.ownerDocument;
  doc.addEventListener('visibilitychange', () => {
    if (!running) return;
    halt();
    if (!doc.hidden) loop();
  });

  paint();
  showStep();
  if (autoplay) start();

  return { start, stop, advance, isRunning: () => running, groove: () => GROOVES[groove] };
}
