// The map, top right (bottom on a phone): the plan of the walk from the gallery to the house, where you are
// on it and how far along, the year, the place and the canvas its strokes are in the colours of. M hides it.
//
// Drawn on the plan (garden.ts): metres along the axis of the Grande Allée from the north foot of the
// bridge, to the right, and to the east of it, down. Lines are in screen pixels, whatever the scale.

import { AXIS, PLAN, fromPlan, placeOf, planOf, type Place } from './garden';

type XZ = [number, number];
const NS = 'http://www.w3.org/2000/svg';
// The allée is long and the same all the way: on the map it is drawn at under half its length, so that the
// pond and the gallery, where most happens, are not lost at one end.
const [A0, A1] = AXIS.allee, SQUEEZE = 0.45;
const warp = (t: number) => (t < A0 ? t : t < A1 ? A0 + (t - A0) * SQUEEZE : A0 + (A1 - A0) * SQUEEZE + (t - A1));
const T0 = -11, T1 = warp(AXIS.house + 6) + 1, L0 = -9, L1 = 22.5; // the map's extent

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
}
/** a point of the garden on the map */
const M = (x: number, z: number): [number, number] => {
  const [t, l] = planOf(x, z);
  return [warp(t), l];
};
const pts = (ps: XZ[]) => ps.map(([x, z]) => M(x, z).map((v) => v.toFixed(2)).join(',')).join(' ');
const onPlan = (ps: [number, number][]) => ps.map(([t, l]) => `${t.toFixed(2)},${l.toFixed(2)}`).join(' ');

export type MapOptions = {
  /** the room's floor, in the garden: its corners */
  room: XZ[];
  /** the canvas on its wall: its two ends */
  canvas: [XZ, XZ];
  /** the way, start to end, in the garden */
  route: XZ[];
};

