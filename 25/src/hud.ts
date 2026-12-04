// On a phone the desk's controls are a few millimetres across, and a finger hides the one it is on. A tap beside a
// group of them brings that group up again large in the bottom left corner of the page; a finger that does hit one
// has what it came for, and nothing comes up. Not a
// drawing of it: the machine itself, that part of its front seen square on by a second camera and drawn into a
// corner of the same canvas. So what is pressed and turned there is the dial and the button on the machine, found by
// the same ray as anywhere else. A tap anywhere else puts it away.
import * as THREE from 'three/webgpu';

/** A part of the machine's front, in the world: x from, x to, y from, y to. */
export type Part = [x0: number, x1: number, y0: number, y1: number];

/** `parts` are what there is to bring up, each by its name; `face` is the z the front is at; `scale` makes it smaller
 *  than the page would let it be. */
export function makeHud(parts: Record<string, Part>, face: number, scale = 1) {
  // the line round it is the page's: the picture under it is the canvas's
  const frame = document.createElement('div');
  frame.className = 'hud';
  document.body.append(frame);
  // square on to the front, a metre off, and seeing only a hand's depth round the face: none of what is behind it
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.6, 1.04);
  camera.position.set(0, 0, face + 1);
  let open: string | null = null;
  const box = { x: 0, y: 0, w: 0, h: 0 }; // where it is on the page, from the top left

  function place() {
    if (!open) return;
    const [x0, x1, y0, y1] = parts[open];
    const wide = (x1 - x0) / (y1 - y0);
    let w = Math.min(window.innerWidth - 32, 440) * scale;
    let h = w / wide;
    const high = window.innerHeight * 0.36 * scale;
    if (h > high) { h = high; w = h * wide; }
    frame.style.width = `${Math.round(w)}px`;
    frame.style.height = `${Math.round(h)}px`;
    // the corner it is in, and the margins a phone wants, are the stylesheet's
    const at = frame.getBoundingClientRect();
    Object.assign(box, { x: Math.round(at.left), y: Math.round(at.top), w: Math.round(at.width), h: Math.round(at.height) });
    camera.left = x0;
    camera.right = x1;
    camera.bottom = y0;
    camera.top = y1;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  window.addEventListener('resize', place);

  const has = (clientX: number, clientY: number) => open !== null && clientX >= box.x && clientX < box.x + box.w && clientY >= box.y && clientY < box.y + box.h;

  return {
    camera,
    get open() { return open; },
    /** Where it is on the page: for tests. */
    get box() { return open ? { ...box } : null; },
    /** Bring a group up, in place of whichever is. */
    show(id: string) {
      if (!parts[id] || open === id) return;
      open = id;
      frame.dataset.group = id;
      frame.classList.add('show');
      place();
    },
    hide() {
      if (!open) return;
      open = null;
      frame.classList.remove('show');
    },
    /** Is that point of the page on it? */
    has,
    /** That point of the page as its camera has it, -1 … 1 each way: false when the point is not on it. */
    aim(clientX: number, clientY: number, to: THREE.Vector2) {
      if (!has(clientX, clientY)) return false;
      to.set(((clientX - box.x) / box.w) * 2 - 1, 1 - ((clientY - box.y) / box.h) * 2);
      return true;
    },
    /** After the picture: the group over its corner of it. Or `into` a picture of the scene that is graded afterwards, over the same corner of that. */
    draw(renderer: THREE.WebGPURenderer, scene: THREE.Scene, into?: THREE.RenderTarget) {
      if (!open) return;
      const cleared = renderer.autoClear;
      renderer.autoClear = false;
      if (into) {
        // such a picture is measured in its own dots, not the page's, and keeps its own corner to draw in
        const dots = into.width / window.innerWidth;
        const was = renderer.getRenderTarget();
        const kept = [into.viewport.clone(), into.scissor.clone(), into.scissorTest] as const;
        into.viewport.set(box.x * dots, box.y * dots, box.w * dots, box.h * dots);
        into.scissor.copy(into.viewport);
        into.scissorTest = true;
        // A scene with a colour behind it clears to that colour whatever `autoClear` says, and a clear minds no
        // corner: so it is the colour alone that is kept from clearing here, and the depths are cleared with the draw
        const colour = renderer.autoClearColor;
        renderer.autoClearColor = false;
        renderer.setRenderTarget(into);
        renderer.render(scene, camera);
        renderer.setRenderTarget(was);
        renderer.autoClearColor = colour;
        into.viewport.copy(kept[0]);
        into.scissor.copy(kept[1]);
        into.scissorTest = kept[2];
      } else {
        renderer.clearDepth(); // the picture's depths are another camera's
        renderer.setViewport(box.x, box.y, box.w, box.h);
        renderer.setScissor(box.x, box.y, box.w, box.h);
        renderer.setScissorTest(true);
        renderer.render(scene, camera);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      }
      renderer.autoClear = cleared;
    },
  };
}
