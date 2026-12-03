// Instant Canvas 2D architectural ink wireframe on millimeter drafting paper.
// Matches render.wgsl's exact 3D camera & geometry 1:1 so the blueprint dissolves seamlessly
// into the rendered WebGPU bathtub once async shader compilation finishes (and toggles live via W).

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface WireBomb {
  pos: Vec3;
  radius: number;
  quat: Quat;
}

export interface WireSceneState {
  camPos: Vec3;
  camFwd: Vec3;
  camRight: Vec3;
  camUp: Vec3;
  fovTan: number;
  aspect: number;
  waterY: number;
  tapSmooth: number;
  drainSmooth: number;
  duckPos: Vec3;
  duckYaw: number;
  duckPitch: number;
  duckRoll: number;
  tubePts: Float32Array; // 128 * 4 (x, y, z, s)
  bombs: WireBomb[];
  timeSec: number;
}

const TUB_HALF_SEG = 0.56;
const TUB_MID_R = 0.514;
const TUB_WALL_R = 0.029;
const TUB_OUTER_R = 0.543;
const TUB_INNER_R = 0.485;
const TUB_TOP_Y = 0.72;
const TUB_RIM_CY = 0.691;
const TUB_FLOOR_MID_Y = 0.029;
const TUB_FLOOR_Y = 0.058;
const TUB_BOWL_FILLET = 0.25;
const TUBE_OUTER_R = 0.042;
const TAP_SPOUT_POS: Vec3 = [0.84, 0.85, 0.0];
const TAP_VALVE_POS: Vec3 = [0.84, 1.08, 0.0];
const DRAIN_POS: Vec3 = [-0.62, TUB_FLOOR_Y + 0.012, 0.0];
const FLOOR_DRAIN_POS: [number, number] = [1.06, 0.74];
const FLOOR_DRAIN_R = 0.105;

// Architectural drafting palette (Nordic sea-glass millimeter paper + crisp charcoal-slate ink)
const PAPER_BG = '#f1f2ee';
const GRID_RGB = '78, 122, 124';
const INK_RGB = '28, 43, 44';

function projectPoint(
  p: Vec3,
  s: WireSceneState,
  w: number,
  h: number
): [number, number, number] | null {
  const dx = p[0] - s.camPos[0];
  const dy = p[1] - s.camPos[1];
  const dz = p[2] - s.camPos[2];
  const z = dx * s.camFwd[0] + dy * s.camFwd[1] + dz * s.camFwd[2];
  if (z <= 0.12) return null;
  const rx = dx * s.camRight[0] + dy * s.camRight[1] + dz * s.camRight[2];
  const ry = dx * s.camUp[0] + dy * s.camUp[1] + dz * s.camUp[2];
  const nx = rx / (z * s.aspect * s.fovTan);
  const ny = ry / (z * s.fovTan);
  return [(nx * 0.5 + 0.5) * w, (0.5 - ny * 0.5) * h, z];
}

// Uniform arc-length parameterization around a 2D stadium / pill perimeter (u in [0, 1))
function samplePillXZ(u: number, halfSeg: number, r: number): [number, number, number, number] {
  const straight = halfSeg * 2;
  const arc = Math.PI * r;
  const perim = 2 * straight + 2 * arc;
  let d = (((u % 1) + 1) % 1) * perim;

  if (d < straight) {
    // Front straight (+Z) from -halfSeg to +halfSeg
    const x = -halfSeg + d;
    return [x, r, 0, 1];
  }
  d -= straight;
  if (d < arc) {
    // Right semicircle from +Z (PI/2) around +X (0) to -Z (-PI/2)
    const a = Math.PI * 0.5 - (d / arc) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return [halfSeg + ca * r, sa * r, ca, sa];
  }
  d -= arc;
  if (d < straight) {
    // Back straight (-Z) from +halfSeg to -halfSeg
    const x = halfSeg - d;
    return [x, -r, 0, -1];
  }
  d -= straight;
  // Left semicircle from -Z (-PI/2) around -X (-PI) to +Z (-3PI/2)
  const a = -Math.PI * 0.5 - (d / arc) * Math.PI;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return [-halfSeg + ca * r, sa * r, ca, sa];
}

