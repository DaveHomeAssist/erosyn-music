// Erosyn stage screen loop (/stage/). E Motion System phases on one looping clock.
// Each element gets a single infinite Web Animation whose keyframe offsets come from PHASES,
// so every layer stays in sync and the whole loop can be paused or scrubbed as one.
// To add a phase (the planned glitch before Lock, or audio sync), add it to PHASES and give
// the layers keyframes for it below.
(() => {
  'use strict';

  const PHASES = [
    ['trace', 2600],   // the sigil outline draws itself
    ['reveal', 800],   // fill comes up, outline falls away
    ['impact', 500],   // punch, flash, shake, backdrop hits
    ['lock', 1500],    // wordmark and rule lock in around the sigil
    ['idle', 8600],    // idle pulse
    ['out', 1000],     // fade to black before the next loop
  ];
  const at = {};
  let clock = 0;
  for (const [name, length] of PHASES) {
    at[name] = { start: clock, end: clock + length };
    clock += length;
  }
  const LOOP = clock;
  const o = (ms) => Math.min(1, Math.max(0, ms / LOOP));

  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const stage = $('stage');
  const trace = $('sigil-trace');
  const length = Math.ceil(trace.getTotalLength());
  trace.style.strokeDasharray = `${length}`;

  const timing = { duration: LOOP, iterations: Infinity, easing: 'linear', fill: 'both' };
  const play = (element, frames) => element.animate(frames, timing);

  // currentColor is the sigil color, so the glow follows the theme toggle.
  const glow = (blur) => `drop-shadow(0 0 ${blur}px currentColor)`;
  const pulses = [];
  for (let t = at.idle.start; t < at.idle.end; t += 2150) {
    pulses.push({ offset: o(t), filter: glow(6) }, { offset: o(Math.min(t + 1075, at.idle.end)), filter: glow(34) });
  }

  const animations = [
    play(trace, [
      { offset: 0, strokeDashoffset: length, opacity: 1 },
      { offset: o(at.trace.end), strokeDashoffset: 0, opacity: 1, easing: 'ease-in' },
      { offset: o(at.reveal.end), strokeDashoffset: 0, opacity: 0 },
      { offset: 1, strokeDashoffset: 0, opacity: 0 },
    ]),
    play($('sigil-fill'), [
      { offset: 0, opacity: 0, filter: glow(0) },
      { offset: o(at.reveal.start), opacity: 0, filter: glow(0), easing: 'ease-out' },
      { offset: o(at.reveal.end), opacity: 1, filter: glow(12) },
      { offset: o(at.impact.start + 80), opacity: 1, filter: glow(60) },
      { offset: o(at.lock.end), opacity: 1, filter: glow(6) },
      ...pulses,
      { offset: o(at.out.start), opacity: 1, filter: glow(6) },
      { offset: o(at.out.end), opacity: 0, filter: glow(0) },
    ]),
    play($('mark'), [
      { offset: 0, transform: 'scale(1.18)', opacity: 1 },
      { offset: o(at.impact.start), transform: 'scale(1.12)', opacity: 1 },
      { offset: o(at.impact.start + 70), transform: 'translate(-9px, 4px) scale(1.03)' },
      { offset: o(at.impact.start + 150), transform: 'translate(7px, -3px) scale(1.01)' },
      { offset: o(at.impact.start + 240), transform: 'translate(-3px, 1px) scale(1)' },
      { offset: o(at.impact.end), transform: 'scale(1)' },
      { offset: o(at.out.start), transform: 'scale(1)', opacity: 1, easing: 'ease-in' },
      { offset: o(at.out.end), transform: 'scale(.98)', opacity: 0 },
      { offset: 1, transform: 'scale(1.18)', opacity: 0 },
    ]),
    play($('wordmark'), [
      { offset: 0, opacity: 0, clipPath: 'inset(0 100% 0 0)' },
      { offset: o(at.lock.start), opacity: 0, clipPath: 'inset(0 100% 0 0)', easing: 'cubic-bezier(.2, .7, .2, 1)' },
      { offset: o(at.lock.end), opacity: 1, clipPath: 'inset(0 0% 0 0)' },
      { offset: 1, opacity: 1, clipPath: 'inset(0 0% 0 0)' },
    ]),
    play($('rule'), [
      { offset: 0, transform: 'scaleX(0)' },
      { offset: o(at.lock.start + 200), transform: 'scaleX(0)', easing: 'cubic-bezier(.2, .7, .2, 1)' },
      { offset: o(at.lock.end), transform: 'scaleX(1)' },
      { offset: o(at.out.start), transform: 'scaleX(1)', easing: 'ease-in' },
      { offset: o(at.out.end), transform: 'scaleX(0)' },
      { offset: 1, transform: 'scaleX(0)' },
    ]),
    play($('flash'), [
      { offset: 0, opacity: 0 },
      { offset: o(at.impact.start), opacity: 0 },
      { offset: o(at.impact.start + 40), opacity: .55 },
      { offset: o(at.impact.start + 260), opacity: 0 },
      { offset: 1, opacity: 0 },
    ]),
    play($('backdrop'), [
      { offset: 0, opacity: 0, transform: 'scale(1.06)' },
      { offset: o(at.impact.start), opacity: 0, transform: 'scale(1.06)' },
      { offset: o(at.impact.start + 60), opacity: 1, transform: 'scale(1.04)' },
      { offset: o(at.out.start), opacity: 1, transform: 'scale(1)' },
      { offset: o(at.out.end), opacity: 0, transform: 'scale(1)' },
      { offset: 1, opacity: 0, transform: 'scale(1.06)' },
    ]),
  ];

  // Reduced motion: hold the locked frame.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const hold = () => {
    if (!still.matches) return;
    for (const animation of animations) {
      animation.currentTime = at.idle.start;
      animation.pause();
    }
  };
  hold();
  still.addEventListener('change', () => (still.matches ? hold() : animations.forEach((a) => a.play())));

  const fit = () => stage.style.setProperty('--fit', Math.min(innerWidth / 1920, innerHeight / 1080));
  fit();
  addEventListener('resize', fit);

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.requestFullscreen?.().catch(() => {});
  };
  const toggleTheme = () => root.setAttribute('data-theme', root.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  const togglePause = () => {
    const paused = animations[0].playState === 'paused';
    animations.forEach((a) => (paused ? a.play() : a.pause()));
  };
  stage.addEventListener('click', fullscreen);
  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'f') fullscreen();
    else if (key === 't') toggleTheme();
    else if (key === ' ') { event.preventDefault(); togglePause(); }
  });

  // Show the cursor and key hints briefly after the mouse moves.
  let idle;
  addEventListener('pointermove', () => {
    document.body.classList.add('pointer');
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.remove('pointer'), 2000);
  });

  // Hook for tests and VJ software: window.erosynStage.seek(ms).
  window.erosynStage = {
    LOOP, PHASES: at,
    seek(ms) { animations.forEach((a) => { a.currentTime = ms; a.pause(); }); },
    play() { animations.forEach((a) => a.play()); },
  };
})();
