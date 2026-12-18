// J: the canvas and the garden painted from where he stood, side by side on the one frame. The museum's
// photograph left of a line, the strokes right of it; the line goes where the pointer goes. For bringing the
// two as close as they will come: both are framed the same, the whole canvas in the window (main.ts,
// placeCamera), so a thing that is off is off by as much as it shows.

import photoUrl from './photo/japanese-footbridge-1899-nga.jpg';

export function createJuxtapose(aspect: number) {
  const el = document.createElement('div');
  el.className = 'juxtapose';
  el.innerHTML = `<img alt="The Japanese Footbridge, 1899: the museum's photograph" /><b></b><i></i><span class="l">1899 · the canvas</span><span class="r">painted here</span>`;
  const img = el.querySelector('img')!;
  img.src = photoUrl;
  const line = el.querySelector('i')!;
  const frame = el.querySelector('b')!; // (outside it, the garden goes on: veiled, it is not his)
  let at = 0.5; // the line, 0 … 1 across the canvas
  let on = false;

  /** the canvas's box in the window: as large as fits, in the middle */
  function box() {
    const W = innerWidth, H = innerHeight;
    const w = Math.min(W, H * aspect), h = w / aspect;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }
  function layout() {
    const b = box();
    Object.assign(img.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, clipPath: `inset(0 ${(1 - at) * 100}% 0 0)` });
    Object.assign(frame.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    Object.assign(line.style, { left: `${b.x + b.w * at}px`, top: `${b.y}px`, height: `${b.h}px` });
  }
  function move(e: PointerEvent) {
    if (!on) return;
    const b = box();
    at = Math.min(1, Math.max(0, (e.clientX - b.x) / b.w));
    layout();
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerdown', move);
  window.addEventListener('resize', () => on && layout());
  document.body.append(el);

  return {
    get on() { return on; },
    toggle(v = !on) {
      on = v;
      document.body.classList.toggle('juxtaposed', on);
      if (on) layout();
    },
  };
}
