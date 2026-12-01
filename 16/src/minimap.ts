// Top-right circular woodland minimap (heading-up): shows live topographic hill contours, rainwater pools,
// spruce/pine/birch/oak trees, mossy boulders, sown & wild mushrooms, shy red squirrels (with a spore halo
// when dusted), a rotating N compass tick, and your FOV cone. Click to toggle 12 m / 24 m range.
import type { Fungi, FungusKind } from './fungi';
import type { Trees } from './trees';
import type { Oaks } from './oak';
import type { Boulders } from './boulders';
import type { Puddles } from './puddles';
import type { Squirrels } from './squirrels';
import { land } from './world';
import { COARSE } from './perf';

export interface MinimapSources {
  fungi: Fungi;
  trees: Trees;
  oaks: Oaks;
  boulders: Boulders;
  puddles: Puddles;
  squirrels: Squirrels;
  onTeleport?: (x: number, z: number) => void;
}

const FUNGUS_DOT: Record<FungusKind, string> = {
  funnel: '#e0b052',
  finger: '#e6d28c',
  chanterelle: '#f0be3c',
  puffball: '#ddd4be',
  agaric: '#e04832',
  porcini: '#b9814c',
  slippery: '#b67d3d',
  morel: '#9e8b6a',
  waxcap: '#a89f92',
};

const coarse = COARSE;

// Marching-squares edge pairs per 4-bit corner mask (bits: 1=TL, 2=TR, 4=BR, 8=BL; edges: 0=T, 1=R, 2=B, 3=L).
// Saddle cases (5 and 10) are resolved using the cell-center height in refreshTopo().
const MS_EDGES: readonly (readonly [number, number])[][] = [
  [],
  [[0, 3]],
  [[0, 1]],
  [[3, 1]],
  [[1, 2]],
  [], // saddle
  [[0, 2]],
  [[2, 3]],
  [[2, 3]],
  [[0, 2]],
  [], // saddle
  [[1, 2]],
  [[3, 1]],
  [[0, 1]],
  [[0, 3]],
  [],
];

export class Minimap {
  private wrap: HTMLButtonElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private topo: HTMLCanvasElement;
  private topoCtx: CanvasRenderingContext2D;
  private heights: Float32Array;
  private gridN: number;
  private coneGrad: CanvasGradient | null = null;
  private fadeMask: CanvasGradient | null = null;
  private topoAt = { x: Infinity, z: Infinity, range: 0 };
  private lastPose = { x: 0, z: 0, yaw: 0 };
  private hover: { x: number; y: number } | null = null;
  private pingAt = -1;
  private range = 13; // metres radius shown (scroll or click range label toggles 13 m <-> 25 m)
  private size = 320;
  private dpr = 1;
  private nextDraw = 0;

