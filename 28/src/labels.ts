// The field notes on the bees (as day 16's scanner on its forest): a flat canvas over the picture, a few bees in
// corner brackets with a card each, many more in small squares with only their number, thin lines between
// neighbours with the distance on them, and the bee under the pointer (or the one ridden) in red brackets with a
// longer card. All of it made up, and the same for a bee every time: its number (over 20 000, "WORKER 29.833"),
// its generation, how old it is of how long it will live, the pollen it carries and how much, its wing beat, how
// warm its thorax is; where it is and how fast it goes are its own. The numbers tick over a few times a second.
import * as THREE from 'three';
import type { Hive } from './hive';

// (bees with a card, at most; bees in a square; s between choosing them again; times a second the numbers tick; css px
// apart at least; px round a bee the pointer has it in, at least; cm a bee is taken to be across; px the brackets are
// across at most, however close the bee: the card by them stays in the picture)
const LABELS = { cards: 9, boxes: 48, every: 0.35, tick: 8, apart: 22, hover: 14, bee: 1.4, most: 90 };
/** the pollen a forager carries, by what it was out on (the meadow's flowers, in Latin) */
const POLLEN = ['AGROSTEMMA GITHAGO', 'ANETHUM GRAVEOLENS', 'BORAGO OFFICINALIS', 'CALENDULA OFFICINALIS', 'CENTAUREA CYANUS',
  'CORIANDRUM SATIVUM', 'FAGOPYRUM ESCULENTUM', 'FOENICULUM VULGARE', 'PAPAVER RHOEAS', 'PHACELIA TANACETIFOLIA', 'TRIFOLIUM REPENS', 'MALVA SYLVESTRIS'];
const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace';
const coarse = matchMedia('(pointer: coarse)').matches;

