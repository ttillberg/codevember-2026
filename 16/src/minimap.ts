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

export interface MinimapSources {
  fungi: Fungi;
  trees: Trees;
  oaks: Oaks;
  boulders: Boulders;
  puddles: Puddles;
  squirrels: Squirrels;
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

const coarse = matchMedia('(pointer: coarse)').matches;

export class Minimap {
  private wrap: HTMLButtonElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private topo: HTMLCanvasElement;
  private topoCtx: CanvasRenderingContext2D;
  private coneGrad: CanvasGradient | null = null;
  private topoAt = { x: Infinity, z: Infinity, range: 0 };
  private range = 13; // metres radius shown (click toggles 13 m <-> 25 m)
  private size = 124;
  private dpr = 1;
  private nextDraw = 0;

  constructor(private src: MinimapSources) {
    this.wrap = document.createElement('button');
    this.wrap.type = 'button';
    this.wrap.className = 'minimap';
    this.wrap.setAttribute('aria-label', 'Woodland minimap; click to toggle zoom');
    this.wrap.title = 'Click to toggle zoom (13 m / 25 m)';

    this.canvas = document.createElement('canvas');
    this.wrap.append(this.canvas);
    document.body.append(this.wrap);
    this.ctx = this.canvas.getContext('2d')!;

    this.topo = document.createElement('canvas');
    const topoN = coarse ? 32 : 64;
    this.topo.width = topoN;
    this.topo.height = topoN;
    this.topoCtx = this.topo.getContext('2d')!;

    this.wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      this.range = this.range < 18 ? 25 : 13;
      this.topoAt.range = 0; // force contour refresh
      this.nextDraw = 0;
      this.wrap.blur();
    });
    this.wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.dpr = coarse ? 1 : Math.min(devicePixelRatio || 1, 2);
    this.size = innerWidth <= 640 ? 94 : 124;
    this.canvas.width = Math.round(this.size * this.dpr);
    this.canvas.height = Math.round(this.size * this.dpr);
    const R = this.size * 0.5;
    const coneR = (R - 3) * 0.52;
    this.coneGrad = this.ctx.createRadialGradient(R, R, 1, R, R, coneR);
    this.coneGrad.addColorStop(0, 'rgba(244, 244, 242, 0.24)');
    this.coneGrad.addColorStop(1, 'rgba(244, 244, 242, 0)');
    this.nextDraw = 0;
  }

  /** Bake soft elevation shading + topographic contour rings around (px, pz) into a 64x64 offscreen canvas. */
  private refreshTopo(px: number, pz: number) {
    const N = this.topo.width;
    const img = this.topoCtx.createImageData(N, N);
    const data = img.data;
    const span = this.range * 1.48; // extra margin so rotating the square canvas still covers the circle
    const step = (span * 2) / N;
    const heights = new Float32Array(N * N);
    let minH = Infinity, maxH = -Infinity;
    for (let j = 0; j < N; j++) {
      const wz = pz + (j - N * 0.5 + 0.5) * step;
      for (let i = 0; i < N; i++) {
        const wx = px + (i - N * 0.5 + 0.5) * step;
        const h = land(wx, wz);
        heights[j * N + i] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    const spanH = Math.max(0.6, maxH - minH);
    const interval = this.range < 18 ? 0.45 : 0.75; // metres per contour ring
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const idx = j * N + i;
        const h = heights[idx];
        const norm = (h - minH) / spanH;
        // Detect contour crossing against right/bottom neighbors for crisp 1px topographic lines
        const band = Math.floor(h / interval);
        const edge =
          (i + 1 < N && Math.floor(heights[idx + 1] / interval) !== band) ||
          (j + 1 < N && Math.floor(heights[idx + N] / interval) !== band);
        const k = idx * 4;
        if (edge) {
          data[k] = 220; data[k + 1] = 212; data[k + 2] = 188; data[k + 3] = 46;
        } else {
          // Subtle warm moss elevation tint (darker in valleys, warmer on hilltops)
          data[k] = Math.round(28 + norm * 32);
          data[k + 1] = Math.round(32 + norm * 34);
          data[k + 2] = Math.round(20 + norm * 16);
          data[k + 3] = Math.round(28 + norm * 38);
        }
      }
    }
    this.topoCtx.putImageData(img, 0, 0);
    this.topoAt.x = px;
    this.topoAt.z = pz;
    this.topoAt.range = this.range;
  }

  update(px: number, pz: number, yaw: number, fovDeg: number, time: number) {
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
    const innerR = R - 3;
    const scale = innerR / this.range; // px per metre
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
    ctx.clearRect(0, 0, S, S);

    ctx.save();
    ctx.beginPath();
    ctx.arc(R, R, innerR, 0, Math.PI * 2);
    ctx.clip();

    // 1. Topographic elevation contours (rotated heading-up, shifted by sub-refresh delta)
    ctx.save();
    const [tx, ty] = toMap(this.topoAt.x, this.topoAt.z);
    ctx.translate(tx, ty);
    ctx.rotate(yaw);
    const drawSpan = this.range * 1.48 * 2 * scale;
    ctx.drawImage(this.topo, -drawSpan * 0.5, -drawSpan * 0.5, drawSpan, drawSpan);
    ctx.restore();

    // 2. Subtle concentric distance rings
    ctx.strokeStyle = 'rgba(244, 244, 242, 0.08)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(R, R, innerR * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // 3. Rainwater puddles
    ctx.fillStyle = 'rgba(116, 156, 180, 0.45)';
    for (const p of this.src.puddles.list) {
      if (Math.hypot(p.x - px, p.z - pz) > this.range + 2) continue;
      const [mx, my] = toMap(p.x, p.z);
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(yaw + p.rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(2, p.rx * scale), Math.max(1.5, p.rz * scale), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4. Mossy boulders
    ctx.fillStyle = 'rgba(176, 170, 156, 0.42)';
    for (const b of this.src.boulders.items()) {
      if (Math.hypot(b.x - px, b.z - pz) > this.range + 1) continue;
      const [mx, my] = toMap(b.x, b.z);
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(1.6, b.r * scale * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Trees (conifers in dark woodland green, birches in pale bark ivory, old oaks as wider golden rings)
    for (const t of this.src.trees.trunks) {
      if (Math.hypot(t.x - px, t.z - pz) > this.range + 1) continue;
      const [mx, my] = toMap(t.x, t.z);
      ctx.fillStyle = t.birch ? 'rgba(238, 232, 216, 0.78)' : 'rgba(96, 144, 78, 0.74)';
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(1.5, t.r * scale * 1.45), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const o of this.src.oaks.oaks) {
      if (Math.hypot(o.x - px, o.z - pz) > this.range + 4) continue;
      const [mx, my] = toMap(o.x, o.z);
      ctx.fillStyle = 'rgba(176, 152, 74, 0.25)';
      ctx.strokeStyle = 'rgba(208, 184, 102, 0.62)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(4.5, 2.2 * o.s * scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 6. Mushrooms (sown & wild clusters)
    for (const c of this.src.fungi.list) {
      if (c.rot > 0.75) continue;
      if (Math.hypot(c.x - px, c.z - pz) > this.range) continue;
      const [mx, my] = toMap(c.x, c.z);
      ctx.fillStyle = FUNGUS_DOT[c.kind] ?? '#e0b052';
      ctx.beginPath();
      ctx.arc(mx, my, c.key ? 1.5 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. Shy red squirrels (warm russet blip + soft pulse ring; golden spore ring when dusted!)
    for (const sq of this.src.squirrels.list) {
      if (Math.hypot(sq.x - px, sq.z - pz) > this.range + 0.5) continue;
      const [mx, my] = toMap(sq.x, sq.z);
      const pulse = 3.5 + 2.5 * (0.5 + 0.5 * Math.sin(time * 4.5 + sq.seed));
      ctx.strokeStyle = sq.spored > 0.05 ? 'rgba(238, 224, 118, 0.85)' : 'rgba(232, 124, 54, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(mx, my, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = sq.spored > 0.05 ? '#efe486' : '#ea7a34';
      ctx.beginPath();
      ctx.arc(mx, my, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 8. Player FOV vision cone (pointing UP in heading-up space, using cached radial gradient)
    const halfFov = (fovDeg * Math.PI) / 360;
    const coneR = innerR * 0.52;
    ctx.fillStyle = this.coneGrad ?? 'rgba(244, 244, 242, 0.14)';
    ctx.beginPath();
    ctx.moveTo(R, R);
    ctx.arc(R, R, coneR, -Math.PI * 0.5 - halfFov, -Math.PI * 0.5 + halfFov);
    ctx.closePath();
    ctx.fill();

    // Player chevron dot at center
    ctx.fillStyle = '#f4f4f2';
    ctx.beginPath();
    ctx.moveTo(R, R - 4.2);
    ctx.lineTo(R + 3.0, R + 2.8);
    ctx.lineTo(R, R + 1.4);
    ctx.lineTo(R - 3.0, R + 2.8);
    ctx.closePath();
    ctx.fill();

    ctx.restore(); // end circle clip

    // 9. Rotating North ('N') compass indicator along the outer rim
    // World North is -Z: dx = 0, dz = -1 -> mx = +sy, my = -cy
    const nx = R + sy * (innerR - 6);
    const ny = R - cy * (innerR - 6);
    ctx.font = '700 8px Inter, "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(244, 244, 242, 0.85)';
    ctx.fillText('N', nx, ny);

    // Subtle range label at bottom rim (13m / 25m)
    ctx.font = '600 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(244, 244, 242, 0.45)';
    ctx.fillText(`${this.range}m`, R, S - 9);
  }
}
