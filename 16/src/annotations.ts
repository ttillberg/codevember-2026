// Field-scanner botanical annotations overlay: toggled via the top-right reticle button or `I` (or `?scan`).
// Draws razor-sharp corner-bracket reticles, tracking micro-boxes, crimson center crosshairs, delicate
// constellation telemetry lines, and live uppercase specimen labels + screen coordinates (X/Y) + Latin names
// locked onto real 3D mushrooms, wildflowers, squirrels, ferns, trees, boulders, puddles, lichen, and ants.
import * as THREE from 'three';
import type { Fungi } from './fungi';
import { SPECIES } from './fungarium';
import type { Floor } from './floor';
import type { Ferns } from './ferns';
import type { Trees } from './trees';
import type { Oaks } from './oak';
import type { Boulders } from './boulders';
import type { Puddles } from './puddles';
import type { Squirrels } from './squirrels';
import type { Ants } from './ants';
import { groundHeight } from './world';

export interface AnnotSources {
  fungi: Fungi;
  floor: Floor;
  ferns: Ferns;
  trees: Trees;
  oaks: Oaks;
  boulders: Boulders;
  puddles: Puddles;
  squirrels: Squirrels;
  ants: Ants;
}

interface Candidate {
  id: string;
  code: string;
  name: string;
  latin: string;
  cat: string;
  sx: number;
  sy: number;
  nx: number;
  ny: number;
  box: number;
  dist: number;
  score: number;
}

interface Track {
  sx: number;
  sy: number;
  nx: number;
  ny: number;
  box: number;
  alpha: number;
  name: string;
  code: string;
  latin: string;
  featured: boolean;
  seen: boolean;
}

const coarse = matchMedia('(pointer: coarse)').matches;
const SPECIES_BY_KIND = new Map(SPECIES.map((s) => [s.kind, s]));

/** Stable 3-digit specimen code derived from a string ID (e.g. "604", "523"). */
function codeOf(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return String(100 + ((h >>> 0) % 899));
}

const LABEL_W = 280;
const LABEL_H = 38;
const LABEL_PAD = 6;

export class Annotations {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private labelCanvas: HTMLCanvasElement;
  private labelCtx: CanvasRenderingContext2D;
  private tracks = new Map<string, Track>();
  private proj = new THREE.Vector3();
  private camDir = new THREE.Vector3();
  private toObj = new THREE.Vector3();
  private masterAlpha = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  enabled = false;