function drawPolyline(
  ctx: CanvasRenderingContext2D,
  pts: Vec3[],
  s: WireSceneState,
  w: number,
  h: number,
  closed = false
) {
  let started = false;
  let firstPt: [number, number, number] | null = null;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const pr = projectPoint(pts[i], s, w, h);
    if (!pr) {
      started = false;
      continue;
    }
    if (!started) {
      ctx.moveTo(pr[0], pr[1]);
      if (i === 0) firstPt = pr;
      started = true;
    } else {
      ctx.lineTo(pr[0], pr[1]);
    }
  }
  if (closed && started && firstPt) {
    ctx.lineTo(firstPt[0], firstPt[1]);
  }
  ctx.stroke();
}

function drawMillimeterPaper(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = PAPER_BG;
  ctx.fillRect(0, 0, w, h);

  // Three-tier millimeter paper matching Feather (12): 5px minor, 25px mid, 50px major in CSS px
  const tiers: [number, number][] = [
    [5, 0.10],
    [25, 0.20],
    [50, 0.32],
  ];
  ctx.lineWidth = 1;
  for (const [step, alpha] of tiers) {
    ctx.strokeStyle = `rgba(${GRID_RGB}, ${alpha})`;
    ctx.beginPath();
    for (let x = 0.5; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = 0.5; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }
}

function rotQuat(v: Vec3, q: Quat): Vec3 {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

function duckWorld(local: Vec3, s: WireSceneState): Vec3 {
  // Inverse of render.wgsl duckLocal: roll (Z) -> pitch (X) -> yaw (Y) -> translate
  const cr = Math.cos(s.duckRoll), sr = Math.sin(s.duckRoll);
  const x1 = cr * local[0] - sr * local[1];
  const y1 = sr * local[0] + cr * local[1];
  const z1 = local[2];
  const cp = Math.cos(s.duckPitch), sp = Math.sin(s.duckPitch);
  const x2 = x1;
  const y2 = cp * y1 - sp * z1;
  const z2 = sp * y1 + cp * z1;
  const cy = Math.cos(s.duckYaw), sy = Math.sin(s.duckYaw);
  return [
    s.duckPos[0] + cy * x2 + sy * z2,
    s.duckPos[1] + y2,
    s.duckPos[2] - sy * x2 + cy * z2,
  ];
}

export function drawWireframeScene(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  dpr: number,
  s: WireSceneState
) {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Millimeter drafting paper sheet
  drawMillimeterPaper(ctx, cssW, cssH);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Helper: draw horizontal pill contour at (radius, y) with subtle front/back ink weight
  const drawPillRing = (r: number, y: number, segments: number, alpha: number, lw: number, dashed = false) => {
    ctx.lineWidth = lw;
    ctx.strokeStyle = `rgba(${INK_RGB}, ${alpha})`;
    ctx.setLineDash(dashed ? [4, 4] : []);
    const pts: Vec3[] = [];
    for (let i = 0; i < segments; i++) {
      const [px, pz] = samplePillXZ(i / segments, TUB_HALF_SEG, r);
      pts.push([px, y, pz]);
    }
    drawPolyline(ctx, pts, s, cssW, cssH, true);
    ctx.setLineDash([]);
  };

  // 2. Floor drain (golvbrunn) on y = 0
  {
    const [fx, fz] = FLOOR_DRAIN_POS;
    const drawCircleY = (cx: number, cz: number, y: number, r: number, segs: number, alpha: number, lw: number) => {
      ctx.strokeStyle = `rgba(${INK_RGB}, ${alpha})`;
      ctx.lineWidth = lw;
      const pts: Vec3[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]);
      }
      drawPolyline(ctx, pts, s, cssW, cssH, true);
    };
    drawCircleY(fx, fz, 0.002, FLOOR_DRAIN_R, 28, 0.50, 0.9);
    drawCircleY(fx, fz, 0.002, FLOOR_DRAIN_R - 0.015, 24, 0.28, 0.65);
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.42)`;
    ctx.lineWidth = 0.75;
    for (let row = -2; row <= 2; row++) {
      const rz = row * 0.0245;
      const halfX = Math.sqrt(Math.max(0, (FLOOR_DRAIN_R - 0.026) ** 2 - rz * rz)) - 0.007;
      if (halfX > 0.004) {
        drawPolyline(ctx, [[fx - halfX, 0.002, fz + rz], [fx + halfX, 0.002, fz + rz]], s, cssW, cssH);
      }
    }
  }

  // 3. Clear spiral drain tube (using the exact 128-point 3D centerline!)
  {
    const nPts = s.tubePts.length / 4;
    const railCount = 4;
    const rails: Vec3[][] = Array.from({ length: railCount }, () => []);

    for (let i = 0; i < nPts; i++) {
      const cx = s.tubePts[i * 4 + 0];
      const cy = s.tubePts[i * 4 + 1];
      const cz = s.tubePts[i * 4 + 2];
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(nPts - 1, i + 1);
      let tx = s.tubePts[i1 * 4 + 0] - s.tubePts[i0 * 4 + 0];
      let ty = s.tubePts[i1 * 4 + 1] - s.tubePts[i0 * 4 + 1];
      let tz = s.tubePts[i1 * 4 + 2] - s.tubePts[i0 * 4 + 2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;

      // Stable frame perpendicular to tangent (reference up unless vertical)
      let ux = 0, uy = 1, uz = 0;
      if (Math.abs(ty) > 0.92) { ux = 0; uy = 0; uz = 1; }
      let bx = ty * uz - tz * uy;
      let by = tz * ux - tx * uz;
      let bz = tx * uy - ty * ux;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;
      const nx = by * tz - bz * ty;
      const ny = bz * tx - bx * tz;
      const nz = bx * ty - by * tx;

      for (let k = 0; k < railCount; k++) {
        const a = (k / railCount) * Math.PI * 2 + 0.35;
        const ca = Math.cos(a) * TUBE_OUTER_R;
        const sa = Math.sin(a) * TUBE_OUTER_R;
        rails[k].push([cx + bx * ca + nx * sa, cy + by * ca + ny * sa, cz + bz * ca + nz * sa]);
      }

      // Cross-section rings every 5 segments along spiral loops
      if (i % 5 === 0) {
        const ring: Vec3[] = [];
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          const ca = Math.cos(a) * TUBE_OUTER_R;
          const sa = Math.sin(a) * TUBE_OUTER_R;
          ring.push([cx + bx * ca + nx * sa, cy + by * ca + ny * sa, cz + bz * ca + nz * sa]);
        }
        ctx.strokeStyle = `rgba(${INK_RGB}, 0.24)`;
        ctx.lineWidth = 0.65;
        drawPolyline(ctx, ring, s, cssW, cssH, true);
      }
    }

    ctx.strokeStyle = `rgba(${INK_RGB}, 0.38)`;
    ctx.lineWidth = 0.75;
    for (let k = 0; k < railCount; k++) {
      drawPolyline(ctx, rails[k], s, cssW, cssH);
    }
  }

  // 4. Pill bathtub architectural wireframe (exact sdGlassTub profile!)
  {
    const kOut = TUB_BOWL_FILLET + TUB_WALL_R;
    const kIn = TUB_BOWL_FILLET - TUB_WALL_R;

    // Horizontal latitude rings on outer bowl & vertical walls
    drawPillRing(TUB_OUTER_R - kOut, 0.0, 56, 0.28, 0.7);
    for (const deg of [-68, -42, -16]) {
      const th = (deg * Math.PI) / 180;
      const r = TUB_OUTER_R - kOut + Math.cos(th) * kOut;
      const y = kOut + Math.sin(th) * kOut;
      drawPillRing(r, y, 64, 0.26, 0.65);
    }
    drawPillRing(TUB_OUTER_R, 0.44, 64, 0.28, 0.7);
    drawPillRing(TUB_OUTER_R, TUB_RIM_CY, 72, 0.56, 1.0);   // Outer top shoulder
    drawPillRing(TUB_MID_R, TUB_TOP_Y, 72, 0.64, 1.05);     // Rolled lip crest
    drawPillRing(TUB_INNER_R, TUB_RIM_CY, 72, 0.50, 0.9);   // Inner top shoulder
    drawPillRing(TUB_INNER_R, 0.44, 64, 0.16, 0.55);        // Inner mid wall
    drawPillRing(TUB_INNER_R - kIn, TUB_FLOOR_Y, 56, 0.26, 0.65); // Inner floor fillet seam

    // 28 longitudinal sculptural ribs wrapping inner floor -> inner wall -> rolled lip -> outer wall -> base!
    const nRibs = 28;
    for (let i = 0; i < nRibs; i++) {
      const u = i / nRibs;
      const [ox, oz, nx, nz] = samplePillXZ(u, TUB_HALF_SEG, TUB_MID_R);
      const spineX = ox - nx * TUB_MID_R;
      const spineZ = oz - nz * TUB_MID_R;

      // Determine front vs back facing relative to camera for architectural depth hierarchy
      const toCamX = s.camPos[0] - ox;
      const toCamZ = s.camPos[2] - oz;
      const facing = nx * toCamX + nz * toCamZ;
      const frontAlpha = facing > 0 ? 0.44 : 0.22;

      // Outer profile rib: base -> lower bowl arc -> vertical wall -> rolled lip -> inner wall -> inner floor
      const rib: Vec3[] = [];
      for (let j = 0; j <= 6; j++) {
        const th = -Math.PI * 0.5 + (j / 6) * (Math.PI * 0.5);
        const r = TUB_OUTER_R - kOut + Math.cos(th) * kOut;
        const y = kOut + Math.sin(th) * kOut;
        rib.push([spineX + nx * r, y, spineZ + nz * r]);
      }
      rib.push([spineX + nx * TUB_OUTER_R, TUB_RIM_CY, spineZ + nz * TUB_OUTER_R]);
      for (let j = 1; j <= 4; j++) {
        const a = (j / 4) * Math.PI;
        const r = TUB_MID_R + Math.cos(a) * TUB_WALL_R;
        const y = TUB_RIM_CY + Math.sin(a) * TUB_WALL_R;
        rib.push([spineX + nx * r, y, spineZ + nz * r]);
      }
      for (let j = 0; j <= 5; j++) {
        const th = -(j / 5) * (Math.PI * 0.5);
        const r = TUB_INNER_R - kIn + Math.cos(th) * kIn;
        const y = TUB_FLOOR_Y + kIn + Math.sin(th) * kIn;
        rib.push([spineX + nx * r, y, spineZ + nz * r]);
      }

      ctx.strokeStyle = `rgba(${INK_RGB}, ${frontAlpha})`;
      ctx.lineWidth = facing > 0 ? 0.78 : 0.58;
      drawPolyline(ctx, rib, s, cssW, cssH);
    }

    // Subtle dashed waterline contour inside basin
    if (s.waterY > TUB_FLOOR_Y + 0.02) {
      const wY = Math.min(s.waterY, TUB_TOP_Y - 0.02);
      const belowFillet = TUB_FLOOR_Y + kIn - wY;
      const waterR = belowFillet > 0
        ? TUB_INNER_R - kIn + Math.sqrt(Math.max(0, kIn * kIn - belowFillet * belowFillet))
        : TUB_INNER_R - 0.004;
      drawPillRing(waterR, wY, 64, 0.36, 0.85, true);
    }
  }

  // 5. Drain plug + beaded chain catenary + hanging rim pull-ring
  {
    const d = s.drainSmooth;
    const plugX = DRAIN_POS[0] - 0.055 * d;
    const plugY = TUB_FLOOR_Y + 0.020 + 0.095 * d;
    const plugZ = DRAIN_POS[2] + 0.018 * d;

    const plugPts: Vec3[] = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      plugPts.push([plugX + Math.cos(a) * 0.054, plugY, plugZ + Math.sin(a) * 0.054]);
    }
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.55)`;
    ctx.lineWidth = 0.85;
    drawPolyline(ctx, plugPts, s, cssW, cssH, true);

    const p0: Vec3 = [plugX, plugY + 0.005, plugZ];
    const pCtrl: Vec3 = [-0.920 + 0.045 * d, 0.255 + 0.190 * d, 0.108 - 0.013 * d];
    const pInTop: Vec3 = [-1.008, 0.692, 0.145];
    const pRimTop: Vec3 = [-1.049, 0.728, 0.159];
    const pOutTop: Vec3 = [-1.088, 0.675, 0.172];
    const pRingTop: Vec3 = [-1.092, 0.595 - 0.10 * d, 0.174];

    const chainPts: Vec3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const omt = 1 - t;
      chainPts.push([
        omt * omt * p0[0] + 2 * omt * t * pCtrl[0] + t * t * pInTop[0],
        omt * omt * p0[1] + 2 * omt * t * pCtrl[1] + t * t * pInTop[1],
        omt * omt * p0[2] + 2 * omt * t * pCtrl[2] + t * t * pInTop[2],
      ]);
    }
    chainPts.push(pRimTop, pOutTop, pRingTop);
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.52)`;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([2.2, 2.8]);
    drawPolyline(ctx, chainPts, s, cssW, cssH);
    ctx.setLineDash([]);

    // Hanging circular pull-ring
    const ringC: Vec3 = [pRingTop[0], pRingTop[1] - 0.024, pRingTop[2]];
    const tRim: Vec3 = [0.309, 0, 0.9511];
    const ringPts: Vec3[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const ca = Math.cos(a) * 0.022;
      const sa = Math.sin(a) * 0.022;
      ringPts.push([ringC[0] + tRim[0] * ca, ringC[1] + sa, ringC[2] + tRim[2] * ca]);
    }
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.60)`;
    ctx.lineWidth = 0.9;
    drawPolyline(ctx, ringPts, s, cssW, cssH, true);
  }

  // 6. Ceiling supply pipe + inline tap valve + rotating handle + running water stream
  {
    const vx = TAP_VALVE_POS[0];
    const vy = TAP_VALVE_POS[1];
    const vz = TAP_VALVE_POS[2];
    const drawCylRings = (cx: number, cz: number, y0: number, y1: number, r: number, rings: number, alpha: number, lw: number) => {
      ctx.strokeStyle = `rgba(${INK_RGB}, ${alpha})`;
      ctx.lineWidth = lw;
      for (let ri = 0; ri < rings; ri++) {
        const y = rings === 1 ? y0 : y0 + (ri / (rings - 1)) * (y1 - y0);
        const pts: Vec3[] = [];
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          pts.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]);
        }
        drawPolyline(ctx, pts, s, cssW, cssH, true);
      }
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.4;
        const ox = Math.cos(a) * r;
        const oz = Math.sin(a) * r;
        drawPolyline(ctx, [[cx + ox, y0, cz + oz], [cx + ox, y1, cz + oz]], s, cssW, cssH);
      }
    };

    // Vertical transparent supply pipe above & spout below valve
    drawCylRings(vx, vz, vy + 0.075, 4.4, TUBE_OUTER_R, 6, 0.28, 0.7);
    drawCylRings(vx, vz, TAP_SPOUT_POS[1], vy - 0.075, TUBE_OUTER_R, 2, 0.34, 0.75);
    // Valve body + compression collars
    drawCylRings(vx, vz, vy - 0.056, vy + 0.056, 0.064, 3, 0.58, 0.95);
    // Rotating lever handle
    const ang = s.tapSmooth * Math.PI * 0.5;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const lx0 = vx - 0.020 * ca;
    const ly0 = vy + 0.020 * sa;
    const lx1 = vx + 0.140 * ca;
    const ly1 = vy - 0.140 * sa;
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.72)`;
    ctx.lineWidth = 1.4;
    drawPolyline(ctx, [[lx0, ly0, vz + 0.090], [lx1, ly1, vz + 0.094]], s, cssW, cssH);

    // Falling water stream lines when filling
    if (s.tapSmooth > 0.05) {
      ctx.strokeStyle = `rgba(${INK_RGB}, ${0.38 * s.tapSmooth})`;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([4, 5]);
      for (const ox of [-0.015, 0, 0.015]) {
        drawPolyline(ctx, [[vx + ox, TAP_SPOUT_POS[1], vz], [vx + ox * 0.7, Math.max(TUB_FLOOR_Y, s.waterY), vz]], s, cssW, cssH);
      }
      ctx.setLineDash([]);
    }
  }

  // 7. Floating rubber duckie wireframe (body ellipsoid, head sphere, beak)
  {
    const drawEllipsoidWire = (center: Vec3, rad: Vec3, alpha: number, lw: number) => {
      ctx.strokeStyle = `rgba(${INK_RGB}, ${alpha})`;
      ctx.lineWidth = lw;
      // 3 orthogonal latitude/meridian rings
      const rings: Vec3[][] = [[], [], []];
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        rings[0].push(duckWorld([center[0] + ca * rad[0], center[1], center[2] + sa * rad[2]], s));
        rings[1].push(duckWorld([center[0], center[1] + ca * rad[1], center[2] + sa * rad[2]], s));
        rings[2].push(duckWorld([center[0] + ca * rad[0], center[1] + sa * rad[1], center[2]], s));
      }
      for (const r of rings) drawPolyline(ctx, r, s, cssW, cssH, true);
    };
    drawEllipsoidWire([0, 0.008, -0.004], [0.050, 0.036, 0.062], 0.54, 0.8);
    drawEllipsoidWire([0, 0.056, 0.030], [0.033, 0.032, 0.034], 0.58, 0.85);
    // Cute beak contour
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.62)`;
    ctx.lineWidth = 0.8;
    const beakBaseL = duckWorld([-0.013, 0.052, 0.058], s);
    const beakBaseR = duckWorld([ 0.013, 0.052, 0.058], s);
    const beakTip = duckWorld([0, 0.050, 0.082], s);
    drawPolyline(ctx, [beakBaseL, beakTip, beakBaseR], s, cssW, cssH, true);
  }

  // 8. Active tumbling bath bombs (shown in live W drawing mode!)
  for (let bi = 0; bi < s.bombs.length; bi++) {
    const b = s.bombs[bi];
    if (b.radius <= 0.006) continue;
    ctx.strokeStyle = `rgba(${INK_RGB}, 0.52)`;
    ctx.lineWidth = 0.78;
    const r = b.radius;
    for (let ring = 0; ring < 3; ring++) {
      const pts: Vec3[] = [];
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
        const lv: Vec3 = ring === 0 ? [ca, 0, sa] : ring === 1 ? [ca, sa, 0] : [0, ca, sa];
        const rv = rotQuat(lv, b.quat);
        pts.push([b.pos[0] + rv[0], b.pos[1] + rv[1], b.pos[2] + rv[2]]);
      }
      drawPolyline(ctx, pts, s, cssW, cssH, true);
    }
  }

  ctx.restore();
}