export function createMap(o: MapOptions) {
  const box = document.createElement('div');
  box.className = 'map';
  box.innerHTML = '<div class="when"><b class="yr"></b><span class="place"></span></div><div class="canvas"></div>';
  const yr = box.querySelector<HTMLElement>('.yr')!, place = box.querySelector<HTMLElement>('.place')!, canvas = box.querySelector<HTMLElement>('.canvas')!;
  const svg = el('svg', { viewBox: `${T0} ${L0} ${T1 - T0} ${L1 - L0}`, 'aria-hidden': 'true' }, box);
  const g = el('g', { class: 'plan' }, svg);
  // on the plan: metres along the axis (warped here) and aside
  const line = (a: [number, number], b: [number, number], cls = '') => el('line', { x1: warp(a[0]), y1: a[1], x2: warp(b[0]), y2: b[1], class: cls }, g);
  const band = (t0: number, t1: number, l0: number, l1: number, cls: string) => el('rect', { x: warp(t0), y: l0, width: warp(t1) - warp(t0), height: l1 - l0, class: cls }, g);

  // the pond and its banks: the water, the bridge across it, the willows over the way out
  const w = PLAN.water, wx = Math.min(-w.x0, PLAN.pond.r - 1);
  el('polygon', { points: pts([[-wx, w.z0], [wx, w.z0], [wx, w.z1], [-wx, w.z1]]), class: 'water' }, g);
  el('polyline', { points: pts([[-PLAN.bridge, 0], [PLAN.bridge, 0]]), class: 'bridge' }, g);
  for (const [t, l] of PLAN.willows) el('circle', { cx: warp(t), cy: l, r: 3.2, class: 'tree' }, g);
  // the gallery, standing where he stood, and the canvas on its wall
  el('polygon', { points: pts(o.room), class: 'room' }, g);
  el('polyline', { points: pts(o.canvas), class: 'frame' }, g);
  // the way out of the water garden: the fence, the railway, the road, the wall of the Clos Normand
  line([AXIS.fence, -6], [AXIS.fence, -1.1]); line([AXIS.fence, 1.1], [AXIS.fence, 6]);
  for (const t of AXIS.rails) line([t, -8], [t, 9], 'rail');
  band(AXIS.road[0], AXIS.road[1], -8, 9, 'road');
  line([AXIS.wall, -8], [AXIS.wall, -1.1]); line([AXIS.wall, 1.1], [AXIS.wall, 9]);
  // the Grande Allée, its arches, and the house across the end of it
  const [a0, a1] = AXIS.allee, hw = PLAN.arches.half;
  line([a0, -hw], [a1, -hw]); line([a0, hw], [a1, hw]);
  for (let t = PLAN.arches.first; t < a1; t += PLAN.arches.span) line([t, -hw - 0.8], [t, hw + 0.8], 'arch');
  band(AXIS.house, AXIS.house + 6, -8, 9, 'house'); // (it is 40 m long: the map shows the middle of it)

  // the way, and how far along it you are
  const route = o.route.map(([x, z]) => M(x, z));
  const legs: number[] = [0];
  for (let i = 1; i < route.length; i++) legs.push(legs[i - 1] + Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]));
  el('polyline', { points: onPlan(route), class: 'way' }, svg);
  const done = el('polyline', { points: '', class: 'done' }, svg);

  // where the canvases were painted, the one you are in filled
  const [vx, vz] = [0, 10];
  const stations: Record<string, [number, number]> = {
    bank: M(vx, vz),
    water: M(0, 3.5),
    willow: [warp(PLAN.willows[0][0]), PLAN.willows[0][1]],
    allee: [warp((a0 + a1) / 2), 0],
    house: [warp(AXIS.house), 0],
  };
  const marks: Record<string, SVGElement> = {};
  for (const [k, [t, l]] of Object.entries(stations)) marks[k] = el('rect', { x: t - 1.4, y: l - 1.4, width: 2.8, height: 2.8, class: 'station' }, svg);

  // you
  const you = el('g', { class: 'you' }, svg);
  el('line', { x1: 0, y1: 0, x2: 5, y2: 0, class: 'look' }, you);
  el('circle', { cx: 0, cy: 0, r: 1.4 }, you);

  let shown = '', lastAt = '', lastDone = -1;
  /** Once a frame. `inRoom`: in the gallery, before the frame. `year`: 1899 … 1922. */
  function update(x: number, z: number, yaw: number, inRoom: boolean, year: number) {
    const [t, l] = M(x, z);
    // looking: the way you face, turned onto the plan
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const [ft, fl] = planOf(fx + PLAN_ORIGIN[0], fz + PLAN_ORIGIN[1]);
    const [t0] = planOf(x, z);
    const a = (Math.atan2(fl, ft * (t0 > A0 && t0 < A1 ? SQUEEZE : 1)) * 180) / Math.PI;
    you.setAttribute('transform', `translate(${t.toFixed(2)} ${l.toFixed(2)}) rotate(${a.toFixed(1)})`);
    // how far along the way: the nearest point on it
    let best = Infinity, along = 0;
    for (let i = 1; i < route.length; i++) {
      const [px, py] = route[i - 1], [qx, qy] = route[i];
      const dx = qx - px, dy = qy - py, n = dx * dx + dy * dy;
      const k = Math.max(0, Math.min(1, ((t - px) * dx + (l - py) * dy) / n));
      const d = Math.hypot(px + dx * k - t, py + dy * k - l);
      if (d < best) { best = d; along = legs[i - 1] + k * Math.sqrt(n); }
    }
    const f = Math.round(along * 20) / 20;
    if (f !== lastDone) {
      lastDone = f;
      // the way up to the point on it nearest you
      const upTo: [number, number][] = [route[0]];
      for (let i = 1; i < route.length; i++) {
        if (legs[i] <= f) { upTo.push(route[i]); continue; }
        const k = (f - legs[i - 1]) / (legs[i] - legs[i - 1]);
        upTo.push([route[i - 1][0] + (route[i][0] - route[i - 1][0]) * k, route[i - 1][1] + (route[i][1] - route[i - 1][1]) * k]);
        break;
      }
      done.setAttribute('points', onPlan(upTo));
    }
    const p: Place = inRoom ? { name: 'The gallery', canvas: 'The Japanese Footbridge, 1899, on the wall', at: 'bank' } : placeOf(x, z);
    const text = `${inRoom ? 'Now' : year}|${p.name}|${p.canvas ?? ''}`;
    if (text !== shown) {
      shown = text;
      yr.textContent = inRoom ? 'Now' : String(year);
      place.textContent = p.name;
      canvas.textContent = p.canvas ?? 'No canvas from these years: he painted nothing here';
      canvas.classList.toggle('none', !p.canvas);
    }
    if (p.at !== lastAt) {
      marks[lastAt]?.classList.remove('here');
      marks[p.at]?.classList.add('here');
      lastAt = p.at;
    }
  }
  return { el: box, update };
}

// a direction is a difference of two points: planOf is affine, so take it from a point and its origin
const PLAN_ORIGIN = fromPlan(0, 0);