  constructor(private src: MinimapSources) {
    this.wrap = document.createElement('button');
    this.wrap.type = 'button';
    this.wrap.className = 'minimap';
    this.wrap.setAttribute('aria-label', 'Woodland radar; click anywhere to teleport');
    this.wrap.title = 'Click anywhere to teleport · scroll or click range to zoom';

    this.canvas = document.createElement('canvas');
    this.wrap.append(this.canvas);
    document.body.append(this.wrap);
    this.ctx = this.canvas.getContext('2d')!;

    this.gridN = coarse ? 40 : 64;
    this.heights = new Float32Array(this.gridN * this.gridN);
    this.topo = document.createElement('canvas');
    this.topoCtx = this.topo.getContext('2d')!;

    const toLocal = (e: PointerEvent | MouseEvent) => {
      const rect = this.wrap.getBoundingClientRect();
      return {
        mx: ((e.clientX - rect.left) / rect.width) * this.size,
        my: ((e.clientY - rect.top) / rect.height) * this.size,
      };
    };

    const toggleRange = () => {
      this.range = this.range < 18 ? 25 : 13;
      this.topoAt.range = 0; // force contour refresh
      this.nextDraw = 0;
    };

    this.wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      const { mx, my } = toLocal(e);
      const R = this.size * 0.5;
      const cs = Math.max(0.85, this.size / 248);
      // Clicking the range label near the bottom toggles 13m <-> 25m zoom
      if (Math.abs(mx - R) < 24 * cs && Math.abs(my - (this.size - 16 * cs)) < 13 * cs) {
        toggleRange();
        this.wrap.blur();
        return;
      }
      // Clicking anywhere else on the radar teleports to that world spot
      const innerR = R - 2;
      if (Math.hypot(mx - R, my - R) <= innerR && this.src.onTeleport) {
        const scale = innerR / this.range;
        const ux = (mx - R) / scale;
        const uy = (my - R) / scale;
        const cy = Math.cos(this.lastPose.yaw), sy = Math.sin(this.lastPose.yaw);
        const wx = this.lastPose.x + ux * cy + uy * sy;
        const wz = this.lastPose.z - ux * sy + uy * cy;
        this.src.onTeleport(wx, wz);
        this.pingAt = performance.now();
        this.topoAt.range = 0;
        this.nextDraw = 0;
      } else {
        toggleRange();
      }
      this.wrap.blur();
    });
    this.wrap.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.wrap.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const { mx, my } = toLocal(e);
      const R = this.size * 0.5;
      this.hover = Math.hypot(mx - R, my - R) <= R - 2 ? { x: mx, y: my } : null;
      this.nextDraw = 0;
    });
    this.wrap.addEventListener('pointerleave', () => {
      this.hover = null;
      this.nextDraw = 0;
    });
    this.wrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const want = e.deltaY > 0 ? 25 : 13;
      if (this.range !== want) {
        this.range = want;
        this.topoAt.range = 0;
        this.nextDraw = 0;
      }
    }, { passive: false });

    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.dpr = coarse ? Math.min(devicePixelRatio || 1, 1.5) : Math.min(devicePixelRatio || 1, 2);
    this.size = (innerWidth <= 640 || coarse) ? 148 : 320;
    this.canvas.width = Math.round(this.size * this.dpr);
    this.canvas.height = Math.round(this.size * this.dpr);
    // Size offscreen contour canvas to 1:1 native display pixels so rotated contours stay razor-sharp
    const topoPx = Math.round(this.size * 1.48 * this.dpr);
    if (this.topo.width !== topoPx) {
      this.topo.width = topoPx;
      this.topo.height = topoPx;
      this.topoAt.range = 0;
    }
    const R = this.size * 0.5;
    const coneR = (R - 2) * 0.56;
    this.coneGrad = this.ctx.createRadialGradient(R, R, 1, R, R, coneR);
    this.coneGrad.addColorStop(0, 'rgba(248, 248, 244, 0.28)');
    this.coneGrad.addColorStop(0.65, 'rgba(248, 248, 244, 0.09)');
    this.coneGrad.addColorStop(1, 'rgba(248, 248, 244, 0)');
    // Smooth radial edge fade so contours, rings, and markers dissolve seamlessly into the forest
    this.fadeMask = this.ctx.createRadialGradient(R, R, R * 0.54, R, R, R);
    this.fadeMask.addColorStop(0, 'rgba(0, 0, 0, 1)');
    this.fadeMask.addColorStop(0.52, 'rgba(0, 0, 0, 0.72)');
    this.fadeMask.addColorStop(0.82, 'rgba(0, 0, 0, 0.18)');
    this.fadeMask.addColorStop(1, 'rgba(0, 0, 0, 0)');
    this.nextDraw = 0;
  }

  /** Bake smooth anti-aliased vector topographic contour lines via marching squares. */
  private refreshTopo(px: number, pz: number) {
    const G = this.gridN;
    const heights = this.heights;
    const span = this.range * 1.48; // extra margin so rotating the square canvas still covers the circle

    let minH = Infinity, maxH = -Infinity;
    for (let j = 0; j < G; j++) {
      const wz = pz + (j / (G - 1) - 0.5) * span * 2;
      const row = j * G;
      for (let i = 0; i < G; i++) {
        const wx = px + (i / (G - 1) - 0.5) * span * 2;
        const h = land(wx, wz);
        heights[row + i] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    const W = this.topo.width;
    const tctx = this.topoCtx;
    tctx.clearRect(0, 0, W, W);

    const cellPx = W / (G - 1);
    const interval = this.range < 18 ? 0.42 : 0.72; // metres per contour ring
    const bMin = Math.ceil(minH / interval);
    const bMax = Math.floor(maxH / interval);

    // Pre-allocated edge point coordinates for current cell
    const ex = [0, 0, 0, 0];
    const ey = [0, 0, 0, 0];

    const traceContours = (majorOnly: boolean) => {
      tctx.beginPath();
      for (let b = bMin; b <= bMax; b++) {
        const isMajor = ((b % 4) + 4) % 4 === 0;
        if (isMajor !== majorOnly) continue;
        const level = b * interval;
        for (let j = 0; j < G - 1; j++) {
          const row0 = j * G;
          const row1 = row0 + G;
          const y0 = j * cellPx;
          const y1 = y0 + cellPx;
          for (let i = 0; i < G - 1; i++) {
            const v0 = heights[row0 + i];
            const v1 = heights[row0 + i + 1];
            const v2 = heights[row1 + i + 1];
            const v3 = heights[row1 + i];
            const mask =
              (v0 >= level ? 1 : 0) |
              (v1 >= level ? 2 : 0) |
              (v2 >= level ? 4 : 0) |
              (v3 >= level ? 8 : 0);
            if (mask === 0 || mask === 15) continue;

            const x0 = i * cellPx;
            const x1 = x0 + cellPx;
            if ((mask & 1) !== ((mask >> 1) & 1)) {
              ex[0] = x0 + ((level - v0) / (v1 - v0)) * cellPx;
              ey[0] = y0;
            }
            if (((mask >> 1) & 1) !== ((mask >> 2) & 1)) {
              ex[1] = x1;
              ey[1] = y0 + ((level - v1) / (v2 - v1)) * cellPx;
            }
            if (((mask >> 3) & 1) !== ((mask >> 2) & 1)) {
              ex[2] = x0 + ((level - v3) / (v2 - v3)) * cellPx;
              ey[2] = y1;
            }
            if ((mask & 1) !== ((mask >> 3) & 1)) {
              ex[3] = x0;
              ey[3] = y0 + ((level - v0) / (v3 - v0)) * cellPx;
            }

            if (mask === 5 || mask === 10) {
              const centerHigh = (v0 + v1 + v2 + v3) * 0.25 >= level;
              const diagA = (mask === 5) === centerHigh;
              if (diagA) {
                tctx.moveTo(ex[0], ey[0]); tctx.lineTo(ex[1], ey[1]);
                tctx.moveTo(ex[2], ey[2]); tctx.lineTo(ex[3], ey[3]);
              } else {
                tctx.moveTo(ex[0], ey[0]); tctx.lineTo(ex[3], ey[3]);
                tctx.moveTo(ex[1], ey[1]); tctx.lineTo(ex[2], ey[2]);
              }
            } else {
              const segs = MS_EDGES[mask];
              for (let s = 0; s < segs.length; s++) {
                const a = segs[s][0], c = segs[s][1];
                tctx.moveTo(ex[a], ey[a]);
                tctx.lineTo(ex[c], ey[c]);
              }
            }
          }
        }
      }
    };

    tctx.lineCap = 'round';
    tctx.lineJoin = 'round';

    // Minor contour lines (delicate ivory)
    traceContours(false);
    tctx.strokeStyle = 'rgba(14, 14, 10, 0.14)';
    tctx.lineWidth = 1.8 * this.dpr;
    tctx.stroke();
    tctx.strokeStyle = 'rgba(246, 242, 228, 0.26)';
    tctx.lineWidth = 0.85 * this.dpr;
    tctx.stroke();

    // Major index contours (every 4th ring, crisper & slightly brighter)
    traceContours(true);
    tctx.strokeStyle = 'rgba(14, 14, 10, 0.24)';
    tctx.lineWidth = 2.4 * this.dpr;
    tctx.stroke();
    tctx.strokeStyle = 'rgba(248, 244, 232, 0.46)';
    tctx.lineWidth = 1.25 * this.dpr;
    tctx.stroke();

    this.topoAt.x = px;
    this.topoAt.z = pz;
    this.topoAt.range = this.range;
  }

  update(px: number, pz: number, yaw: number, fovDeg: number, time: number) {
    this.lastPose.x = px;
    this.lastPose.z = pz;
    this.lastPose.yaw = yaw;
    if (document.body.classList.contains('clean') || document.body.classList.contains('loading')) return;
    // Throttle 2D canvas uploads on phones (~12 Hz) and desktop (~30 Hz) to avoid GPU compositor stalls
    const now = performance.now();
    if (now < this.nextDraw) return;
    this.nextDraw = now + (coarse ? 85 : 33);

    const topoMove = this.range * (coarse ? 0.14 : 0.06);
    if (this.topoAt.range !== this.range || Math.hypot(px - this.topoAt.x, pz - this.topoAt.z) > topoMove) {
      this.refreshTopo(px, pz);
    }

    const S = this.size;
    const R = S * 0.5;
    const innerR = R - 2;
    const scale = innerR / this.range; // px per metre
    const kScale = Math.min(1.12, S / 248); // keep hairlines & markers crisp and refined on the larger desktop radar
    // Heading-up transform: player forward is (-sin(yaw), -cos(yaw)); map screen UP is -Y
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const toMap = (wx: number, wz: number): [number, number] => {
      const dx = wx - px, dz = wz - pz;
      const mx = R + (dx * cy - dz * sy) * scale;
      const my = R + (dx * sy + dz * cy) * scale;
      return [mx, my];
    };

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, S, S);

    ctx.save();

    // 1. Transparent topographic contour lines (rotated heading-up, shifted by sub-refresh delta)
    ctx.save();
    const [tx, ty] = toMap(this.topoAt.x, this.topoAt.z);
    ctx.translate(tx, ty);
    ctx.rotate(yaw);
    const drawSpan = this.range * 1.48 * 2 * scale;
    ctx.drawImage(this.topo, -drawSpan * 0.5, -drawSpan * 0.5, drawSpan, drawSpan);
    ctx.restore();

    // 2. Subtle concentric radar rings + faint crosshair lines
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.16)';
    ctx.lineWidth = 0.85;
    for (const frac of [0.333, 0.667]) {
      ctx.beginPath();
      ctx.arc(R, R, innerR * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.1)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(R, R - innerR); ctx.lineTo(R, R - 10 * kScale);
    ctx.moveTo(R, R + 10 * kScale); ctx.lineTo(R, R + innerR);
    ctx.moveTo(R - innerR, R); ctx.lineTo(R - 10 * kScale, R);
    ctx.moveTo(R + 10 * kScale, R); ctx.lineTo(R + innerR, R);
    ctx.stroke();

    // 3. Rainwater puddles
    ctx.fillStyle = 'rgba(124, 184, 222, 0.36)';
    ctx.strokeStyle = 'rgba(182, 224, 248, 0.52)';
    ctx.lineWidth = 0.85;
    for (const p of this.src.puddles.list) {
      if (Math.hypot(p.x - px, p.z - pz) > this.range + 2) continue;
      const [mx, my] = toMap(p.x, p.z);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(yaw + p.rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2.5, p.rx * scale), Math.max(2, p.rz * scale), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 4. Mossy boulders
    ctx.fillStyle = 'rgba(204, 198, 184, 0.46)';
    ctx.strokeStyle = 'rgba(16, 14, 10, 0.35)';
    ctx.lineWidth = 0.75;
    for (const b of this.src.boulders.items()) {
      if (Math.hypot(b.x - px, b.z - pz) > this.range + 1) continue;
      const [mx, my] = toMap(b.x, b.z);
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(2.0, b.r * scale * 0.7), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 5. Trees (conifers in woodland green, birches in pale ivory, old oaks as wider golden rings)
    ctx.strokeStyle = 'rgba(12, 16, 10, 0.45)';
    ctx.lineWidth = 0.85;
    for (const t of this.src.trees.trunks) {
      if (Math.hypot(t.x - px, t.z - pz) > this.range + 1) continue;
      const [mx, my] = toMap(t.x, t.z);
      ctx.fillStyle = t.birch ? 'rgba(246, 242, 226, 0.88)' : 'rgba(116, 178, 92, 0.84)';
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(2.0 * kScale, t.r * scale * 1.35), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    for (const o of this.src.oaks.oaks) {
      if (Math.hypot(o.x - px, o.z - pz) > this.range + 4) continue;
      const [mx, my] = toMap(o.x, o.z);
      ctx.fillStyle = 'rgba(202, 176, 86, 0.2)';
      ctx.strokeStyle = 'rgba(232, 208, 118, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(5.5, 2.2 * o.s * scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 6. Mushrooms (sown & wild clusters)
    ctx.strokeStyle = 'rgba(14, 12, 8, 0.58)';
    ctx.lineWidth = 0.9;
    for (const c of this.src.fungi.list) {
      if (c.rot > 0.75) continue;
      if (Math.hypot(c.x - px, c.z - pz) > this.range) continue;
      const [mx, my] = toMap(c.x, c.z);
      ctx.fillStyle = FUNGUS_DOT[c.kind] ?? '#e0b052';
      ctx.beginPath();
      ctx.arc(mx, my, (c.key ? 2.2 : 3.0) * Math.max(0.82, kScale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 7. Shy red squirrels (warm russet blip + soft pulse ring; golden spore ring when dusted!)
    for (const sq of this.src.squirrels.list) {
      if (Math.hypot(sq.x - px, sq.z - pz) > this.range + 0.5) continue;
      const [mx, my] = toMap(sq.x, sq.z);
      const pulse = (4.5 + 3.4 * (0.5 + 0.5 * Math.sin(time * 4.5 + sq.seed))) * Math.max(0.8, kScale);
      ctx.strokeStyle = sq.spored > 0.05 ? 'rgba(246, 234, 132, 0.92)' : 'rgba(242, 134, 62, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(mx, my, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = sq.spored > 0.05 ? '#f5ea8c' : '#f28238';
      ctx.strokeStyle = 'rgba(14, 10, 6, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(mx, my, 3.1 * Math.max(0.82, kScale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 8. Player FOV vision cone (pointing UP in heading-up space, using cached radial gradient)
    const halfFov = (fovDeg * Math.PI) / 360;
    const coneR = innerR * 0.56;
    ctx.fillStyle = this.coneGrad ?? 'rgba(248, 248, 244, 0.16)';
    ctx.beginPath();
    ctx.moveTo(R, R);
    ctx.arc(R, R, coneR, -Math.PI * 0.5 - halfFov, -Math.PI * 0.5 + halfFov);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(248, 248, 244, 0.22)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(R, R);
    ctx.lineTo(R + Math.cos(-Math.PI * 0.5 - halfFov) * coneR, R + Math.sin(-Math.PI * 0.5 - halfFov) * coneR);
    ctx.moveTo(R, R);
    ctx.lineTo(R + Math.cos(-Math.PI * 0.5 + halfFov) * coneR, R + Math.sin(-Math.PI * 0.5 + halfFov) * coneR);
    ctx.stroke();

    const cs = Math.max(0.85, kScale);

    // Teleport hover reticle & post-teleport center ripple
    if (this.hover) {
      const { x: hx, y: hy } = this.hover;
      const onRange = Math.abs(hx - R) < 24 * cs && Math.abs(hy - (S - 16 * cs)) < 13 * cs;
      if (!onRange) {
        ctx.strokeStyle = 'rgba(248, 248, 245, 0.25)';
        ctx.lineWidth = 0.85;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(R, R);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(248, 248, 245, 0.78)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(hx, hy, 5.5 * cs, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (this.pingAt > 0) {
      const dtPing = (now - this.pingAt) / 480;
      if (dtPing >= 1) {
        this.pingAt = -1;
      } else {
        const ease = 1 - (1 - dtPing) * (1 - dtPing);
        ctx.strokeStyle = `rgba(248, 246, 236, ${(1 - dtPing) * 0.7})`;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(R, R, (4 + ease * 28) * cs, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Player chevron dot at center
    ctx.fillStyle = '#f8f8f5';
    ctx.strokeStyle = 'rgba(12, 10, 8, 0.6)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(R, R - 5.8 * cs);
    ctx.lineTo(R + 4.1 * cs, R + 3.9 * cs);
    ctx.lineTo(R, R + 1.9 * cs);
    ctx.lineTo(R - 4.1 * cs, R + 3.9 * cs);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // Soft radial feather mask around the perimeter so every radar layer melts smoothly into the scene
    if (this.fadeMask) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = this.fadeMask;
      ctx.fillRect(0, 0, S, S);
      ctx.globalCompositeOperation = 'source-over';
    }

    // 9. Rotating North ('N') compass indicator along the soft outer rim
    // World North is -Z: dx = 0, dz = -1 -> mx = +sy, my = -cy
    const nx = R + sy * (innerR - 14 * cs);
    const ny = R - cy * (innerR - 14 * cs);
    ctx.font = `700 ${Math.round(10 * cs)}px Inter, "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(12, 10, 8, 0.65)';
    ctx.lineWidth = 2.4;
    ctx.strokeText('N', nx, ny);
    ctx.fillStyle = 'rgba(248, 248, 245, 0.9)';
    ctx.fillText('N', nx, ny);

    // Subtle range label near bottom edge (13m / 25m)
    ctx.font = `600 ${Math.round(9 * cs)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.strokeStyle = 'rgba(12, 10, 8, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.strokeText(`${this.range}m`, R, S - 16 * cs);
    ctx.fillStyle = 'rgba(244, 244, 242, 0.65)';
    ctx.fillText(`${this.range}m`, R, S - 16 * cs);
  }
}
