import * as THREE from 'three';
import { sphToDir, type SphereGrid } from './maze';

const GRID = 11;
const HALF = (GRID - 1) * 0.5; // 5
const CSS_SIZE = 16.5; // 1.5 CSS px per LCD cell -> exact 3 device px per cell at 2x Retina (2px lit + 1px gap)

// Precomputed 11x11 circular disc & rim masks
const DISC_MASK = new Uint8Array(GRID * GRID);
const RIM_MASK = new Uint8Array(GRID * GRID);
for (let y = 0; y < GRID; y++) {
  for (let x = 0; x < GRID; x++) {
    const dx = x - HALF;
    const dy = y - HALF;
    const r = Math.hypot(dx, dy);
    if (r <= 5.28) {
      DISC_MASK[y * GRID + x] = 1;
      if (r >= 4.22) {
        RIM_MASK[y * GRID + x] = 1;
      }
    }
  }
}

// 18 evenly distributed 3D Fibonacci points on the unit sphere for crisp spinning interior dots
const DOTTED_SPHERE_POINTS: THREE.Vector3[] = [];
{
  const count = 18;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    DOTTED_SPHERE_POINTS.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
  }
}

interface SphereSlot {
  levelIdx: number;
  btn: HTMLButtonElement;
  ctx: CanvasRenderingContext2D;
  done: boolean;
  unlocked: boolean;
  active: boolean;
  hovered: boolean;
  spinQuat: THREE.Quaternion;
  spinVel: number;
  lastQuatKey: string;
  dirty: boolean;
}

/**
 * Interactive row of 10 live 3D-projected 11x11 square-pixel LCD spheres:
 * - Cleared levels project a simplified 3D pixel representation of that level's actual maze sphere.
 * - Uncleared levels project a 3D spinning dotted pixel sphere.
 * - The active level's sphere rotates in exact 3D lockstep with the main labyrinth sphere.
 * - Hovering any unlocked/cleared sphere gently spins it in 3D (no vertical bounce, no underline).
 */
export class LevelSphereBar {
  private readonly slots: SphereSlot[] = [];
  private readonly levelMazePts: THREE.Vector3[][] = [];
  private readonly pixelBuf = new Uint8Array(GRID * GRID);
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly spinAxis = new THREE.Vector3(0.24, 0.96, 0.14).normalize();
  private readonly unitX = new THREE.Vector3(1, 0, 0);
  private readonly unitY = new THREE.Vector3(0, 1, 0);
  private readonly deltaQ = new THREE.Quaternion();
  private readonly camInvQ = new THREE.Quaternion();
  private readonly camYawQ = new THREE.Quaternion();
  private readonly cellPx: number;
  private readonly drawPx: number;
  private readonly canvasPx: number;