  constructor(private src: AnnotSources, startOn = false) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'scan-hud';
    this.canvas.setAttribute('aria-hidden', 'true');
    document.body.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.labelCanvas = document.createElement('canvas');
    this.labelCtx = this.labelCanvas.getContext('2d')!;
    this.enabled = startOn;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) {
      for (const t of this.tracks.values()) t.seen = false;
    }
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  private resize() {
    this.dpr = coarse ? 1 : Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.labelCanvas.width = Math.round(LABEL_W * this.dpr);
    this.labelCanvas.height = Math.round(LABEL_H * this.dpr);
  }

  update(dt: number, camera: THREE.PerspectiveCamera) {
    const targetA = this.enabled ? 1 : 0;
    this.masterAlpha += (targetA - this.masterAlpha) * (1 - Math.exp(-dt * 12));
    if (this.masterAlpha < 0.005) {
      if (this.masterAlpha > 0) {
        this.masterAlpha = 0;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.tracks.clear();
      }
      return;
    }

    const W = this.w, H = this.h;
    const focal = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5));
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    camera.getWorldDirection(this.camDir);

    const cands: Candidate[] = [];
    const push = (id: string, wx: number, wy: number, wz: number, worldR: number, name: string, latin: string, cat: string, prio: number, maxD: number) => {
      const dx = wx - cx, dy = wy - cy, dz = wz - cz;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.16 || dist > maxD) return;
      this.toObj.set(dx / dist, dy / dist, dz / dist);
      if (this.toObj.dot(this.camDir) < 0.25) return;
      this.proj.set(wx, wy, wz).project(camera);
      if (this.proj.z < -1 || this.proj.z > 1) return;
      const nx = (this.proj.x + 1) * 0.5;
      const ny = (1 - this.proj.y) * 0.5;
      if (nx < 0.04 || nx > 0.96 || ny < 0.08 || ny > 0.92) return;
      const sx = nx * W, sy = ny * H;
      // avoid colliding with the top-left title plate, top-right buttons, and bottom-right mushroom picker
      if (sx < 230 && sy < 100) return;
      if (sx > W - 155 && sy < 72) return;
      if (sx > W - 165 && sy > H - 175) return;
      const box = THREE.MathUtils.clamp((worldR * 2 * focal) / dist, 16, 118);
      const centerDist = Math.hypot(nx - 0.5, ny - 0.5);
      const score = prio / (0.45 + dist * 0.55) / (0.35 + centerDist * 1.45);
      cands.push({ id, code: codeOf(id), name, latin, cat, sx, sy, nx, ny, box, dist, score });
    };

    // 1. Mushrooms (all 9 species)
    for (let i = 0; i < this.src.fungi.list.length; i++) {
      const c = this.src.fungi.list[i];
      if (c.rot > 0.65) continue;
      const sp = SPECIES_BY_KIND.get(c.kind);
      if (!sp) continue;
      const id = c.key ? `f:${c.key}` : `f:${c.kind}:${c.x.toFixed(2)},${c.z.toFixed(2)}`;
      push(id, c.x, c.y + Math.max(0.03, c.height * 0.55), c.z, Math.max(0.045, c.radius * 0.85), sp.en, sp.latin, c.kind, 2.3, 6.8);
    }

    // 2. Red squirrels (live moving wildlife)
    for (let i = 0; i < this.src.squirrels.list.length; i++) {
      const sq = this.src.squirrels.list[i];
      push(`sq:${i}`, sq.x, sq.y + 0.12, sq.z, 0.14, 'Red squirrel', 'Sciurus vulgaris', 'squirrel', 3.4, 12);
    }

    // 3. Woodland wildflowers, wood sorrel, pixie cups, British soldier & reindeer lichen
    for (const s of this.src.floor.spots) {
      const isFlower = s.id.startsWith('flower:');
      push(s.id, s.x, s.y, s.z, s.r, s.name, s.latin, s.name, isFlower ? 2.15 : 1.55, isFlower ? 4.6 : 3.8);
    }

    // 4. Bracken ferns
    for (const f of this.src.ferns.crowns) {
      const g = groundHeight(f.x, f.z);
      push(`fern:${f.x.toFixed(1)},${f.z.toFixed(1)}`, f.x, g + 0.28, f.z, 0.24, 'Bracken fern', 'Pteridium aquilinum', 'fern', 1.35, 5.5);
    }

    // 5. Live wood ants (closest 3 crawling in front of you across near/mid LODs)
    let antAdded = 0;
    for (let lv = 0; lv < this.src.ants.levels.length && antAdded < 3; lv++) {
      const antMesh = this.src.ants.levels[lv];
      const antArr = antMesh.instanceMatrix.array as Float32Array;
      const antN = Math.min(antMesh.count, 120);
      for (let i = 0; i < antN && antAdded < 3; i++) {
        const ax = antArr[i * 16 + 12], ay = antArr[i * 16 + 13], az = antArr[i * 16 + 14];
        if (Math.hypot(ax - cx, az - cz) > 1.35) continue;
        push(`ant:${lv}:${i}`, ax, ay + 0.006, az, 0.022, 'Wood ant', 'Formica rufa', 'ant', 1.9, 1.4);
        antAdded++;
      }
    }

    // 6. Trees (birch, spruce, pine) — slide anchor height up the trunk & canopy when looking upward
    const lookUp = THREE.MathUtils.smoothstep(this.camDir.y, 0.06, 0.45);
    const camHoriz = Math.max(0.18, Math.hypot(this.camDir.x, this.camDir.z));
    const treeHorizMax = 11.5 + lookUp * 10;
    const treeDistMax = 12.5 + lookUp * 16;
    for (const t of this.src.trees.trunks) {
      const d = Math.hypot(t.x - cx, t.z - cz);
      if (d > treeHorizMax) continue;
      const g = groundHeight(t.x, t.z);
      const isPine = !t.birch && !t.spruce;
      const name = t.birch ? 'Silver birch' : isPine ? 'Scots pine' : 'Norway spruce';
      const latin = t.birch ? 'Betula pendula' : isPine ? 'Pinus sylvestris' : 'Picea abies';
      const rayY = cy + (this.camDir.y / camHoriz) * d;
      const minH = g + Math.min(1.8, Math.max(0.45, cy - g + 0.35));
      const maxH = g + Math.max(2.2, t.h * 0.88);
      const aimY = THREE.MathUtils.clamp(rayY, minH, maxH);
      const crownFrac = THREE.MathUtils.clamp((aimY - g) / Math.max(1, t.h), 0, 1);
      const worldR = t.r * (1.45 + crownFrac * 2.2);
      push(`tr:${t.x.toFixed(1)},${t.z.toFixed(1)}`, t.x, aimY, t.z, worldR, name, latin, name, 1.1 + lookUp * 1.4, treeDistMax);
    }

    // 7. Ancient oaks — track up into the spreading canopy when looking up
    for (const o of this.src.oaks.oaks) {
      const d = Math.hypot(o.x - cx, o.z - cz);
      const g = groundHeight(o.x, o.z);
      const rayY = cy + (this.camDir.y / camHoriz) * d;
      const aimY = THREE.MathUtils.clamp(rayY, g + 1.4 * o.s, g + 9.5 * o.s);
      push(`oak:${o.x.toFixed(1)},${o.z.toFixed(1)}`, o.x, aimY, o.z, (0.85 + lookUp * 0.75) * o.s, 'Pedunculate oak', 'Quercus robur', 'oak', 1.5 + lookUp * 1.2, 22 + lookUp * 14);
    }

    // 8. Mossy granite boulders
    for (const b of this.src.boulders.items()) {
      const g = groundHeight(b.x, b.z);
      push(`bld:${b.key}`, b.x, g + b.r * 0.42, b.z, b.r * 0.68, 'Moss boulder', 'Granite · Hylocomium', 'boulder', 1.15, 7.5);
    }

    // 9. Rainwater puddles
    for (const p of this.src.puddles.list) {
      push(`pud:${p.x.toFixed(1)},${p.z.toFixed(1)}`, p.x, p.y + 0.01, p.z, Math.min(p.rx, p.rz) * 0.65, 'Rainwater pool', 'Surface reflection', 'puddle', 1.3, 6.5);
    }

    // Rank candidates & select up to 6 diverse non-overlapping labeled specimens + up to 16 secondary micro-boxes
    cands.sort((a, b) => b.score - a.score);
    const maxLabels = W < 640 ? 4 : 6;
    const maxBoxes = W < 640 ? 12 : 20;
    const picked: { c: Candidate; featured: boolean }[] = [];
    const labelRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const catCount = new Map<string, number>();

    for (const c of cands) {
      if (picked.length >= maxBoxes) break;
      // prevent identical overlapping dots on the exact same pixel
      if (picked.some((p) => Math.hypot(p.c.sx - c.sx, p.c.sy - c.sy) < 28)) continue;

      let featured = false;
      const curCat = catCount.get(c.cat) ?? 0;
      if (labelRects.length < maxLabels && curCat < 2) {
        const half = c.box * 0.5;
        const lx0 = c.sx - half - 6;
        const ly0 = c.sy - half - 36;
        const lx1 = lx0 + 185;
        const ly1 = c.sy + half + 6;
        const overlaps = labelRects.some((r) => !(lx1 < r.x0 || lx0 > r.x1 || ly1 < r.y0 || ly0 > r.y1));
        if (!overlaps && ly0 > 14 && lx1 < W - 12 && lx0 > 10) {
          featured = true;
          labelRects.push({ x0: lx0, y0: ly0, x1: lx1, y1: ly1 });
          catCount.set(c.cat, curCat + 1);
        }
      }
      picked.push({ c, featured });
    }

    // Update temporally smoothed tracks
    for (const t of this.tracks.values()) t.seen = false;
    const ease = 1 - Math.exp(-dt * 16);
    for (const { c, featured } of picked) {
      let tr = this.tracks.get(c.id);
      if (!tr) {
        tr = { sx: c.sx, sy: c.sy, nx: c.nx, ny: c.ny, box: c.box, alpha: 0, name: c.name, code: c.code, latin: c.latin, featured, seen: true };
        this.tracks.set(c.id, tr);
      } else {
        tr.sx += (c.sx - tr.sx) * ease;
        tr.sy += (c.sy - tr.sy) * ease;
        tr.nx = c.nx;
        tr.ny = c.ny;
        tr.box += (c.box - tr.box) * ease;
        tr.featured = featured;
        tr.seen = true;
      }
    }

    const active: Track[] = [];
    for (const [id, tr] of this.tracks) {
      tr.alpha += ((tr.seen ? 1 : 0) - tr.alpha) * (1 - Math.exp(-dt * 11));
      if (tr.alpha < 0.02 && !tr.seen) { this.tracks.delete(id); continue; }
      active.push(tr);
    }

    // ---- Draw crisp retina field-scanner HUD
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();

    // 1. Delicate telemetry constellation lines linking each tracked specimen to its 1-2 nearest neighbors
    ctx.lineWidth = 0.75;
    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      let links = 0;
      for (let j = i + 1; j < active.length && links < 2; j++) {
        const b = active[j];
        const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
        if (d < 42 || d > 255) continue;
        const la = Math.min(a.alpha, b.alpha) * this.masterAlpha * (1 - d / 260) * 0.34;
        if (la < 0.02) continue;
        ctx.strokeStyle = `rgba(244, 244, 242, ${la.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        links++;
      }
    }

    // 2. Secondary micro-boxes (fine thin squares + pinpoint dots)
    for (const tr of active) {
      if (tr.featured) continue;
      const a = tr.alpha * this.masterAlpha;
      const s = Math.min(46, Math.max(14, tr.box * 0.75));
      const h = s * 0.5;
      ctx.strokeStyle = `rgba(244, 244, 242, ${(0.44 * a).toFixed(3)})`;
      ctx.lineWidth = 0.85;
      ctx.strokeRect(tr.sx - h, tr.sy - h, s, s);
      ctx.fillStyle = `rgba(244, 244, 242, ${(0.65 * a).toFixed(3)})`;
      ctx.fillRect(tr.sx - 1, tr.sy - 1, 2, 2);
    }

    // 3. Featured corner-bracket reticles, tiny crimson '+' ticks, and subpixel-antialiased tech/botanical labels
    const lctx = this.labelCtx;
    (lctx as CanvasRenderingContext2D & { textRendering?: string }).textRendering = 'geometricPrecision';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const tr of active) {
      if (!tr.featured) continue;
      const a = tr.alpha * this.masterAlpha;
      const s = Math.max(36, tr.box);
      const h = s * 0.5;
      const arm = Math.min(11, Math.max(6, s * 0.2));
      // Keep exact floating-point coordinates (no Math.round snapping) so brackets & text glide smoothly
      const x0 = tr.sx - h, y0 = tr.sy - h;
      const x1 = tr.sx + h, y1 = tr.sy + h;

      // Skip software shadowBlur on phones (notoriously slow on mobile 2D canvas); use fast 1px dark offset instead
      if (!coarse) {
        ctx.shadowColor = `rgba(10, 8, 5, ${(0.7 * a).toFixed(3)})`;
        ctx.shadowBlur = 4;
      }

      // 4 crisp corner brackets
      ctx.strokeStyle = `rgba(244, 244, 242, ${(0.92 * a).toFixed(3)})`;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
      ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
      ctx.moveTo(x0, y1 - arm); ctx.lineTo(x0, y1); ctx.lineTo(x0 + arm, y1);
      ctx.moveTo(x1 - arm, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - arm);
      ctx.stroke();

      // Tiny crimson center '+' crosshair
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(232, 68, 56, ${(0.88 * a).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(tr.sx - 3.5, tr.sy); ctx.lineTo(tr.sx + 3.5, tr.sy);
      ctx.moveTo(tr.sx, tr.sy - 3.5); ctx.lineTo(tr.sx, tr.sy + 3.5);
      ctx.stroke();

      // Render label at fixed integer origin into an offscreen buffer, then drawImage at fractional (x0, y0)
      // so GPU bilinear filtering animates the glyphs smoothly without OS pixel-grid baseline jumping.
      const line1 = `${tr.name.toUpperCase()}-${tr.code}`;
      const line2 = `X${tr.nx.toFixed(3)} Y${tr.ny.toFixed(3)}  ${tr.latin.toUpperCase()}`;
      lctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      lctx.clearRect(0, 0, LABEL_W, LABEL_H);
      lctx.textBaseline = 'alphabetic';
      if (!coarse) {
        lctx.shadowColor = 'rgba(10, 8, 5, 0.85)';
        lctx.shadowBlur = 5;
      } else {
        lctx.shadowBlur = 0;
      }
      lctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      if (coarse) { lctx.fillStyle = 'rgba(10, 8, 5, 0.75)'; lctx.fillText(line1, LABEL_PAD + 1, LABEL_PAD + 12); }
      lctx.fillStyle = 'rgba(244, 244, 242, 0.96)';
      lctx.fillText(line1, LABEL_PAD, LABEL_PAD + 11);

      lctx.font = '400 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      if (coarse) { lctx.fillStyle = 'rgba(10, 8, 5, 0.7)'; lctx.fillText(line2, LABEL_PAD + 1, LABEL_PAD + 23); }
      lctx.fillStyle = 'rgba(244, 244, 242, 0.68)';
      lctx.fillText(line2, LABEL_PAD, LABEL_PAD + 22);

      ctx.save();
      ctx.globalAlpha = a;
      ctx.drawImage(this.labelCanvas, x0 - LABEL_PAD, y0 - 8 - (LABEL_PAD + 22), LABEL_W, LABEL_H);
      ctx.restore();
    }

    ctx.restore();
  }
}