/** 0 to 1, the same for a bee and a key every time */
const hash = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const pad = (n: number, w: number) => String(n).padStart(w, '0');
/** a number with its thousands after a point, as "29.833" */
const grouped = (n: number) => `${Math.floor(n / 1000)}.${pad(n % 1000, 3)}`;
const signed = (v: number, d = 2) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(d)}`;

type Track = {
  i: number; sx: number; sy: number; box: number; alpha: number; seen: boolean; card: boolean;
  prev: THREE.Vector3; speed: number; lines: string[]; ticked: number; since: number; bitmap?: HTMLCanvasElement;
  side: number; wide: number; // (its card to the right of it, 1, or the left, -1; the card's width, px)
};

export type Labels = {
  enabled: boolean;
  /** the pointer over the picture, css px in the canvas (null: off it, or a finger) */
  hover(x: number | null, y?: number): void;
  /** the bee the pointer is on, -1 none (a test's) */
  hovering(): number;
  /** the bee walking on the lens: where it is in the picture, css px, and how large; null, none */
  lens(at: { x: number; y: number; size: number; seed: number } | null): void;
  debug(): unknown;
  /** each frame, after the camera is placed: `ridden`, the bee the camera is on (or -1) */
  update(dt: number, camera: THREE.PerspectiveCamera, ridden: number, now: number): void;
};

export function makeLabels(hive: Hive, ink: boolean, startOn: boolean): Labels {
  const canvas = document.createElement('canvas');
  canvas.className = 'beenotes';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  const ctx = canvas.getContext('2d')!;
  let W = 0, H = 0, dpr = 1;
  const resize = () => {
    dpr = coarse ? 1.5 : Math.min(devicePixelRatio || 1, 2);
    W = innerWidth;
    H = innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  };
  resize();
  addEventListener('resize', resize);
  // (the ink on the white room, a white halo round it; or the paper's white on a dark room, a dark one)
  const fg = ink ? '28, 26, 22' : '244, 244, 242', halo = ink ? 'rgba(255, 255, 255, 0.9)' : 'rgba(10, 8, 5, 0.85)';
  const red = '214, 52, 40';

  const tracks = new Map<number, Track>();
  const at = new THREE.Vector3(), ball = new THREE.Vector3(), seen = new THREE.Vector3(), toBee = new THREE.Vector3(), hit = new THREE.Vector3(), local = new THREE.Vector3();
  const ray = new THREE.Ray(), sphere = new THREE.Sphere();
  const inv = new THREE.Matrix4();
  let lastCands = 0, lastPlaced = 0;
  // the bee walking on the lens: a louse on it, as the notes have it; its card, in red
  let louse: { x: number; y: number; size: number; seed: number } | null = null, louseA = 0;
  const louseCard: Track = { i: -1, sx: 0, sy: 0, box: 0, alpha: 0, seen: true, card: true, prev: new THREE.Vector3(), speed: 0, lines: [], ticked: -1, since: 0, side: 1, wide: 0 };
  let master = 0, chosen = -1, pointer: { x: number; y: number } | null = null, hovered = -1, hoverMoved = false;

  /** where bee i is drawn, css px, its distance and how large (px across), or null: not drawn, behind the ball, off the picture */
  function place(i: number, camera: THREE.PerspectiveCamera, focal: number) {
    if (hive.lofi(i)) return null;
    hive.where(i, at).applyMatrix4(hive.group.matrixWorld);
    if (!Number.isFinite(at.x)) return null;
    const far = at.distanceTo(camera.position);
    if (far < 0.5) return null;
    // (not behind the ball, nor in it)
    ray.origin.copy(camera.position);
    ray.direction.subVectors(at, camera.position).divideScalar(far);
    if (ray.intersectSphere(sphere, hit) && hit.distanceTo(camera.position) < far - 0.05) return null;
    seen.copy(at).project(camera);
    if (seen.z < -1 || seen.z > 1) return null;
    return { sx: (seen.x * 0.5 + 0.5) * W, sy: (0.5 - seen.y * 0.5) * H, far, box: (LABELS.bee * focal) / far };
  }
  /** what a bee is, by what it does now (the rest is its own) */
  function role(i: number) {
    const o = hive.info(i);
    if (i === 0) return 'QUEEN';
    if (hash(i, 9) < 0.05) return 'DRONE';
    if (o.air > 0) return 'FORAGER';
    if (o.mode > 0) return 'CELL';
    return hash(i, 4) < 0.3 ? 'NURSE' : hash(i, 4) < 0.4 ? 'GUARD' : 'WORKER';
  }
  /** its card: the first line large, the rest small; `long` for the one under the pointer */
  function text(tr: Track, now: number, long: boolean) {
    const i = tr.i, r = role(i), num = grouped(20000 + Math.floor(hash(i, 1) * 79999));
    const gen = 700 + Math.floor(hash(i, 2) * 160);
    const life = r === 'QUEEN' ? 1460 : r === 'DRONE' ? 55 : Math.round(28 + hash(i, 3) * 20);
    const age = (hash(i, 5) * life + now / 90) % life;
    const wb = 226 + hash(i, 6) * 14 + Math.sin(now * 3.1 + i) * 1.6;
    const temp = 34.2 + hash(i, 7) * 2.4 + Math.sin(now * 0.7 + i) * 0.15;
    local.copy(at).applyMatrix4(inv);
    const lines = [`${r} ${num}`, `GEN ${gen} · D ${age.toFixed(1)}/${life}`, `X${signed(local.x)} Y${signed(local.y)} Z${signed(local.z)}`];
    const foraging = r === 'FORAGER' || hash(i, 8) < 0.25;
    if (foraging) lines.push(`POLLEN ${(3 + hash(i, 10) * 17 + (now % 60) * 0.02).toFixed(2)}MG ${POLLEN[Math.floor(hash(i, 11) * POLLEN.length)]}`);
    else lines.push(`WB ${wb.toFixed(1)}HZ · ${temp.toFixed(2)}°C`);
    if (long) {
      if (foraging) lines.push(`WB ${wb.toFixed(1)}HZ · ${temp.toFixed(2)}°C`);
      lines.push(`V ${tr.speed.toFixed(2)}CM/S · R ${local.length().toFixed(2)} · T+${(now - tr.since).toFixed(1)}`);
      lines.push(`CELL ${pad(Math.floor(hash(i, 12) * 9000) + 1000, 4)}-${pad(Math.floor(hash(i, 13) * 99), 2)} · TRIPS ${Math.floor(hash(i, 14) * age * 9)}`);
    }
    return lines;
  }
  const fresh = (i: number, card: boolean, side: number, now: number): Track =>
    ({ i, sx: NaN, sy: NaN, box: 0, alpha: 0, seen: true, card, prev: new THREE.Vector3(NaN, 0, 0), speed: 0, lines: [], ticked: -1, since: now, side, wide: 0 });
  /** the card drawn once to its own canvas (drawn on at a fraction of a pixel, it glides, the letters do not jump) */
  function bitmap(tr: Track, hot: boolean) {
    const c = tr.bitmap ?? (tr.bitmap = document.createElement('canvas'));
    const w = 300, h = 12 + tr.lines.length * 11;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) (c.width = Math.round(w * dpr)), (c.height = Math.round(h * dpr));
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.textBaseline = 'alphabetic';
    if (!coarse) (g.shadowColor = halo), (g.shadowBlur = 4);
    tr.wide = 0;
    tr.lines.forEach((line, k) => {
      g.font = k === 0 ? `600 10px ${MONO}` : `400 8px ${MONO}`;
      g.fillStyle = k === 0 ? (hot ? `rgba(${red}, 1)` : `rgba(${fg}, 0.95)`) : `rgba(${fg}, ${k === 1 ? 0.7 : 0.55})`;
      g.fillText(line, 2, 11 + k * 11 - (k > 0 ? 1 : 0));
      tr.wide = Math.min(w, Math.max(tr.wide, g.measureText(line).width + 4));
    });
    return { c, w, h };
  }

  return {
    enabled: startOn,
    hover(x, y) {
      pointer = x === null ? null : { x, y: y! };
      hoverMoved = true;
    },
    hovering: () => hovered,
    lens(on) {
      louse = on;
      if (on && !louseCard.since) louseCard.since = performance.now() / 1000;
      if (!on) louseCard.since = 0;
    },
    debug: () => ({ tracks: tracks.size, cands: lastCands, master, places: lastPlaced }),
    update(dt, camera, ridden, now) {
      master += ((this.enabled ? 1 : 0) - master) * (1 - Math.exp(-dt * 10));
      if (master < 0.005) {
        if (master > 0 || tracks.size) (master = 0), ctx.clearRect(0, 0, canvas.width, canvas.height), tracks.clear();
        return;
      }
      const focal = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
      ball.setFromMatrixPosition(hive.group.matrixWorld);
      sphere.set(ball, hive.radius * 0.97);
      inv.copy(hive.group.matrixWorld).invert();

      // the one under the pointer: looked for again only when the pointer moves (a bee nearer it than any, close
      // enough); held still, the card goes with the bee it found
      if (hoverMoved) {
        hoverMoved = false;
        const was = hovered, kept = was >= 0 && pointer ? place(was, camera, focal) : null;
        hovered = -1;
        // (the one it was on, kept while the pointer is still near it: a bee in the air goes on)
        if (pointer && kept && Math.hypot(kept.sx - pointer.x, kept.sy - pointer.y) < Math.max(40, kept.box * 0.6)) hovered = was;
        else if (pointer) {
          let best = Infinity;
          for (let i = 0; i < hive.count; i++) {
            const p = place(i, camera, focal);
            if (!p) continue;
            const d = Math.hypot(p.sx - pointer.x, p.sy - pointer.y);
            if (d < Math.max(LABELS.hover, p.box * 0.6) && d < best) (best = d), (hovered = i);
          }
        }
      }

      // who is in the notes: chosen again every so often, those in it already kept if they still can be
      if (now - chosen > LABELS.every) {
        chosen = now;
        const cands: { i: number; sx: number; sy: number; box: number; score: number }[] = [];
        const step = Math.max(1, Math.floor(hive.count / 1500)); // (a sample of a big crowd, a different one each time)
        const off = Math.floor(Math.random() * step);
        lastPlaced = 0;
        const look = (i: number) => {
          const p = place(i, camera, focal);
          if (!p) return;
          lastPlaced++;
          const { sx, sy } = p;
          if (sx < 16 || sx > W - 16 || sy < 16 || sy > H - 16) return;
          if (sx < 250 && sy < 96) return; // (the title)
          if (sx > W - 120 && sy < 76) return; // (the buttons)
          const centre = Math.hypot(sx / W - 0.5, sy / H - 0.5);
          const keep = tracks.has(i) ? 1.8 : 1;
          const air = hive.info(i).air > 0 ? 1.5 : 1;
          cands.push({ i, sx, sy, box: p.box, score: (keep * air * (0.7 + hash(i, 15) * 0.6)) / (0.3 + centre * 1.6) / (0.6 + p.far * 0.02) });
        };
        for (let i = off; i < hive.count; i += step) look(i);
        for (const i of tracks.keys()) if ((i - off) % step) look(i);
        lastCands = cands.length;
        cands.sort((a, b) => b.score - a.score);
        const cards = W < 640 ? 4 : LABELS.cards, boxes = W < 640 ? 20 : LABELS.boxes;
        const rects: number[][] = [], picked: { i: number; card: boolean; side: number; sx: number; sy: number }[] = [];
        // (none where the lens louse and its card are)
        if (louse) {
          const h = THREE.MathUtils.clamp(louse.size * 0.4, 30, 130), out = louse.x > W - 320 ? -1 : 1;
          rects.push([louse.x - h - (out < 0 ? 260 : 30), louse.y - h - 90, louse.x + h + (out > 0 ? 260 : 30), louse.y + h]);
        }
        for (const c of cands) {
          if (picked.length >= boxes) break;
          if (picked.some((p) => Math.hypot(p.sx - c.sx, p.sy - c.sy) < LABELS.apart)) continue;
          let card = false, side = 1;
          if (rects.length < cards) {
            // (its card up to the right of it, or, no room there, up to the left)
            const h = THREE.MathUtils.clamp(c.box, 18, LABELS.most) * 0.5, y0 = c.sy - h - 58, y1 = c.sy - h + 4;
            for (const way of [1, -1]) {
              const x0 = way > 0 ? c.sx + h + 6 : c.sx - h - 196, x1 = x0 + 190;
              if (x0 < 8 || x1 > W - 8 || y0 < 8 || rects.some((r) => !(x1 < r[0] || x0 > r[2] || y1 < r[1] || y0 > r[3]))) continue;
              (card = true), (side = way), rects.push([x0 - 30, y0, x1 + 30, y1 + 30]);
              break;
            }
          }
          picked.push({ i: c.i, card, side, sx: c.sx, sy: c.sy });
        }
        for (const t of tracks.values()) t.seen = false;
        for (const { i, card, side } of picked) {
          const t = tracks.get(i);
          if (t) (t.seen = true), (t.card = card), (t.side = side);
          else tracks.set(i, fresh(i, card, side, now));
        }
      }
      // the one under the pointer, and the one ridden: always, with the long card
      for (const i of [hovered, ridden]) {
        if (i < 0) continue;
        const t = tracks.get(i);
        if (t) (t.seen = true), (t.card = true);
        else tracks.set(i, fresh(i, true, 1, now));
      }

      // each in the notes where it is now (eased a little), its speed, its card ticking over
      const ease = 1 - Math.exp(-dt * 30), active: Track[] = [];
      for (const [i, t] of tracks) {
        const p = place(i, camera, focal);
        const want = t.seen && !!p;
        t.alpha += ((want ? 1 : 0) - t.alpha) * (1 - Math.exp(-dt * (want ? 9 : 14)));
        if (!p) {
          if (t.alpha < 0.02) tracks.delete(i);
          else if (Number.isFinite(t.sx)) active.push(t);
          continue;
        }
        if (!want && t.alpha < 0.02) { tracks.delete(i); continue; }
        if (Number.isFinite(t.sx)) (t.sx += (p.sx - t.sx) * ease), (t.sy += (p.sy - t.sy) * ease), (t.box += (p.box - t.box) * ease);
        else (t.sx = p.sx), (t.sy = p.sy), (t.box = p.box);
        if (Number.isFinite(t.prev.x) && dt > 0) t.speed += (at.distanceTo(t.prev) / dt - t.speed) * (1 - Math.exp(-dt * 3));
        t.prev.copy(at);
        const hot = i === hovered || i === ridden;
        if (t.card && Math.floor(now * LABELS.tick) !== t.ticked) {
          t.ticked = Math.floor(now * LABELS.tick);
          t.lines = text(t, now, hot);
          bitmap(t, hot);
        }
        active.push(t);
      }

      // ---- the drawing
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // the lines between neighbours, the distance on some of them (cm, as the bees are apart: made up a little)
      ctx.lineWidth = 0.6;
      ctx.font = `400 7px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (let a = 0; a < active.length; a++) {
        const A = active[a];
        let links = 0;
        for (let b = a + 1; b < active.length && links < 2; b++) {
          const B = active[b], d = Math.hypot(A.sx - B.sx, A.sy - B.sy);
          if (d < 36 || d > 230) continue;
          const al = Math.min(A.alpha, B.alpha) * master * (1 - d / 240) * 0.45;
          if (al < 0.02) continue;
          ctx.strokeStyle = `rgba(${fg}, ${al.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(A.sx, A.sy);
          ctx.lineTo(B.sx, B.sy);
          ctx.stroke();
          if ((A.i + B.i) % 3 === 0) {
            ctx.fillStyle = `rgba(${fg}, ${(al * 1.6).toFixed(3)})`;
            ctx.fillText((d / Math.max(4, (A.box + B.box) * 0.5) * LABELS.bee).toFixed(2), (A.sx + B.sx) / 2 + 3, (A.sy + B.sy) / 2 - 4);
          }
          links++;
        }
      }
      // the small squares, a dot in each, the bee's number beside it
      for (const t of active) {
        if (t.card) continue;
        const al = t.alpha * master, s = THREE.MathUtils.clamp(t.box * 0.8, 7, 34), h = s / 2;
        ctx.strokeStyle = `rgba(${fg}, ${(0.5 * al).toFixed(3)})`;
        ctx.lineWidth = 0.7;
        ctx.strokeRect(t.sx - h, t.sy - h, s, s);
        ctx.fillStyle = `rgba(${fg}, ${(0.8 * al).toFixed(3)})`;
        ctx.fillRect(t.sx - 0.75, t.sy - 0.75, 1.5, 1.5);
        ctx.fillStyle = `rgba(${fg}, ${(0.55 * al).toFixed(3)})`;
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(grouped(20000 + Math.floor(hash(t.i, 1) * 79999)), t.sx + h + 2, t.sy - h + 5);
      }
      // the cards: corner brackets, a red cross in the middle, a line up to the card
      for (const t of active) {
        if (!t.card || !t.bitmap) continue;
        const hot = t.i === hovered || t.i === ridden;
        const al = t.alpha * master, s = THREE.MathUtils.clamp(t.box, 18, LABELS.most), h = s / 2, arm = THREE.MathUtils.clamp(s * 0.22, 4, 10);
        const x0 = t.sx - h, y0 = t.sy - h, x1 = t.sx + h, y1 = t.sy + h;
        const col = hot ? red : fg;
        if (!coarse) (ctx.shadowColor = halo), (ctx.shadowBlur = 3);
        ctx.strokeStyle = `rgba(${col}, ${(0.9 * al).toFixed(3)})`;
        ctx.lineWidth = hot ? 1.4 : 1.1;
        ctx.beginPath();
        ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
        ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
        ctx.moveTo(x0, y1 - arm); ctx.lineTo(x0, y1); ctx.lineTo(x0 + arm, y1);
        ctx.moveTo(x1 - arm, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - arm);
        // (the line from its corner, up and out, along under the card)
        // (the one pointed at, or ridden: to the left once near the right edge)
        const side = hot ? (t.sx > W - 260 ? -1 : 1) : t.side, cx = side > 0 ? x1 : x0;
        const lh = 12 + t.lines.length * 11, kx = cx + 10 * side, ky = y0 - 12;
        ctx.moveTo(cx, y0);
        ctx.lineTo(kx, ky);
        ctx.lineTo(kx + Math.max(60, t.wide) * side, ky);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = `rgba(${red}, ${(0.85 * al).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(t.sx - 3, t.sy); ctx.lineTo(t.sx + 3, t.sy);
        ctx.moveTo(t.sx, t.sy - 3); ctx.lineTo(t.sx, t.sy + 3);
        ctx.stroke();
        ctx.globalAlpha = al;
        ctx.drawImage(t.bitmap, side > 0 ? kx : kx - t.wide, ky - lh - 1, 300, lh);
        ctx.globalAlpha = 1;
      }
      // the lens louse: wide red brackets round it, its card
      louseA += ((louse ? 1 : 0) - louseA) * (1 - Math.exp(-dt * 8));
      if (louse && louseA > 0.01) {
        const L = louse, al = louseA * master, s = THREE.MathUtils.clamp(L.size * 0.8, 60, 260), h = s / 2, arm = 16;
        const x0 = L.x - h, y0 = L.y - h, x1 = L.x + h, y1 = L.y + h;
        if (Math.floor(now * LABELS.tick) !== louseCard.ticked) {
          louseCard.ticked = Math.floor(now * LABELS.tick);
          const n = (k: number) => hash(Math.floor(L.seed * 1000), k);
          louseCard.lines = [
            `LENS LOUSE ${grouped(20000 + Math.floor(n(1) * 79999))}`,
            `PEDICULUS OBJECTIVI · ON GLASS`,
            `X${(L.x / W).toFixed(3)} Y${(L.y / H).toFixed(3)} · 0.${pad(Math.floor(n(2) * 99), 2)}MM OFF THE FRONT ELEMENT`,
            `TARSI 6/6 · GRIP ${(92 + n(3) * 7 + Math.sin(now * 5) * 0.4).toFixed(1)}% · SMUDGE ${(0.3 + (now - louseCard.since) * 0.041).toFixed(2)}%`,
            `OUT OF FOCUS · T+${(now - louseCard.since).toFixed(1)}`,
          ];
          bitmap(louseCard, true);
        }
        if (!coarse) (ctx.shadowColor = halo), (ctx.shadowBlur = 3);
        ctx.strokeStyle = `rgba(${red}, ${(0.9 * al).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
        ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
        ctx.moveTo(x0, y1 - arm); ctx.lineTo(x0, y1); ctx.lineTo(x0 + arm, y1);
        ctx.moveTo(x1 - arm, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - arm);
        const side = L.x > W - 320 ? -1 : 1, cx = side > 0 ? x1 : x0, kx = cx + 14 * side, lh = 12 + louseCard.lines.length * 11, ky = THREE.MathUtils.clamp(y0 - 14, 70 + lh, H - 8);
        ctx.moveTo(cx, y0);
        ctx.lineTo(kx, ky);
        ctx.lineTo(kx + Math.max(60, louseCard.wide) * side, ky);
        ctx.stroke();
        ctx.shadowBlur = 0;
        if (louseCard.bitmap) {
          ctx.globalAlpha = al;
          ctx.drawImage(louseCard.bitmap, side > 0 ? kx : kx - louseCard.wide, ky - lh - 1, 300, lh);
          ctx.globalAlpha = 1;
        }
      }
    },
  };
}