  constructor(grid: SphereGrid, buttons: HTMLButtonElement[]) {
    // Exact integer device pixels per LCD cell (zero half-pixels!)
    // 1x DPR -> cell=2, draw=1; 2x DPR -> cell=3, draw=2 (1px gap); 3x DPR -> cell=5, draw=3 (2px gap)
    const dpr = Math.max(1, Math.min(3, Math.round(window.devicePixelRatio || 1)));
    this.cellPx = Math.max(2, Math.round((CSS_SIZE / GRID) * dpr));
    this.drawPx = this.cellPx <= 2 ? 1 : this.cellPx <= 4 ? this.cellPx - 1 : this.cellPx - 2;
    this.canvasPx = GRID * this.cellPx;

    // Precompute well-spaced 3D maze wall points for each of the 10 levels (Poisson-spaced so
    // the 11x11 LCD sphere always stays airy with crisp ~25-35% wall pixels and clear open corridors)
    const pt = new THREE.Vector3();
    for (let li = 0; li < grid.levels.length; li++) {
      const level = grid.levels[li];
      const chosenMids: THREE.Vector3[] = [];
      const pts: THREE.Vector3[] = [];
      // Prefer level-specific non-locked walls first so every level gets a distinct recognizable pattern
      const orderedWalls = [
        ...grid.walls.filter((w) => !w.locked && level.raisedWalls[w.id]),
        ...grid.walls.filter((w) => w.locked),
      ];
      for (const w of orderedWalls) {
        let tooClose = false;
        for (let k = 0; k < chosenMids.length; k++) {
          if (chosenMids[k].dot(w.midDir) > 0.83) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
        chosenMids.push(w.midDir);
        // 2 crisp pixels per wall segment -> reads as tiny distinct labyrinth walls when spinning in 3D
        for (const t of [0.34, 0.66]) {
          const phi = w.kind === 'lat' ? w.phiStart : w.phiStart + (w.phiEnd - w.phiStart) * t;
          const theta = w.kind === 'lon' ? w.thetaStart : w.thetaStart + (w.thetaEnd - w.thetaStart) * t;
          sphToDir(phi, theta, pt);
          pts.push(pt.clone());
        }
      }
      this.levelMazePts.push(pts);
    }

    // Create crisp 11x11 square-pixel canvas inside each button
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      const canvas = document.createElement('canvas');
      canvas.className = 'lp-lcd';
      canvas.width = this.canvasPx;
      canvas.height = this.canvasPx;
      canvas.setAttribute('aria-hidden', 'true');
      btn.innerHTML = '';
      btn.appendChild(canvas);

      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;

      // Give each resting sphere a slightly distinct initial 3D viewing angle
      const initQ = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.55)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35 + (i % 3) * 0.18));

      const slot: SphereSlot = {
        levelIdx: i,
        btn,
        ctx,
        done: false,
        unlocked: false,
        active: false,
        hovered: false,
        spinQuat: initQ,
        spinVel: 0,
        lastQuatKey: '',
        dirty: true,
      };

      btn.addEventListener('pointerenter', () => {
        slot.hovered = true;
        slot.dirty = true;
      });
      btn.addEventListener('pointerleave', () => {
        slot.hovered = false;
        slot.dirty = true;
      });

      this.slots.push(slot);
    }
  }

  setSlotState(index: number, done: boolean, unlocked: boolean, active: boolean) {
    const slot = this.slots[index];
    if (!slot) return;
    if (slot.done !== done || slot.unlocked !== unlocked || slot.active !== active) {
      slot.done = done;
      slot.unlocked = unlocked;
      slot.active = active;
      slot.dirty = true;
    }
  }

  /** Advance hover spins & mirror the active sphere to the real 3D labyrinth's live orientation */
  update(dt: number, sphereQuat: THREE.Quaternion, camYaw: number, camPitch: number) {
    // Convert sphereQuat into screen/camera-facing frame so the mini sphere turns identically to what the user sees!
    this.camInvQ.setFromAxisAngle(this.unitX, camPitch);
    this.camYawQ.setFromAxisAngle(this.unitY, -camYaw);
    this.camInvQ.multiply(this.camYawQ);

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];

      if (s.active) {
        // Mirror live 3D rotation of the real labyrinth sphere 1:1
        this.tmpQ.copy(this.camInvQ).multiply(sphereQuat);
        const key = `${Math.round(this.tmpQ.x * 80)},${Math.round(this.tmpQ.y * 80)},${Math.round(this.tmpQ.z * 80)},${Math.round(this.tmpQ.w * 80)}`;
        if (s.dirty || key !== s.lastQuatKey) {
          s.lastQuatKey = key;
          s.dirty = false;
          this.drawSlot(s, this.tmpQ);
        }
        continue;
      }

      // Non-active spheres: smoothly spin in 3D on hover (only for unlocked/cleared spheres) and coast to rest
      if (s.hovered && (s.unlocked || s.done)) {
        s.spinVel += (2.4 - s.spinVel) * Math.min(1, dt * 8.5);
      } else if (s.spinVel > 0.005) {
        s.spinVel *= Math.exp(-5.5 * dt);
        if (s.spinVel < 0.005) s.spinVel = 0;
      }

      if (s.spinVel > 0) {
        this.deltaQ.setFromAxisAngle(this.spinAxis, s.spinVel * dt);
        s.spinQuat.premultiply(this.deltaQ).normalize();
        s.dirty = true;
      }

      if (s.dirty) {
        s.dirty = false;
        this.drawSlot(s, s.spinQuat);
      }
    }
  }

  private drawSlot(slot: SphereSlot, quat: THREE.Quaternion) {
    const buf = this.pixelBuf;
    buf.fill(0); // 0 = transparent/carved, 1 = faint unlit LCD grid cell, 2 = full crisp ON dark LCD pixel

    if (slot.done) {
      // Cleared (inverted): solid dark pixel sphere with simplified 3D maze channels carved out as transparent pixels
      for (let i = 0; i < GRID * GRID; i++) {
        if (DISC_MASK[i]) buf[i] = 2;
      }

      const pts = this.levelMazePts[slot.levelIdx] ?? [];
      for (let i = 0; i < pts.length; i++) {
        this.tmpV.copy(pts[i]).applyQuaternion(quat);
        if (this.tmpV.z < 0.34) continue;
        const px = Math.round(HALF + this.tmpV.x * 4.15);
        const py = Math.round(HALF - this.tmpV.y * 4.15);
        if (px >= 1 && px < GRID - 1 && py >= 1 && py < GRID - 1) {
          const idx = py * GRID + px;
          if (DISC_MASK[idx] && !RIM_MASK[idx]) {
            buf[idx] = 0;
          }
        }
      }
    } else {
      // Uncleared: crisp circular pixel outline; faint inner grid & spinning 3D dots only when active or hovered
      const showInterior = slot.active || (slot.hovered && slot.unlocked);
      for (let i = 0; i < GRID * GRID; i++) {
        if (RIM_MASK[i]) buf[i] = 2;
        else if (showInterior && DISC_MASK[i]) buf[i] = 1;
      }

      if (showInterior) {
        for (let i = 0; i < DOTTED_SPHERE_POINTS.length; i++) {
          this.tmpV.copy(DOTTED_SPHERE_POINTS[i]).applyQuaternion(quat);
          if (this.tmpV.z < 0.28) continue;
          const px = Math.round(HALF + this.tmpV.x * 3.85);
          const py = Math.round(HALF - this.tmpV.y * 3.85);
          if (px >= 1 && px < GRID - 1 && py >= 1 && py < GRID - 1) {
            const idx = py * GRID + px;
            if (DISC_MASK[idx] && !RIM_MASK[idx]) {
              buf[idx] = 2;
            }
          }
        }
      }
    }

    const ctx = slot.ctx;
    ctx.clearRect(0, 0, this.canvasPx, this.canvasPx);

    const step = this.cellPx;
    const sz = this.drawPx;
    for (let y = 0; y < GRID; y++) {
      const py = y * step;
      for (let x = 0; x < GRID; x++) {
        const v = buf[y * GRID + x];
        if (v === 0) continue;
        ctx.fillStyle = v === 2 ? '#1c1c1c' : 'rgba(28, 28, 28, 0.09)';
        ctx.fillRect(x * step, py, sz, sz);
      }
    }
  }
}
