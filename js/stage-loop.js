// Erosyn stage screen loop (/stage/). GSAP 3.15.1, self-hosted.
// The build (boot, trace, ignite, lock, idle) is the timeline from the brand pack's e-animation.html with its
// original timings and eases. Added for the stage: a glitch phase before Lock, a glitch cut from the E to the full
// wordmark, and a glitch out to an empty screen so the loop restarts on the frame it ends on.
(() => {
  'use strict';
  const { gsap, CustomEase } = window;
  if (!gsap || !CustomEase) return;
  gsap.registerPlugin(CustomEase);
  CustomEase.create('erosynSnap', 'M0,0 C0.08,0.72 0.2,1 1,1');
  CustomEase.create('erosynHard', 'M0,0 C0.7,0 0.2,1 1,1');

  // Seconds. Boot, trace and ignite keep the original marks; glitch pushes Lock back by its own length.
  const LENGTHS = [
    ['boot', .34],
    ['trace', 1.14],
    ['ignite', .64],
    ['glitch', 1.4],    // the E tears apart and fights to hold
    ['lock', .6],
    ['idle', 4.8],      // two breaths of the original idle pulse
    ['cut', .7],        // the E tears across into the full wordmark
    ['wordmark', 5.6],
    ['out', .7],        // the wordmark tears away
    ['empty', .48],
  ];
  const at = {};
  let clock = 0;
  for (const [name, length] of LENGTHS) {
    at[name] = { start: clock, end: clock + length };
    clock += length;
  }
  const LOOP = clock;

  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const stage = $('stage');
  const core = $('e-core');
  const wordSolid = $('wordmark');

  /* Sparks: positions from e-animation.html. */
  [
    [28, 72], [35, 66], [42, 60], [49, 58], [56, 51], [62, 47], [69, 42],
    [32, 34], [41, 38], [52, 39], [59, 36], [67, 32], [58, 18], [63, 26],
    [45, 77], [51, 82], [58, 72], [66, 69], [72, 63], [38, 51], [31, 48],
    [48, 45], [54, 63], [60, 58], [73, 54], [44, 29], [56, 31], [64, 75],
  ].forEach(([left, top]) => {
    const spark = document.createElement('span');
    spark.className = 'spark';
    spark.style.left = `${left}%`;
    spark.style.top = `${top}%`;
    $('particles').append(spark);
  });

  const eLength = Math.ceil($('e-shape').getTotalLength());
  gsap.utils.toArray('.e-stack .draw').forEach((path) => {
    const length = path.tagName === 'use' ? eLength : Math.ceil(path.getTotalLength());
    gsap.set(path, { strokeDasharray: length, strokeDashoffset: length });
  });

  /* ---- Glitch layers ---- */
  const BANDS = 14;
  const STEP = .05; // the glitch moves on 20 fps steps, not smoothly
  // Repeatable noise, so every pass and every seek draws the same frame.
  const noise = (a, b, c = 0) => {
    const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const edges = [0];
  for (let i = 0; i < BANDS; i += 1) edges.push(edges[i] + .5 + noise(i, 9));
  const cuts = edges.map((edge) => (edge / edges[BANDS]) * 100);

  function buildTear(host, viewBox, shapes) {
    const layer = (className) => {
      const box = document.createElement('div');
      box.className = `tear ${className}`;
      box.innerHTML = `<svg viewBox="${viewBox}">${shapes}</svg>`;
      host.append(box);
      return box;
    };
    const ghosts = [layer('ghost ghost-amber'), layer('ghost ghost-blood')];
    const bands = [];
    for (let i = 0; i < BANDS; i += 1) {
      const band = layer('band');
      band.style.clipPath = `inset(${cuts[i]}% -60% ${100 - cuts[i + 1]}% -60%)`;
      bands.push(band);
    }
    return { ghosts, bands };
  }
  const tearE = buildTear($('tear-e'), '-175 0 886 886', '<use class="sigil" href="#e-shape"/><use class="outline-hot draw" href="#e-shape"/>');
  const tearWord = buildTear($('tear-word'), '0 0 1405 888', '<use class="sigil" href="#e-shape"/><use class="outline-hot draw" href="#e-shape"/><use class="letters" href="#rosyn-shape"/>');

  const show = (element, on) => { element.style.visibility = on ? 'visible' : 'hidden'; };

  function drawTear(tear, step, power, present) {
    tear.bands.forEach((band, i) => {
      const on = power > 0 && present(i);
      show(band, on);
      if (!on) return;
      // Neighbors move together in clumps, so it reads as torn signal and not as confetti.
      const clump = Math.floor(i / (1 + Math.floor(noise(step, 3) * 3)));
      const hit = noise(step, clump, 1) < .62;
      const shift = hit ? (noise(step, clump, 2) - .5) * 300 * power : 0;
      const skew = noise(step, clump, 4) > .82 ? (noise(step, clump, 5) - .5) * 26 * power : 0;
      band.style.transform = `translate3d(${shift.toFixed(1)}px, 0, 0) skewX(${skew.toFixed(1)}deg)`;
    });
    tear.ghosts.forEach((ghost, i) => {
      const from = noise(step, i, 6) * 80;
      const on = power > .15 && present(Math.floor(from / 100 * BANDS));
      show(ghost, on);
      if (!on) return;
      const shift = (i ? 1 : -1) * (14 + noise(step, i, 7) * 46) * power;
      ghost.style.clipPath = `inset(${from.toFixed(1)}% -60% ${(80 - from) * .6}% -60%)`;
      ghost.style.transform = `translate3d(${shift.toFixed(1)}px, 0, 0)`;
    });
  }

  const inside = (phase, t) => t >= phase.start && t < phase.end;
  const progress = (phase, t) => (t - phase.start) / (phase.end - phase.start);
  const twitch = { start: at.wordmark.start + 2.8, end: at.wordmark.start + 3.1 }; // one short hit while the wordmark holds

  // Pure function of the clock: the glitch layers, and which solid mark is showing.
  function drawGlitch(t) {
    const step = Math.floor(t / STEP + 1e-6);
    let e = 0;
    let word = 0;
    let eOn = () => true;
    let wordOn = () => true;
    if (inside(at.glitch, t)) {
      const p = progress(at.glitch, t);
      // Two bursts with a near hold between them, then a last hit straight into Lock.
      const burst = p < .42 ? 1 : p < .6 ? .12 : p < .9 ? .8 : .3;
      e = burst * (.55 + noise(step, 8) * .45);
      eOn = (i) => noise(step, i, 11) > .1 * burst;
    } else if (inside(at.cut, t)) {
      const p = progress(at.cut, t);
      e = word = Math.max(.12, Math.sin(Math.PI * Math.min(1, p * 1.1 + .05)));
      const crossed = (i) => p > .2 + noise(i, 21) * .5;
      eOn = (i) => !crossed(i);
      wordOn = crossed;
    } else if (inside(twitch, t)) {
      word = .35;
    } else if (inside(at.out, t)) {
      const p = progress(at.out, t);
      word = .25 + p * .9;
      wordOn = (i) => p < .25 + noise(i, 31) * .7;
    }
    drawTear(tearE, step, e, eOn);
    drawTear(tearWord, step, word, wordOn);
    core.style.visibility = e || t >= at.cut.start ? 'hidden' : 'visible';
    show(wordSolid, !word && inside(at.wordmark, t));
  }

  /* ---- Timeline ---- */
  const L = at.lock.start;
  const tl = gsap.timeline({ paused: true, repeat: -1, defaults: { ease: 'erosynSnap' }, onUpdate: () => drawGlitch(tl.time()) });
  tl.set('.e-stack', { scale: .84, rotate: -2.6, transformOrigin: '50% 52%' }, 0)
    .set(['.e-depth', '.e-fill', '.routes'], { autoAlpha: 0 }, 0)
    .set('.spark', { autoAlpha: 0, scale: .2 }, 0)
    .set('.scanline', { xPercent: -150, autoAlpha: 0 }, 0)
    // Boot
    .to('.preline', { scaleX: 1, duration: .16, stagger: .045, ease: 'steps(3)' }, 0)
    .to('.cut-bar', { scaleX: 1, duration: .12, stagger: .06, ease: 'none' }, .08)
    .to('.cut-bar', { xPercent: 102, autoAlpha: 0, duration: .32, stagger: .05, ease: 'power2.in' }, .22)
    .to('.e-stack', { scale: .91, rotate: .9, duration: .36, ease: 'erosynHard' }, .14)
    .to('.routes', { autoAlpha: 1, duration: .01 }, .32)
    // Trace
    .to('.route', { strokeDashoffset: 0, duration: 1.1, stagger: .075, ease: 'power2.inOut' }, .36)
    .to('.e-core .outline-main', { strokeDashoffset: 0, duration: 1.05, ease: 'power2.inOut' }, .66)
    .to('.e-core .outline-hot', { strokeDashoffset: 0, duration: .78, ease: 'power2.inOut' }, .98)
    .to('.spark', { autoAlpha: 1, scale: 1, duration: .08, stagger: { amount: .86, from: 'random' }, ease: 'steps(2)' }, .62)
    .to('.spark', {
      x: (i) => (i % 2 === 0 ? 12 : -10), y: (i) => (i % 3 === 0 ? -18 : 16),
      autoAlpha: 0, scale: 0, duration: .48, stagger: { amount: .78, from: 'random' }, ease: 'power3.out',
    }, .82)
    // Ignite
    .to('.e-depth', { autoAlpha: .36, duration: .08, ease: 'steps(2)' }, 1.5)
    .to('.e-fill', { autoAlpha: 1, clipPath: 'inset(0% 0% 0% 0%)', duration: .54, ease: 'erosynHard' }, 1.53)
    .to('.scanline', { autoAlpha: .82, xPercent: 620, duration: .72, ease: 'power1.inOut' }, 1.53)
    .to('.e-core', { keyframes: [{ x: -12, duration: .04 }, { x: 15, y: 2, duration: .04 }, { x: -6, y: -2, duration: .04 }, { x: 0, y: 0, duration: .06 }], ease: 'none' }, 1.92)
    // Glitch: bands and ghosts come from drawGlitch(); the scan beam sweeps back through the torn E.
    .to('.scanline', { xPercent: -150, duration: .6, ease: 'steps(9)' }, at.glitch.start + .15)
    .to('.scanline', { xPercent: 620, duration: .5, ease: 'steps(7)' }, at.glitch.start + .85)
    // Lock
    .to('.e-stack', { scale: 1, rotate: 0, duration: .36, ease: 'erosynSnap' }, L)
    .to('.e-core .outline-main', { opacity: .44, duration: .24, ease: 'power2.out' }, L + .03)
    .to('.e-core .outline-hot', { opacity: .85, duration: .16, yoyo: true, repeat: 1, ease: 'power2.out' }, L + .05)
    .to('.preline', { scaleX: .2, autoAlpha: .34, duration: .28, stagger: .035, ease: 'power2.out' }, L + .11)
    .to('.routes', { autoAlpha: .48, duration: .38, ease: 'power2.out' }, L + .15)
    .to('.scanline', { autoAlpha: 0, duration: .3, ease: 'power2.out' }, L + .1)
    // Idle pulse
    .to('.e-core', { scale: 1.012, duration: 1.2, repeat: 3, yoyo: true, ease: 'sine.inOut' }, at.idle.start)
    // The original parks the beam at the edge of its panel. A full screen has no panel edge, so it sweeps the E on each breath.
    .fromTo('.scanline', { xPercent: -150 }, { xPercent: 620, duration: 2.4, repeat: 1, ease: 'sine.inOut', immediateRender: false }, at.idle.start)
    .to('.scanline', { autoAlpha: .3, duration: 1.2, repeat: 3, yoyo: true, ease: 'sine.inOut' }, at.idle.start)
    .to('.e-core .outline-hot', { opacity: .35, duration: 1.2, repeat: 3, yoyo: true, ease: 'sine.inOut' }, at.idle.start)
    // Cut to the wordmark
    .to('.routes', { autoAlpha: 0, duration: .3, ease: 'steps(4)' }, at.cut.start)
    .to('.preline', { scaleX: 1, duration: .28, stagger: .035, ease: 'steps(5)' }, at.cut.start + .2)
    .to('.word-solid', { scale: 1.012, transformOrigin: '50% 52%', duration: 1.4, repeat: 3, yoyo: true, ease: 'sine.inOut' }, at.wordmark.start)
    // Out
    .to('.preline', { autoAlpha: 0, duration: .3, stagger: .06, ease: 'steps(4)' }, at.out.start + .2)
    .to({}, { duration: .01 }, LOOP - .01);

  // Reduced motion: hold the wordmark. Space still plays the loop, for a stage computer with animations turned off.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const start = () => {
    if (still.matches) tl.pause(at.wordmark.start + 1, false);
    else tl.play();
  };
  start();
  drawGlitch(tl.time());
  still.addEventListener('change', start);

  const fit = () => stage.style.setProperty('--fit', Math.min(innerWidth / 1920, innerHeight / 1080));
  fit();
  addEventListener('resize', fit);

  // Keep the screen awake while the loop is showing. Browsers drop the lock when the tab is hidden, so ask again.
  const stayAwake = () => {
    if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {});
  };
  stayAwake();
  document.addEventListener('visibilitychange', stayAwake);

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.requestFullscreen?.().catch(() => {});
    stayAwake();
  };
  addEventListener('click', fullscreen);
  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'f') fullscreen();
    else if (key === 't') root.setAttribute('data-theme', root.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
    else if (key === ' ') { event.preventDefault(); tl.paused(!tl.paused()); }
  });

  // Show the cursor and key hints briefly after a person moves the mouse. Browsers also send pointermove when the
  // animation moves under a still cursor, so only a changed screen position counts. The first event sets the baseline.
  let idle;
  let last;
  addEventListener('pointermove', ({ screenX, screenY }) => {
    const moved = last && Math.hypot(screenX - last.screenX, screenY - last.screenY) > 2;
    if (last && !moved) return;
    last = { screenX, screenY };
    if (!moved) return;
    document.body.classList.add('pointer');
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.remove('pointer'), 2000);
  });

  // Hook for tests, video export and VJ software. Times in milliseconds: window.erosynStage.seek(ms).
  const ms = (seconds) => Math.round(seconds * 1000);
  window.erosynStage = {
    LOOP: ms(LOOP),
    PHASES: Object.fromEntries(Object.entries(at).map(([name, p]) => [name, { start: ms(p.start), end: ms(p.end) }])),
    timeline: tl,
    seek(time) { tl.pause(time / 1000, false); },
    play() { tl.play(); },
  };
})();
