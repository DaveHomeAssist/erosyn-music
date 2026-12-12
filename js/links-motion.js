// GSAP 3.15.1, self-hosted. The painted page is the finished layout: these
// tweens only replay an entrance. prefers-reduced-motion snaps to that
// finished state. DrawSVG traces the E; everything else is transform or opacity.
// Press and hover stay in CSS, on the controls, not on the elements GSAP moves.
(() => {
  if (!window.gsap || !window.DrawSVGPlugin) return;
  const gsap = window.gsap;
  gsap.registerPlugin(window.DrawSVGPlugin);

  const mm = gsap.matchMedia();

  mm.add('(prefers-reduced-motion: reduce)', () => {
    gsap.set('#sigil-trace', { opacity: 0, drawSVG: '0% 100%' });
    gsap.set('#sigil-glow', { opacity: 0.35 });
    gsap.set('.enter', { y: 0, clearProps: 'transform' });
    gsap.set('.release__pulse', { opacity: 0 });
    gsap.set('.cover img', { clearProps: 'transform' });
  });

  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const tl = gsap.timeline({ defaults: { ease: 'power2.out' } });
    tl.fromTo('#sigil-trace', { opacity: 1, drawSVG: '0% 0%' }, { drawSVG: '0% 100%', duration: 0.55, ease: 'power1.inOut' }, 0)
      .to('#sigil-trace', { opacity: 0, duration: 0.22 }, 0.5)
      .fromTo('#sigil-glow', { opacity: 0.2 }, { opacity: 0.85, duration: 0.35 }, 0.12)
      .to('#sigil-glow', { opacity: 0.35, duration: 0.3 }, 0.5)
      .fromTo('.enter', { y: 14 }, { y: 0, duration: 0.36, stagger: { amount: 0.28 }, clearProps: 'transform' }, 0.06)
      .fromTo('.release__pulse', { opacity: 0.1 }, {
        opacity: 0.4,
        duration: 1.5,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        immediateRender: false,
      }, 0.72);

    window.erosynLinks = {
      timeline: tl,
      seek(time) {
        tl.pause();
        tl.time(time);
      },
    };
    return () => { window.erosynLinks = undefined; };
  });

  mm.add('(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)', () => {
    const cover = document.querySelector('.cover img');
    if (!cover) return;
    const rotY = gsap.quickTo(cover, 'rotationY', { duration: 0.35, ease: 'power3.out' });
    const rotX = gsap.quickTo(cover, 'rotationX', { duration: 0.35, ease: 'power3.out' });
    const shiftX = gsap.quickTo(cover, 'x', { duration: 0.35, ease: 'power3.out' });
    const shiftY = gsap.quickTo(cover, 'y', { duration: 0.35, ease: 'power3.out' });
    const move = (event) => {
      const box = cover.getBoundingClientRect();
      const px = (event.clientX - box.left) / box.width - 0.5;
      const py = (event.clientY - box.top) / box.height - 0.5;
      rotY(px * 10);
      rotX(py * -8);
      shiftX(px * 5);
      shiftY(py * 4);
    };
    const reset = () => { rotY(0); rotX(0); shiftX(0); shiftY(0); };
    cover.addEventListener('pointermove', move);
    cover.addEventListener('pointerleave', reset);
    return () => {
      cover.removeEventListener('pointermove', move);
      cover.removeEventListener('pointerleave', reset);
      gsap.set(cover, { clearProps: 'transform' });
    };
  });
})();
