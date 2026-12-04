// 3D WebGPU Eulerian Navier-Stokes Fluid + 2D Surface Waves + 2D Floor Puddle Overflow + 131K Micro-Particles
// Grid: 128 x 48 x 64 inside the rounded jelly-plastic pill bathtub + 128 x 128 surrounding studio floor puddle grid!

struct SimUniforms {
  waterMeta: vec4f,    // x = waterLevel, y = tapOn (0..1), z = drainOn (0..1), w = dt
  timeMeta: vec4f,     // x = time, y = frame, z = pumpStrength, w = bombCount
  handPos: vec4f,      // xyz hand swirl pos in water, w = handActive (0/1)
  handVel: vec4f,      // xyz hand swirl velocity, w = splashEvent (0/1)
  splashPos: vec4f,    // xyz splash impact pos, w = splashRadius
  overflowMeta: vec4f, // x = globalOverflow (0..1), y = spillDirX, z = spillDirZ, w = sloshSpill (0..1)
};

struct Counters {
  particleHead: atomic<u32>,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> sim: SimUniforms;
@group(0) @binding(1) var<storage, read> velSrc: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> velDst: array<vec4f>;
@group(0) @binding(3) var<storage, read> dyeSrc: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> dyeDst: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> divBuf: array<f32>;
@group(0) @binding(6) var<storage, read> pressSrc: array<f32>;
@group(0) @binding(7) var<storage, read_write> pressDst: array<f32>;
@group(0) @binding(8) var<storage, read> waveSrc: array<vec2f>;
@group(0) @binding(9) var<storage, read_write> waveDst: array<vec2f>;
@group(0) @binding(10) var<storage, read> bombs: array<Bomb, 16>;
@group(0) @binding(11) var<storage, read_write> particles: array<GpuParticle>;
@group(0) @binding(12) var<storage, read_write> counters: Counters;
@group(0) @binding(13) var<storage, read> surfDyeSrc: array<vec4f>;
@group(0) @binding(14) var<storage, read_write> surfDyeDst: array<vec4f>;
@group(0) @binding(15) var<storage, read> puddleSrc: array<vec4f>;
@group(0) @binding(16) var<storage, read_write> puddleDst: array<vec4f>;
@group(0) @binding(17) var<storage, read> tubeFluidSrc: array<vec4f>;
@group(0) @binding(18) var<storage, read_write> tubeFluidDst: array<vec4f>;
@group(0) @binding(19) var causticTexOut: texture_storage_2d<rgba8unorm, write>;

const EMPTY_FLUSH_Y: f32 = TUB_FLOOR_THICK + 0.022;

fn clampCell(p: vec3i) -> vec3u {
  return vec3u(clamp(p, vec3i(0), vec3i(i32(NX) - 1, i32(NY) - 1, i32(NZ) - 1)));
}

fn sampleVel(c: vec3f) -> vec3f {
  let q = clamp(c - vec3f(0.5), vec3f(0.0), vec3f(f32(NX) - 1.001, f32(NY) - 1.001, f32(NZ) - 1.001));
  let i = vec3i(floor(q));
  let f = fract(q);
  let i0 = vec3u(i);
  let i1 = clampCell(i + vec3i(1));

  let v000 = velSrc[gridIdx(i0.x, i0.y, i0.z)].xyz;
  let v100 = velSrc[gridIdx(i1.x, i0.y, i0.z)].xyz;
  let v010 = velSrc[gridIdx(i0.x, i1.y, i0.z)].xyz;
  let v110 = velSrc[gridIdx(i1.x, i1.y, i0.z)].xyz;
  let v001 = velSrc[gridIdx(i0.x, i0.y, i1.z)].xyz;
  let v101 = velSrc[gridIdx(i1.x, i0.y, i1.z)].xyz;
  let v011 = velSrc[gridIdx(i0.x, i1.y, i1.z)].xyz;
  let v111 = velSrc[gridIdx(i1.x, i1.y, i1.z)].xyz;

  let x00 = mix(v000, v100, f.x);
  let x10 = mix(v010, v110, f.x);
  let x01 = mix(v001, v101, f.x);
  let x11 = mix(v011, v111, f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

fn sampleDye(c: vec3f) -> vec4f {
  let q = clamp(c - vec3f(0.5), vec3f(0.0), vec3f(f32(NX) - 1.001, f32(NY) - 1.001, f32(NZ) - 1.001));
  let i = vec3i(floor(q));
  let f = fract(q);
  let i0 = vec3u(i);
  let i1 = clampCell(i + vec3i(1));

  let d000 = dyeSrc[gridIdx(i0.x, i0.y, i0.z)];
  let d100 = dyeSrc[gridIdx(i1.x, i0.y, i0.z)];
  let d010 = dyeSrc[gridIdx(i0.x, i1.y, i0.z)];
  let d110 = dyeSrc[gridIdx(i1.x, i1.y, i0.z)];
  let d001 = dyeSrc[gridIdx(i0.x, i0.y, i1.z)];
  let d101 = dyeSrc[gridIdx(i1.x, i0.y, i1.z)];
  let d011 = dyeSrc[gridIdx(i0.x, i1.y, i1.z)];
  let d111 = dyeSrc[gridIdx(i1.x, i1.y, i1.z)];

  let x00 = mix(d000, d100, f.x);
  let x10 = mix(d010, d110, f.x);
  let x01 = mix(d001, d101, f.x);
  let x11 = mix(d011, d111, f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

fn sampleSurfDye(uv: vec2f) -> vec4f {
  let q = clamp(uv - vec2f(0.5), vec2f(0.0), vec2f(f32(SNX) - 1.001, f32(SNZ) - 1.001));
  let i = vec2u(floor(q));
  let f = fract(q);
  let i1 = min(i + vec2u(1u), vec2u(SNX - 1u, SNZ - 1u));
  let d00 = surfDyeSrc[surfIdx(i.x, i.y)];
  let d10 = surfDyeSrc[surfIdx(i1.x, i.y)];
  let d01 = surfDyeSrc[surfIdx(i.x, i1.y)];
  let d11 = surfDyeSrc[surfIdx(i1.x, i1.y)];
  return mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
}

fn worldToSurf(xz: vec2f) -> vec2f {
  return vec2f(
    ((xz.x - BMIN.x) / BSIZE.x) * f32(SNX),
    ((xz.y - BMIN.z) / BSIZE.z) * f32(SNZ)
  );
}

fn sampleWaveSrc(xz: vec2f) -> f32 {
  let uC = ((xz.x - BMIN.x) / BSIZE.x) * f32(NX) - 0.5;
  let vC = ((xz.y - BMIN.z) / BSIZE.z) * f32(NZ) - 0.5;
  let q = clamp(vec2f(uC, vC), vec2f(0.0), vec2f(f32(NX) - 1.001, f32(NZ) - 1.001));
  let i = vec2u(floor(q));
  let f = fract(q);
  let i1 = min(i + vec2u(1u), vec2u(NX - 1u, NZ - 1u));
  let h00 = waveSrc[waveIdx(i.x, i.y)].x;
  let h10 = waveSrc[waveIdx(i1.x, i.y)].x;
  let h01 = waveSrc[waveIdx(i.x, i1.y)].x;
  let h11 = waveSrc[waveIdx(i1.x, i1.y)].x;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

fn spawnPart(pos: vec3f, vel: vec3f, kind: u32, size: f32, life: u32, col: vec3f) {
  let slot = atomicAdd(&counters.particleHead, 1u) & P_MASK;
  particles[slot] = GpuParticle(pos, size, vel, packMeta(kind, life, col));
}

// -----------------------------------------------------------------------------
// 1. Velocity Advection + External Forces (Vertical Tap Jet, Pump, Drain Vortex, Bombs, Hand Slosh)
// -----------------------------------------------------------------------------
@compute @workgroup_size(4, 4, 4)
fn step_velocity(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NY || gid.z >= NZ) { return; }

  let idx = gridIdx(gid.x, gid.y, gid.z);
  let cf = vec3f(gid) + vec3f(0.5);
  let w = cellToWorld(cf);
  let waterY = sim.waterMeta.x;
  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);

  let inTub = isFluidCell(w);
  if (!inTub || w.y > waterY + 0.02 || waterY <= EMPTY_FLUSH_Y) {
    velDst[idx] = vec4f(0.0);
    return;
  }

  // Semi-Lagrangian RK2 advection
  let v0 = velSrc[idx].xyz;
  let midW = w - v0 * (0.5 * dt);
  let vMid = sampleVel(worldToCell(midW));
  let backW = w - vMid * dt;
  var v = sampleVel(worldToCell(backW));

  v *= exp(-0.42 * dt);

  let tapOn = sim.waterMeta.y;
  let drainOn = sim.waterMeta.z;
  let time = sim.timeMeta.x;
  let pump = sim.timeMeta.z;

  // A. Gentle circulation flow along the curved pill tub
  if (pump > 0.01 && waterY > 0.14) {
    let dir = vec3f(-w.z * 0.42, 0.0, w.x * 0.14);
    let edgeMask = smoothstep(0.02, 0.14, -sdInnerCavity(w));
    v += dir * (pump * 0.65 * edgeMask * dt);
  }

  // B. Straight vertical faucet plunge jet directly beneath TAP_SPOUT_POS!
  if (tapOn > 0.05 && waterY > 0.08) {
    let impact = vec3f(TAP_SPOUT_POS.x, min(waterY - 0.02, 0.66), TAP_SPOUT_POS.z);
    let dTap = length(w - impact);
    if (dTap < 0.24) {
      let f = pow(1.0 - dTap / 0.24, 1.6) * tapOn;
      let swirlZ = 0.22 + 0.10 * sin(time * 1.4);
      v += vec3f(-0.78, -1.78, swirlZ) * (f * 3.8 * dt);
    }
  }

  // C. Active drain suction: strong basin-wide pull slides colored regions (pink -> blue -> pink) sequentially into the left drain!
  if (drainOn > 0.05 && waterY > 0.065) {
    let relD = w - DRAIN_POS;
    let rXZ = length(relD.xz);
    let d3 = length(relD);
    let toDrainXZ = -vec3f(relD.x, 0.0, relD.z) / max(rXZ, 0.05);
    v += toDrainXZ * (0.78 * drainOn * dt);
    if (d3 < 0.62) {
      let fall = pow(1.0 - d3 / 0.62, 1.35) * drainOn;
      let toDrain = -relD / max(d3, 0.03);
      let tang = vec3f(-relD.z, 0.0, relD.x) / max(rXZ, 0.03);
      v += (toDrain * 1.65 + tang * 1.15 + vec3f(0.0, -1.10, 0.0)) * (fall * 3.4 * dt);
    }
  }

  // D. Fizzing bath bombs inside the tub
  let nBombs = u32(sim.timeMeta.w + 0.5);
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.002) { continue; }
    let bp = b.posRad.xyz;
    if (bp.y - rad > waterY + 0.02 || sdPillXZ(bp.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { continue; }
    let rel = w - bp;
    let dist = length(rel);
    let zone = rad + 0.22;
    if (dist < zone) {
      let fall = pow(1.0 - dist / zone, 1.4) * abs(b.colorB.w);
      let ang = time * 1.4 + f32(bi) * 2.1;
      let out = rel / max(dist, 0.02);
      // Organic radial effervescent plume + gentle downward/wandering convection (no artificial pinwheel swirl!)
      let drift = vec3f(cos(ang) * 0.36, -0.52 + 0.28 * sin(time * 1.8 + f32(bi)), sin(ang) * 0.36);
      v += (out * 0.62 + drift) * (fall * 2.15 * dt);
    }
  }

  // E. Responsive interactive hand swirl/slosh when dragging inside the bath!
  if (sim.handPos.w > 0.5) {
    let dH = length(w - sim.handPos.xyz);
    if (dH < 0.28) {
      let fall = pow(1.0 - dH / 0.28, 1.35);
      v += sim.handVel.xyz * (fall * 12.0 * dt);
    }
  }

  let spd = length(v);
  if (spd > 3.2) {
    v *= 3.2 / spd;
  }

  velDst[idx] = vec4f(v, 1.0);
}

// -----------------------------------------------------------------------------
// 2. Divergence
// -----------------------------------------------------------------------------
@compute @workgroup_size(4, 4, 4)
fn compute_divergence(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NY || gid.z >= NZ) { return; }
  let idx = gridIdx(gid.x, gid.y, gid.z);
  let w = cellToWorld(vec3f(gid) + vec3f(0.5));
  if (!isFluidCell(w) || w.y > sim.waterMeta.x + 0.02 || sim.waterMeta.x <= EMPTY_FLUSH_Y) {
    divBuf[idx] = 0.0;
    return;
  }

  let c = vec3i(gid);
  let vL = velSrc[gridIdx(clampCell(c + vec3i(-1, 0, 0)).x, gid.y, gid.z)];
  let vR = velSrc[gridIdx(clampCell(c + vec3i( 1, 0, 0)).x, gid.y, gid.z)];
  let vD = velSrc[gridIdx(gid.x, clampCell(c + vec3i(0, -1, 0)).y, gid.z)];
  let vU = velSrc[gridIdx(gid.x, clampCell(c + vec3i(0,  1, 0)).y, gid.z)];
  let vB = velSrc[gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0, -1)).z)];
  let vF = velSrc[gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0,  1)).z)];

  let uL = select(0.0, vL.x, vL.w > 0.5);
  let uR = select(0.0, vR.x, vR.w > 0.5);
  let uD = select(0.0, vD.y, vD.w > 0.5);
  let uU = select(0.0, vU.y, vU.w > 0.5);
  let uB = select(0.0, vB.z, vB.w > 0.5);
  let uF = select(0.0, vF.z, vF.w > 0.5);

  divBuf[idx] = 0.5 * ((uR - uL) + (uU - uD) + (uF - uB));
}

// -----------------------------------------------------------------------------
// 3. Jacobi Pressure Projection
// -----------------------------------------------------------------------------
@compute @workgroup_size(4, 4, 4)
fn jacobi_pressure(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NY || gid.z >= NZ) { return; }
  let idx = gridIdx(gid.x, gid.y, gid.z);
  let w = cellToWorld(vec3f(gid) + vec3f(0.5));
  if (!isFluidCell(w) || w.y > sim.waterMeta.x + 0.02 || sim.waterMeta.x <= EMPTY_FLUSH_Y) {
    pressDst[idx] = 0.0;
    return;
  }

  let c = vec3i(gid);
  let pC = pressSrc[idx];

  let iL = gridIdx(clampCell(c + vec3i(-1, 0, 0)).x, gid.y, gid.z);
  let iR = gridIdx(clampCell(c + vec3i( 1, 0, 0)).x, gid.y, gid.z);
  let iD = gridIdx(gid.x, clampCell(c + vec3i(0, -1, 0)).y, gid.z);
  let iU = gridIdx(gid.x, clampCell(c + vec3i(0,  1, 0)).y, gid.z);
  let iB = gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0, -1)).z);
  let iF = gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0,  1)).z);

  let pL = select(pC, pressSrc[iL], velSrc[iL].w > 0.5);
  let pR = select(pC, pressSrc[iR], velSrc[iR].w > 0.5);
  let pD = select(pC, pressSrc[iD], velSrc[iD].w > 0.5);
  let pU = select(0.0, pressSrc[iU], velSrc[iU].w > 0.5);
  let pB = select(pC, pressSrc[iB], velSrc[iB].w > 0.5);
  let pF = select(pC, pressSrc[iF], velSrc[iF].w > 0.5);

  pressDst[idx] = (pL + pR + pD + pU + pB + pF - divBuf[idx]) * (1.0 / 6.0);
}

// -----------------------------------------------------------------------------
// 4. Subtract Pressure Gradient
// -----------------------------------------------------------------------------
@compute @workgroup_size(4, 4, 4)
fn project_velocity(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NY || gid.z >= NZ) { return; }
  let idx = gridIdx(gid.x, gid.y, gid.z);
  let vIn = velSrc[idx];
  if (vIn.w < 0.5) {
    velDst[idx] = vec4f(0.0);
    return;
  }

  let c = vec3i(gid);
  let pC = pressSrc[idx];
  let iL = gridIdx(clampCell(c + vec3i(-1, 0, 0)).x, gid.y, gid.z);
  let iR = gridIdx(clampCell(c + vec3i( 1, 0, 0)).x, gid.y, gid.z);
  let iD = gridIdx(gid.x, clampCell(c + vec3i(0, -1, 0)).y, gid.z);
  let iU = gridIdx(gid.x, clampCell(c + vec3i(0,  1, 0)).y, gid.z);
  let iB = gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0, -1)).z);
  let iF = gridIdx(gid.x, gid.y, clampCell(c + vec3i(0, 0,  1)).z);

  let pL = select(pC, pressSrc[iL], velSrc[iL].w > 0.5);
  let pR = select(pC, pressSrc[iR], velSrc[iR].w > 0.5);
  let pD = select(pC, pressSrc[iD], velSrc[iD].w > 0.5);
  let pU = select(0.0, pressSrc[iU], velSrc[iU].w > 0.5);
  let pB = select(pC, pressSrc[iB], velSrc[iB].w > 0.5);
  let pF = select(pC, pressSrc[iF], velSrc[iF].w > 0.5);

  let grad = 0.5 * vec3f(pR - pL, pU - pD, pF - pB);
  velDst[idx] = vec4f(vIn.xyz - grad, 1.0);
}

// -----------------------------------------------------------------------------
// 5. Advect 3D Dye + Bath Bomb Dissolution Plumes + Fresh Tap Dilution + Drain Flush
// -----------------------------------------------------------------------------
@compute @workgroup_size(4, 4, 4)
fn advect_dye(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NY || gid.z >= NZ) { return; }
  let idx = gridIdx(gid.x, gid.y, gid.z);
  let cf = vec3f(gid) + vec3f(0.5);
  let w = cellToWorld(cf);
  let waterY = sim.waterMeta.x;
  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);

  if (!isFluidCell(w) || w.y > waterY + 0.02 || waterY <= EMPTY_FLUSH_Y) {
    dyeDst[idx] = vec4f(0.0);
    return;
  }

  let v0 = velSrc[idx].xyz;
  let midW = w - v0 * (0.5 * dt);
  let vMid = sampleVel(worldToCell(midW));
  let backW = w - vMid * dt;
  var d = sampleDye(worldToCell(backW));

  let tapOn = sim.waterMeta.y;
  let drainOn = sim.waterMeta.z;
  let time = sim.timeMeta.x;

  // Fresh clear water pouring vertically from the ceiling supply pipe dilutes dye cleanly as tub fills
  if (tapOn > 0.05) {
    let impact = vec3f(TAP_SPOUT_POS.x, min(waterY - 0.02, 0.66), TAP_SPOUT_POS.z);
    let dTap = length(w - impact);
    if (dTap < 0.26) {
      let clearMask = pow(1.0 - dTap / 0.26, 1.4) * tapOn;
      d *= exp(-3.8 * clearMask * dt);
    }
    // Gentle fresh-water dilution across the basin while refilling!
    d *= exp(-0.14 * tapOn * dt);
  }

  if (drainOn > 0.05) {
    let dDrain = length(w - DRAIN_POS);
    if (dDrain < 0.055) {
      // Only sink right inside the open drain hole so vivid left-side bath colors flow intact into the spiral tube!
      d *= exp(-0.55 * drainOn * dt);
    }
    let shallowFlush = smoothstep(EMPTY_FLUSH_Y + 0.032, EMPTY_FLUSH_Y, waterY);
    d *= exp(-(0.06 + 5.5 * shallowFlush) * drainOn * dt);
  }

  // Bath bomb dissolution -> swirling 3-color pigment plumes (only for bombs inside the tub!)
  let nBombs = u32(sim.timeMeta.w + 0.5);
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.003) { continue; }
    let bp = b.posRad.xyz;
    if (bp.y - rad > waterY + 0.01 || sdPillXZ(bp.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { continue; }

    let rel = w - bp;
    let dist = length(rel);
    let shell = rad + 0.072;
    if (dist < shell) {
      // Sample the EXACT color on the 3D tumbling bath bomb surface facing this underwater point!
      let contactRel = (rel / max(dist, 0.001)) * rad;
      let contactY = bp.y + contactRel.y;
      if (contactY <= waterY + 0.02) {
        let turb = valueNoise3(w * 12.0 + vec3f(time * 1.1, -time * 1.5, f32(bi) * 5.7));
        let col = evalBombColorSrgb(b, bi, contactRel);

        let fall = smoothstep(shell, max(0.0, rad - 0.02), dist);
        let isFoam = b.colorB.w < 0.0;
        let fRate = abs(b.colorB.w);
        // Foam bombs release only a delicate silky pearl tint underwater so vivid colors beneath stay clear!
        let dyeGain = select(6.2, 1.15, isFoam);
        let inject = fall * fRate * (1.2 + 1.1 * turb) * dyeGain * dt;

        let newDens = min(3.2, d.a + inject);
        let newRgb = d.rgb + col * inject;
        if (newDens > 2.4) {
          let s = 2.4 / newDens;
          d = vec4f(newRgb * s, 2.4);
        } else {
          d = vec4f(newRgb, newDens);
        }
      }
    }
  }

  d *= exp(-0.008 * dt);
  dyeDst[idx] = d;
}

// -----------------------------------------------------------------------------
// 5b. High-Res 256 x 128 Marbled Surface Pigment & Creamy Froth Advection
// -----------------------------------------------------------------------------
@compute @workgroup_size(8, 8)
fn advect_surf_dye(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= SNX || gid.y >= SNZ) { return; }
  let x = gid.x;
  let z = gid.y;
  let idx = surfIdx(x, z);

  let wx = BMIN.x + ((f32(x) + 0.5) / f32(SNX)) * BSIZE.x;
  let wz = BMIN.z + ((f32(z) + 0.5) / f32(SNZ)) * BSIZE.z;
  let waterY = sim.waterMeta.x;
  let dPill = sdPillXZ(vec2f(wx, wz), TUB_HALF_SEG, TUB_INNER_R - 0.004);

  if (dPill > 0.0 || waterY <= EMPTY_FLUSH_Y) {
    surfDyeDst[idx] = vec4f(0.0);
    return;
  }

  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);
  let time = sim.timeMeta.x;
  let sampleY = max(0.08, waterY - 0.028);

  let nBombs = u32(sim.timeMeta.w + 0.5);
  var surfPush = vec2f(0.0);
  if (sim.waterMeta.z > 0.05) {
    // Pull surface marbling & foam smoothly toward the open drain across the whole tub!
    let toDr = DRAIN_POS.xz - vec2f(wx, wz);
    let drLen = max(length(toDr), 0.04);
    let pullStr = (0.28 + 0.72 * smoothstep(1.6, 0.10, drLen)) * sim.waterMeta.z;
    surfPush += (toDr / drLen) * pullStr * 0.55;
  }
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.004 || abs(b.posRad.y - waterY) > rad + 0.10 || sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { continue; }
    let rel = vec2f(wx - b.posRad.x, wz - b.posRad.z);
    let dist = length(rel);
    let isFoam = b.colorB.w < 0.0;
    let pushR = select(0.42, 0.62, isFoam);
    if (dist > 0.005 && dist < pushR) {
      let fall = pow(1.0 - dist / pushR, 1.5) * abs(b.colorB.w);
      surfPush += (rel / dist) * (fall * select(0.34, 0.52, isFoam));
    }
  }

  let v0 = sampleVel(worldToCell(vec3f(wx, sampleY, wz))).xz + surfPush;
  let midXZ = vec2f(wx, wz) - v0 * (0.5 * dt);
  let vMid = sampleVel(worldToCell(vec3f(midXZ.x, sampleY, midXZ.y))).xz + surfPush;
  let backXZ = vec2f(wx, wz) - vMid * dt;
  var sd = sampleSurfDye(worldToSurf(backXZ));

  // Gentle pillowy 3D foam mound spreading (for sd.a > 1.0) so foam billows smoothly into cozy clouds!
  let xL = select(x - 1u, x, x == 0u);
  let xR = select(x + 1u, x, x >= SNX - 1u);
  let zD = select(z - 1u, z, z == 0u);
  let zU = select(z + 1u, z, z >= SNZ - 1u);
  let nL = surfDyeSrc[surfIdx(xL, z)];
  let nR = surfDyeSrc[surfIdx(xR, z)];
  let nD = surfDyeSrc[surfIdx(x, zD)];
  let nU = surfDyeSrc[surfIdx(x, zU)];
  let maxN = max(max(nL.a, nR.a), max(nD.a, nU.a));
  if (maxN > 1.04 || sd.a > 1.04) {
    let avgN = (nL + nR + nD + nU) * 0.25;
    // Diffuse excess foam pile smoothly outward so lush Cloud Foam billows all the way to & over the rim!
    let spreadK = clamp(4.2 * dt, 0.0, 0.18);
    let foamExcess = max(0.0, avgN.a - 1.0);
    let curExcess = max(0.0, sd.a - 1.0);
    if (foamExcess > curExcess) {
      let addH = (foamExcess - curExcess) * spreadK * 1.65;
      let avgCol = avgN.rgb / max(avgN.a, 0.001);
      let prevCol = select(avgCol, sd.rgb / max(sd.a, 0.001), sd.a > 0.005);
      let newA = min(4.2, sd.a + addH);
      let mixCol = mix(prevCol, avgCol, clamp(addH / max(newA, 0.01) * 2.0, 0.0, 0.85));
      sd = vec4f(mixCol * newA, newA);
    }
  }

  // Vertical tap plunges fresh clear water & whips up extra fluffy foam if foam is already present!
  if (sim.waterMeta.y > 0.05) {
    let dTap = length(vec2f(wx, wz) - TAP_SPOUT_POS.xz);
    if (dTap < 0.19) {
      let clearT = pow(1.0 - dTap / 0.19, 1.4) * sim.waterMeta.y;
      if (sd.a <= 1.05) {
        sd *= exp(-3.8 * clearT * dt);
      } else {
        // Running water whips up fluffy bubble foam even more!
        let whip = clearT * 0.45 * dt;
        let newA = min(3.2, sd.a + whip);
        sd = vec4f((sd.rgb / max(sd.a, 0.001)) * newA, newA);
      }
      if (dTap < 0.075) {
        let foamRing = smoothstep(0.075, 0.015, dTap) * sim.waterMeta.y;
        let fNoise = 0.55 + 0.45 * valueNoise3(vec3f(wx * 42.0, time * 5.0, wz * 42.0));
        let addF = foamRing * fNoise * 1.4 * dt;
        let capA = max(1.0, sd.a);
        let newA = min(capA, sd.a + addF);
        sd = vec4f(sd.rgb + vec3f(0.98, 0.99, 1.0) * (newA - sd.a), newA);
      }
    }
    // Gently dilute old thin surface marbling as fresh water fills in (while keeping 3D bubble clouds buoyant!)
    if (sd.a <= 1.05) {
      sd *= exp(-0.16 * sim.waterMeta.y * dt);
    }
  }

  if (sim.waterMeta.z > 0.05) {
    let dDr = length(vec2f(wx - DRAIN_POS.x, wz - DRAIN_POS.z));
    if (dDr < 0.075) {
      sd *= exp(-1.2 * sim.waterMeta.z * dt);
    }
    let shallowFlush = smoothstep(EMPTY_FLUSH_Y + 0.034, EMPTY_FLUSH_Y, waterY);
    sd *= exp(-(0.08 + 6.0 * shallowFlush) * sim.waterMeta.z * dt);
  }

  // Bath bombs paint marbled ribbons (a <= 1.0); Cloud Foam bombs (fizzRate < 0) billow thick 3D foam (a up to 3.2)!
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.004) { continue; }
    if (abs(b.posRad.y - waterY) > rad + 0.12 || sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { continue; }

    let rel = vec2f(wx - b.posRad.x, wz - b.posRad.z);
    let dist = length(rel);
    let isFoam = b.colorB.w < 0.0;
    let fRate = abs(b.colorB.w);

    if (isFoam) {
      let outerF = rad + 0.28;
      if (dist < outerF) {
        let puffN = 0.65 + 0.35 * valueNoise3(vec3f(wx * 14.0, time * 1.8, wz * 14.0));
        let ring = smoothstep(outerF, max(0.0, rad * 0.35), dist);
        let addFoam = ring * fRate * puffN * 6.8 * dt;
        let prevCol = select(vec3f(0.98, 0.99, 1.0), sd.rgb / max(sd.a, 0.001), sd.a > 0.02);
        // Keep cloud foam snowy warm-white while letting existing bath colors softly kiss it!
        let snowCol = mix(vec3f(0.99, 0.99, 1.0), b.colorB.rgb, 0.10);
        let newA = min(4.2, sd.a + addFoam);
        let blended = mix(prevCol, snowCol, clamp(addFoam / max(newA, 0.15) * 1.45, 0.0, 0.88));
        sd = vec4f(blended * newA, newA);
      }
      continue;
    }

    let outer = rad + 0.088;
    if (dist < outer) {
      // Exact 3D point on the tumbling bath bomb touching the waterline on the side facing (wx, wz) — NO fake spirals!
      let dy = clamp(waterY - b.posRad.y, -rad * 0.96, rad * 0.96);
      let rRing = sqrt(max(0.0001, rad * rad - dy * dy));
      let dirXZ = rel / max(dist, 0.001);
      let contactRel = vec3f(dirXZ.x * rRing, dy, dirXZ.y * rRing);

      // Soft fizz effervescence right along the dissolving waterline edge
      let microN = valueNoise3(vec3f(wx * 26.0, time * 1.4, wz * 26.0));
      let ballCol = evalBombColorSrgb(b, bi, contactRel);
      let fizzLighten = smoothstep(0.62, 0.94, microN) * 0.24;
      let col = mix(ballCol, vec3f(0.98, 0.98, 0.99), fizzLighten);

      let ring = smoothstep(outer, max(0.0, rad - 0.015), dist);
      let amt = clamp(ring * fRate * (0.78 + 0.44 * microN) * 6.2 * dt, 0.0, 0.85);
      let prevCol = select(col, sd.rgb / max(sd.a, 0.001), sd.a > 0.003);
      // Preserve thick 3D foam height (> 1.0) while gently tinting it with pastel bath colors!
      let newA = select(min(1.0, sd.a + amt), sd.a, sd.a > 1.0);
      let tintStrength = select(clamp(amt / max(newA, 0.004) * 1.55, 0.0, 1.0), clamp(amt * 0.45, 0.0, 0.35), sd.a > 1.0);
      let blended = mix(prevCol, col, tintStrength);
      sd = vec4f(blended * newA, newA);
    }
  }

  // Gentle natural decay: thin marbling fades very slowly, 3D foam clouds linger luxuriously!
  if (sd.a > 1.0) {
    let nextA = max(1.0, sd.a - 0.012 * dt);
    sd = vec4f((sd.rgb / max(sd.a, 0.001)) * nextA, nextA);
  } else {
    sd *= exp(-0.016 * dt);
  }
  surfDyeDst[idx] = sd;
}

// -----------------------------------------------------------------------------
// 6. 2D Water Surface Heightfield Ripples & Slosh Waves (128 x 64)
// -----------------------------------------------------------------------------
@compute @workgroup_size(8, 8)
fn step_waves(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= NX || gid.y >= NZ) { return; }
  let x = gid.x;
  let z = gid.y;
  let idx = waveIdx(x, z);

  let wx = BMIN.x + ((f32(x) + 0.5) / f32(NX)) * BSIZE.x;
  let wz = BMIN.z + ((f32(z) + 0.5) / f32(NZ)) * BSIZE.z;
  let waterY = sim.waterMeta.x;
  let dPill = sdPillXZ(vec2f(wx, wz), TUB_HALF_SEG, TUB_INNER_R - 0.006);

  if (dPill > 0.0 || waterY <= EMPTY_FLUSH_Y) {
    waveDst[idx] = vec2f(0.0);
    return;
  }

  let cur = waveSrc[idx];
  var h = cur.x;
  var vh = cur.y;

  let xL = select(x - 1u, x, x == 0u);
  let xR = select(x + 1u, x, x >= NX - 1u);
  let zD = select(z - 1u, z, z == 0u);
  let zU = select(z + 1u, z, z >= NZ - 1u);

  let lap = (waveSrc[waveIdx(xL, z)].x + waveSrc[waveIdx(xR, z)].x
           + waveSrc[waveIdx(x, zD)].x + waveSrc[waveIdx(x, zU)].x) * 0.25 - h;

  let dt = clamp(sim.waterMeta.w, 0.004, 0.02);
  let time = sim.timeMeta.x;

  vh += lap * 50.0 * dt;
  vh *= exp(-1.55 * dt);

  // Vertical tap splash ripples right at TAP_SPOUT_POS.xz
  if (sim.waterMeta.y > 0.05) {
    let dTap = length(vec2f(wx, wz) - TAP_SPOUT_POS.xz);
    if (dTap < 0.085) {
      let pulse = sin(time * 24.0) * 0.6 + sin(time * 37.0 + dTap * 30.0) * 0.4;
      vh += (1.0 - dTap / 0.085) * pulse * sim.waterMeta.y * 0.85 * dt;
    }
  }

  // Drain vortex dimple
  if (sim.waterMeta.z > 0.05) {
    let dDr = length(vec2f(wx - DRAIN_POS.x, wz - DRAIN_POS.z));
    if (dDr < 0.16) {
      let dip = pow(1.0 - dDr / 0.16, 2.0);
      h = mix(h, -0.022 * dip * sim.waterMeta.z, 3.5 * dt);
    }
  }

  // Splash impact when a new bath bomb plops in
  if (sim.handVel.w > 0.5) {
    let dSp = length(vec2f(wx - sim.splashPos.x, wz - sim.splashPos.z));
    let sr = max(0.06, sim.splashPos.w);
    if (dSp < sr) {
      vh -= pow(1.0 - dSp / sr, 1.5) * 1.65;
    }
  }

  // Bath bomb fizzing micro-ripples
  let nBombs = u32(sim.timeMeta.w + 0.5);
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.004 || sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { continue; }
    if (abs(b.posRad.y - waterY) < rad + 0.08) {
      let dB = length(vec2f(wx - b.posRad.x, wz - b.posRad.z));
      if (dB < rad + 0.04) {
        let fizz = sin(time * 19.0 + f32(bi) * 4.3 + dB * 45.0);
        vh += (1.0 - dB / (rad + 0.04)) * fizz * 0.18 * abs(b.colorB.w) * dt;
      }
    }
  }

  // Strong directional hand slosh wake (builds real bow-wave crest ahead of hand & trough behind!)
  if (sim.handPos.w > 0.5) {
    let relH = vec2f(wx - sim.handPos.x, wz - sim.handPos.z);
    let dH = length(relH);
    let hSpd = length(sim.handVel.xz);
    if (dH < 0.18 && hSpd > 0.02) {
      let fall = 1.0 - dH / 0.18;
      let moveDir = sim.handVel.xz / max(hSpd, 0.001);
      let ahead = dot(relH, moveDir) / max(dH, 0.02);
      // Pushes water up ahead of the hand and carves a trough behind!
      vh += fall * (ahead * 1.55 - 0.35) * min(3.0, hSpd) * 6.5 * dt;
    }
  }

  h += vh * dt;
  h = clamp(h, -0.095, 0.095);
  h *= smoothstep(0.004, -0.024, dPill);
  waveDst[idx] = vec2f(h, vh);
}

// Studio wet-room floor topography: subtle organic micro-relief + gentle slope (golvfall) toward the floor drain!
fn floorTopo(xz: vec2f) -> f32 {
  let micro = valueNoise3(vec3f(xz.x * 2.4, 1.7, xz.y * 2.4)) * 0.080
            + valueNoise3(vec3f(xz.x * 5.8, 4.1, xz.y * 5.8)) * 0.032;
  let dDrain = length(xz - FLOOR_DRAIN_POS);
  let slope = smoothstep(0.06, 2.25, dDrain) * 0.28 - smoothstep(0.42, 0.04, dDrain) * 0.15;
  return micro + slope;
}

// -----------------------------------------------------------------------------
// 6b. 2D Studio Floor Puddle Overflow Simulation (128 x 128)
//     Organic shallow-water spreading with wet-room fall into the floor drain (golvbrunn)!
// -----------------------------------------------------------------------------
@compute @workgroup_size(8, 8)
fn step_puddle(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= PNX || gid.y >= PNZ) { return; }
  let x = gid.x;
  let z = gid.y;
  let idx = puddleIdx(x, z);

  let wx = PMIN.x + ((f32(x) + 0.5) / f32(PNX)) * PSIZE.x;
  let wz = PMIN.y + ((f32(z) + 0.5) / f32(PNZ)) * PSIZE.y;
  let xz = vec2f(wx, wz);

  let dOuter = sdPillXZ(xz, TUB_HALF_SEG, TUB_OUTER_R);
  // Only strictly under the flat floor contact pad (inset by rounded lower bowl fillet!) stays dry
  let padLimit = -0.22;
  if (dOuter < padLimit) {
    puddleDst[idx] = vec4f(0.0);
    return;
  }

  let cur = puddleSrc[idx];
  let xL = select(x - 1u, x, x == 0u);
  let xR = select(x + 1u, x, x >= PNX - 1u);
  let zD = select(z - 1u, z, z == 0u);
  let zU = select(z + 1u, z, z >= PNZ - 1u);

  let pL = puddleSrc[puddleIdx(xL, z)];
  let pR = puddleSrc[puddleIdx(xR, z)];
  let pD = puddleSrc[puddleIdx(x, zD)];
  let pU = puddleSrc[puddleIdx(x, zU)];

  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);
  let time = sim.timeMeta.x;

  let eW = PSIZE.x / f32(PNX);
  let eZ = PSIZE.y / f32(PNZ);
  let h0 = floorTopo(xz);
  let hL = floorTopo(vec2f(wx - eW, wz));
  let hR = floorTopo(vec2f(wx + eW, wz));
  let hD = floorTopo(vec2f(wx, wz - eZ));
  let hU = floorTopo(vec2f(wx, wz + eZ));

  // Separate flat floor water depth (0..1) from overflowed 3D pure-white foam mounds (> 1.0)!
  let wCur = min(cur.a, 1.0);
  let wL = min(pL.a, 1.0);
  let wR = min(pR.a, 1.0);
  let wD = min(pD.a, 1.0);
  let wU = min(pU.a, 1.0);

  // Capillary surface tension holds delicate splashes, while deeper floods stream cleanly down the golvfall to the drain!
  let sMin = 0.058;
  let fL = max(0.0, (wL + hL) - (wCur + h0) - 0.004) * smoothstep(sMin * 0.55, sMin * 1.40, wL);
  let fR = max(0.0, (wR + hR) - (wCur + h0) - 0.004) * smoothstep(sMin * 0.55, sMin * 1.40, wR);
  let fD = max(0.0, (wD + hD) - (wCur + h0) - 0.004) * smoothstep(sMin * 0.55, sMin * 1.40, wD);
  let fU = max(0.0, (wU + hU) - (wCur + h0) - 0.004) * smoothstep(sMin * 0.55, sMin * 1.40, wU);

  let oL = select(0.0, max(0.0, (wCur + h0) - (wL + hL) - 0.004), sdPillXZ(vec2f(wx - eW, wz), TUB_HALF_SEG, TUB_OUTER_R) >= padLimit) * smoothstep(sMin * 0.55, sMin * 1.40, wCur);
  let oR = select(0.0, max(0.0, (wCur + h0) - (wR + hR) - 0.004), sdPillXZ(vec2f(wx + eW, wz), TUB_HALF_SEG, TUB_OUTER_R) >= padLimit) * smoothstep(sMin * 0.55, sMin * 1.40, wCur);
  let oD = select(0.0, max(0.0, (wCur + h0) - (wD + hD) - 0.004), sdPillXZ(vec2f(wx, wz - eZ), TUB_HALF_SEG, TUB_OUTER_R) >= padLimit) * smoothstep(sMin * 0.55, sMin * 1.40, wCur);
  let oU = select(0.0, max(0.0, (wCur + h0) - (wU + hU) - 0.004), sdPillXZ(vec2f(wx, wz + eZ), TUB_HALF_SEG, TUB_OUTER_R) >= padLimit) * smoothstep(sMin * 0.55, sMin * 1.40, wCur);

  let spreadRate = clamp(5.4 * dt, 0.0, 0.18);
  let inDepth = (fL + fR + fD + fU) * spreadRate;
  let outDepth = min(wCur * 0.80, (oL + oR + oD + oU) * spreadRate);

  let cL = pL.rgb / max(pL.a, 0.001);
  let cR = pR.rgb / max(pR.a, 0.001);
  let cD = pD.rgb / max(pD.a, 0.001);
  let cU = pU.rgb / max(pU.a, 0.001);
  let cCur = cur.rgb / max(cur.a, 0.001);

  let inRgb = (cL * fL + cR * fR + cD * fD + cU * fU) * spreadRate;
  var nextA = max(0.0, wCur - outDepth + inDepth);
  var nextRgb = max(vec3f(0.0), cCur * (wCur - outDepth) + inRgb);

  // Pillowy pure-white 3D foam spreading on the studio floor (encoded in puddle.a > 1.0)!
  let fCur = max(0.0, cur.a - 1.0);
  let avgNF = (max(0.0, pL.a - 1.0) + max(0.0, pR.a - 1.0) + max(0.0, pD.a - 1.0) + max(0.0, pU.a - 1.0)) * 0.25;
  var nextFoam = fCur;
  if (avgNF > fCur) {
    nextFoam = min(2.2, fCur + (avgNF - fCur) * clamp(3.6 * dt, 0.0, 0.16) * 1.65);
  }

  // Nearest tub perimeter unit outward normal & corresponding inside-rim water point
  let spineX = clamp(wx, -TUB_HALF_SEG, TUB_HALF_SEG);
  let outVec = vec2f(wx - spineX, wz);
  let outLen = max(length(outVec), 0.001);
  let outDir = outVec / outLen;
  let rimInXZ = vec2f(spineX, 0.0) + outDir * (TUB_INNER_R - 0.075);

  let globalOverflow = sim.overflowMeta.x;
  let sloshSpill = sim.overflowMeta.w;
  let spillDir = sim.overflowMeta.yz;

  // Inject real colored bathwater onto the floor when overflowing or sloshing over the rim!
  if ((globalOverflow > 0.01 || sloshSpill > 0.01) && dOuter >= -0.06 && dOuter < 0.40) {
    let surfColSample = sampleSurfDye(worldToSurf(rimInXZ));
    // Also grab deeper 3D water dye near the rim so spilled puddles carry rich vivid bath colors!
    let deepSample = sampleDye(worldToCell(vec3f(rimInXZ.x, max(0.18, sim.waterMeta.x * 0.62), rimInXZ.y)));
    let clearBathTint = vec3f(0.68, 0.86, 0.94);
    var bathCol = clearBathTint;
    if (deepSample.a > 0.03) {
      bathCol = mix(bathCol, deepSample.rgb / max(deepSample.a, 0.001), clamp(deepSample.a * 0.95, 0.0, 0.92));
    }
    if (surfColSample.a > 0.03) {
      bathCol = mix(bathCol, surfColSample.rgb / max(surfColSample.a, 0.001), clamp(surfColSample.a * 1.1, 0.0, 0.85));
    }

    var inject = 0.0;

    // 1. Overfill / too-many-bombs displacement spill in organic localized streams!
    if (globalOverflow > 0.01 && dOuter < 0.19) {
      let rimBand = smoothstep(0.19, 0.0, dOuter);
      let streamRaw = valueNoise3(vec3f(outDir.x * 4.2 + time * 0.15, 2.0, outDir.y * 4.2 - time * 0.12));
      let streamMod = pow(smoothstep(0.32, 0.82, streamRaw), 1.8);
      inject += globalOverflow * rimBand * streamMod * 0.88 * dt;
    }

    // 2. Vigorous hand-slosh splash arcing out onto the studio floor on the side pushed toward!
    if (sloshSpill > 0.01) {
      let align = pow(max(0.0, dot(outDir, spillDir)), 2.8);
      let waveRim = max(0.0, sampleWaveSrc(rimInXZ));
      let splashZone = smoothstep(0.40, 0.10, dOuter) * smoothstep(-0.04, 0.05, dOuter);
      let blobN = smoothstep(0.25, 0.78, valueNoise3(vec3f(wx * 5.2, time * 1.6, wz * 5.2)));
      inject += sloshSpill * (align * 0.95 + smoothstep(0.02, 0.075, waveRim) * 0.55) * splashZone * blobN * 2.2 * dt;
    }

    if (inject > 0.0001) {
      nextA = min(1.0, nextA + inject);
      nextRgb = nextRgb + bathCol * inject;
    }
  }

  // If a bath bomb hopped onto the floor & sits in wet water, let it bleed vivid colorful swirls into the puddle!
  let nBombs = u32(sim.timeMeta.w + 0.5);
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.004) { continue; }
    if (sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_OUTER_R) > 0.0 && b.posRad.y < rad + 0.08) {
      let dB = length(xz - b.posRad.xz);
      if (dB < rad + 0.24 && nextA > 0.015) {
        let fall = smoothstep(rad + 0.24, 0.0, dB);
        let ang = atan2(wz - b.posRad.z, wx - b.posRad.x);
        let bTint = mix(b.colorA.rgb, b.colorB.rgb, 0.5 + 0.5 * sin(ang * 2.0 + time * 1.5 + f32(bi)));
        let bleed = fall * 1.85 * dt;
        let curC = nextRgb / max(nextA, 0.001);
        nextRgb = mix(curC, bTint, clamp(bleed, 0.0, 0.75)) * nextA;
      }
    }
  }

  // Pure-white whipped foam overflowing over the rolled tub rim onto the studio floor!
  if (dOuter >= -0.05 && dOuter < 0.30) {
    let rimSurf = sampleSurfDye(worldToSurf(rimInXZ));
    let rimPile = max(0.0, rimSurf.a - 1.0);
    let rimFoamTopY = sim.waterMeta.x + rimPile * 0.044;
    let foamOver = clamp((rimFoamTopY - (TUB_TOP_Y - 0.028)) * 8.0, 0.0, 1.0);
    if (foamOver > 0.01) {
      let rimBand = smoothstep(0.30, 0.0, dOuter);
      let lobeRaw = valueNoise3(vec3f(outDir.x * 4.8 + time * 0.06, 3.1, outDir.y * 4.8 - time * 0.05));
      let lobe = smoothstep(0.24, 0.78, lobeRaw);
      nextFoam = min(2.2, nextFoam + foamOver * rimBand * (0.35 + 0.65 * lobe) * 1.85 * dt);
    }
  }

  // Floor drain (golvbrunn) actively swallows spilled floor water & melts foam reaching the grate!
  let dFloorDrain = length(xz - FLOOR_DRAIN_POS);
  if (dFloorDrain < FLOOR_DRAIN_R * 1.55) {
    let sink = smoothstep(FLOOR_DRAIN_R * 1.55, FLOOR_DRAIN_R * 0.35, dFloorDrain) * 9.5;
    let drainK = exp(-sink * dt);
    nextA *= drainK;
    nextRgb *= drainK;
    nextFoam *= exp(-sink * 0.55 * dt);
  }
  // Gentle continuous floor runoff / dry-off & foam melt when not actively overflowing
  let runoffRate = select(0.032, 0.010, globalOverflow > 0.02 || sloshSpill > 0.02)
                 + max(0.0, nextA - 0.24) * 0.28;
  let runoffK = exp(-runoffRate * dt);
  nextA *= runoffK;
  nextRgb *= runoffK;
  nextFoam = max(0.0, nextFoam - 0.022 * dt);

  // Keep floor puddle edges cleanly bounded inside PMIN..PMAX
  let edgeFade = smoothstep(0.0, 0.18, min(min(wx - PMIN.x, PMAX.x - wx), min(wz - PMIN.y, PMAX.y - wz)));
  nextA *= edgeFade;
  nextRgb *= edgeFade;
  nextFoam *= edgeFade;

  // Keep normalized color intensity bounded
  let maxRgb = max(nextRgb.r, max(nextRgb.g, nextRgb.b));
  if (maxRgb > nextA * 1.15 && maxRgb > 0.001) {
    nextRgb *= (nextA * 1.15) / maxRgb;
  }

  if (nextFoam > 0.002) {
    let outA = 1.0 + nextFoam;
    puddleDst[idx] = vec4f(vec3f(0.96, 0.98, 1.0) * outA, outA);
  } else {
    puddleDst[idx] = vec4f(nextRgb, clamp(nextA, 0.0, 1.0));
  }
}

// -----------------------------------------------------------------------------
// 6c. 1D Colored Liquid Advection Along the Clear Spiral Drain Tube (512 segments)
//     Draws live bathwater color from the left drain column & sends crisp color bands through the loops!
// -----------------------------------------------------------------------------
@compute @workgroup_size(64)
fn step_drain_tube(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= TUBE_FLUID_N) { return; }

  let waterY = sim.waterMeta.x;
  let drainOn = sim.waterMeta.z;
  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);
  let time = sim.timeMeta.x;

  let hasWater = waterY > TUB_FLOOR_THICK + 0.014;
  // Lively spiral flow (~1.1s across both visible loops) so distinct pink / blue / pink bands visibly race through the loops!
  var flowSpeed = 0.28;
  if (drainOn > 0.05) {
    flowSpeed = select(0.30, 0.44 + 0.22 * smoothstep(0.08, 0.56, waterY), hasWater) * drainOn;
  }

  let backPos = f32(idx) - flowSpeed * f32(TUBE_FLUID_N) * dt;
  var outVal = vec4f(0.0);

  if (backPos < 0.0) {
    // Inlet directly beneath the drain plug — faithfully captures the live color on the LEFT side of the bathtub!
    if (drainOn > 0.05 && hasWater) {
      let yBot = TUB_FLOOR_THICK + 0.030;
      let yTop = max(yBot, waterY - 0.022);
      let yMid = mix(yBot, yTop, 0.52);

      // Probe sweeps tightly around the left-side drain vortex (x ~ -0.78..-0.40, z ~ -0.18..+0.18)
      // so adjacent colored streams on the left of the tub enter in crisp alternating bands (pink -> blue -> pink)!
      let swirlAng = time * 2.55;
      let rOrb = 0.10 + 0.07 * sin(time * 1.15);
      let intakeXZ = DRAIN_POS.xz + vec2f(cos(swirlAng) * rOrb + 0.04, sin(swirlAng) * rOrb);

      // Sample the full vertical column right at the moving intake streamline + surface marbling directly above it
      let dBot = sampleDye(worldToCell(vec3f(intakeXZ.x, yBot, intakeXZ.y)));
      let dMid = sampleDye(worldToCell(vec3f(intakeXZ.x, yMid, intakeXZ.y)));
      let dTop = sampleDye(worldToCell(vec3f(intakeXZ.x, yTop, intakeXZ.y)));

      let volRgb = dBot.rgb * 1.0 + dMid.rgb * 1.5 + dTop.rgb * 1.7;
      let volA   = dBot.a   * 1.0 + dMid.a   * 1.5 + dTop.a   * 1.7;

      let s1 = sampleSurfDye(worldToSurf(intakeXZ));
      let s1C = min(s1.a, 1.0);
      let s1Rgb = (s1.rgb / max(s1.a, 0.001)) * s1C;
      // Weight colored marbling strongly, white foam lightly so vibrant underwater hues shine cleanly
      let s1W = select(1.45, 0.20, s1.a > 1.15);
      let surfRgb = s1Rgb * s1W;
      let surfA   = s1C   * s1W;

      var totalRgb = volRgb + surfRgb;
      var totalA   = volA   + surfA;

      // Fallback neighbor check on the left half of the tub if the exact throat streamline momentarily hits a clear gap
      // while vibrant colored bathwater sits right beside the drain!
      if (totalA < 0.045) {
        let nearXZ = DRAIN_POS.xz + vec2f(0.16, sin(swirlAng * 0.8) * 0.14);
        let dNear = sampleDye(worldToCell(vec3f(nearXZ.x, yMid, nearXZ.y)))
                  + sampleDye(worldToCell(vec3f(nearXZ.x, yTop, nearXZ.y)));
        let sNear = sampleSurfDye(worldToSurf(nearXZ));
        let sNC = min(sNear.a, 1.0);
        let sNW = select(0.95, 0.15, sNear.a > 1.15);
        totalRgb += dNear.rgb * 0.75 + (sNear.rgb / max(sNear.a, 0.001)) * (sNC * sNW);
        totalA   += dNear.a   * 0.75 + sNC * sNW;
      }

      let clearWater = vec3f(0.62, 0.88, 0.96);
      var col = clearWater;
      if (totalA > 0.010) {
        let normCol = totalRgb / max(totalA, 0.001);
        let pigmentMix = smoothstep(0.010, 0.095, totalA);
        col = mix(clearWater, normCol, pigmentMix);
      }

      // Organic gurgling air pockets when water gets very low
      let gurgle = 0.88 + 0.12 * sin(time * 13.0) * cos(time * 7.3);
      let shallowAir = smoothstep(0.072, 0.13, waterY);
      let fill = clamp(drainOn * mix(0.45, 1.0, shallowAir) * gurgle, 0.0, 1.0);
      outVal = vec4f(col * fill, fill);
    } else {
      // Closed plug or empty tub -> air enters behind remaining liquid so it drains away cleanly!
      outVal = vec4f(0.0);
    }
  } else {
    // Clamped Catmull-Rom cubic advection preserves razor-crisp pink / blue / pink color bands along both spiral loops!
    let i1 = u32(clamp(floor(backPos), 0.0, f32(TUBE_FLUID_N - 1u)));
    let i0 = select(i1 - 1u, 0u, i1 == 0u);
    let i2 = min(i1 + 1u, TUBE_FLUID_N - 1u);
    let i3 = min(i1 + 2u, TUBE_FLUID_N - 1u);
    let f = fract(backPos);
    let f2 = f * f;
    let f3 = f2 * f;
    let p0 = tubeFluidSrc[i0];
    let p1 = tubeFluidSrc[i1];
    let p2 = tubeFluidSrc[i2];
    let p3 = tubeFluidSrc[i3];
    let cr = 0.5 * (
      (2.0 * p1)
      + (-p0 + p2) * f
      + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2
      + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f3
    );
    outVal = clamp(cr, min(p1, p2), max(p1, p2));
  }

  tubeFluidDst[idx] = outVal;
}

// -----------------------------------------------------------------------------
// 7. Spawn Fine Micro-Splash Droplets, Overflow Spill Droplets & Pinpoint Fizz Specks
// -----------------------------------------------------------------------------
@compute @workgroup_size(64)
fn spawn_particles(@builtin(global_invocation_id) gid: vec3u) {
  let tid = gid.x;
  let frame = u32(sim.timeMeta.y);
  let waterY = sim.waterMeta.x;
  let rnd = hash33(vec3u(tid + 1u, frame * 29u + 7u, frame * 53u + 13u));

  // A. Tiny micro-splash beads & entrained air specks right at vertical tap entry (threads 0..23)
  if (tid < 24u) {
    if (sim.waterMeta.y > 0.05 && waterY > 0.08 && rnd.x < 0.38 * sim.waterMeta.y) {
      let impact = vec3f(TAP_SPOUT_POS.x, waterY, TAP_SPOUT_POS.z);
      let ang = rnd.y * 6.28318;
      let rOff = 0.012 + rnd.z * 0.022;
      let off = vec3f(cos(ang) * rOff, 0.004, sin(ang) * rOff);
      if (rnd.x < 0.18) {
        let v = vec3f(cos(ang) * (0.16 + rnd.z * 0.24), 0.28 + rnd.y * 0.40, sin(ang) * (0.16 + rnd.z * 0.24));
        spawnPart(impact + off, v, 3u, 0.0022 + rnd.z * 0.0022, 320u, vec3f(0.96, 0.99, 1.0));
      } else {
        let v = vec3f((rnd.y - 0.5) * 0.22, -0.58 - rnd.z * 0.32, (rnd.z - 0.5) * 0.22);
        spawnPart(impact + vec3f(off.x * 0.6, -0.015, off.z * 0.6), v, 1u, 0.0014 + rnd.z * 0.0014, 520u, vec3f(0.95, 0.99, 1.0));
      }
    }
    return;
  }

  // B. Bath bomb splash crown droplets on water impact (threads 24..63)
  if (tid < 64u) {
    if (sim.handVel.w > 0.5) {
      let sp = sim.splashPos.xyz;
      let a = rnd.x * 6.28318;
      let r = 0.018 + rnd.y * 0.045;
      let vel = vec3f(cos(a) * (0.32 + rnd.z * 0.52), 0.48 + rnd.y * 0.68, sin(a) * (0.32 + rnd.z * 0.52));
      spawnPart(sp + vec3f(cos(a) * r, 0.008, sin(a) * r), vel, 3u, 0.0030 + rnd.z * 0.0032, 380u, vec3f(0.96, 0.99, 1.0));
    }
    return;
  }

  // C. Overflow & slosh splash droplets arcing over the rounded jelly rim down onto the floor! (threads 64..103)
  if (tid < 104u) {
    let spillTotal = max(sim.overflowMeta.x, sim.overflowMeta.w);
    if (spillTotal > 0.03 && rnd.x < spillTotal * 0.85) {
      let spillDir = sim.overflowMeta.yz;
      let isSlosh = sim.overflowMeta.w > sim.overflowMeta.x * 0.8;
      // Pick rim angle biased toward slosh direction when sloshing, or around full pill when overfilled
      var ang = rnd.y * 6.28318;
      if (isSlosh && length(spillDir) > 0.1) {
        let baseAng = atan2(spillDir.y, spillDir.x);
        ang = baseAng + (rnd.y - 0.5) * 1.45;
      }
      let outDir = vec2f(cos(ang), sin(ang));
      // Project smoothly onto the rounded pill rim perimeter!
      let spineX = clamp(outDir.x * 0.95, -TUB_HALF_SEG, TUB_HALF_SEG);
      let rimXZ = vec2f(spineX, 0.0) + outDir * (TUB_MID_R + 0.018);
      let spawnP = vec3f(rimXZ.x, TUB_TOP_Y + 0.006, rimXZ.y);
      let outSpeed = select(0.18 + rnd.z * 0.24, 0.42 + rnd.z * 0.62, isSlosh);
      let upSpeed = select(0.08 + rnd.x * 0.16, 0.28 + rnd.x * 0.48, isSlosh);
      let vel = vec3f(outDir.x * outSpeed, upSpeed, outDir.y * outSpeed);
      spawnPart(spawnP, vel, 3u, 0.0036 + rnd.z * 0.0040, 960u, vec3f(0.92, 0.97, 1.0));
    }
    return;
  }

  // D. Active bath bombs inside tub -> ultra-fine pinpoint effervescent micro-fizz specks
  let nBombs = u32(sim.timeMeta.w + 0.5);
  if (nBombs == 0u || waterY <= EMPTY_FLUSH_Y) { return; }

  let bi = (tid - 104u) % nBombs;
  let b = bombs[bi];
  let rad = b.posRad.w;
  if (rad <= 0.003) { return; }
  let bp = b.posRad.xyz;
  if (bp.y - rad > waterY + 0.01 || sdPillXZ(bp.xz, TUB_HALF_SEG, TUB_INNER_R) > 0.02) { return; }

  let zN = rnd.x * 2.0 - 1.0;
  let phi = rnd.y * 6.28318;
  let xy = sqrt(max(0.0, 1.0 - zN * zN));
  let dir = vec3f(xy * cos(phi), zN, xy * sin(phi));
  let p = bp + dir * (rad * 0.98);
  if (p.y > waterY + 0.012 || !isFluidCell(p)) { return; }

  let prog = clamp(1.0 - rad / max(b.colorA.w, 0.01), 0.0, 1.0);
  let tint = mix(b.colorA.rgb, b.colorB.rgb, smoothstep(0.25, 0.75, prog));
  let roll = hash13(vec3u(tid, frame * 41u, bi * 17u + 3u));

  if (roll < 0.14 * abs(b.colorB.w)) {
    let bVel = dir * (0.09 + rnd.z * 0.14) + vec3f(0.0, 0.18 + rnd.z * 0.22, 0.0);
    let bCol = mix(vec3f(1.0), tint, 0.35);
    spawnPart(p, bVel, 1u, 0.0012 + rnd.z * 0.0013, 520u, bCol);
  }
}

// -----------------------------------------------------------------------------
// 8. Update 131K Particles (including overflow droplets arcing all the way to the studio floor!)
// -----------------------------------------------------------------------------
@compute @workgroup_size(128)
fn update_particles(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= P_COUNT) { return; }

  var pt = particles[idx];
  if (pt.size <= 0.0001) { return; }

  let dt = clamp(sim.waterMeta.w, 0.004, 0.025);
  let waterY = sim.waterMeta.x;
  let drainOn = sim.waterMeta.z;
  let time = sim.timeMeta.x;

  let kind = metaKind(pt.packed);
  var life = metaLife(pt.packed);
  let col = metaColor(pt.packed);

  let decay = select(select(1u, 10u, kind == 1u), 12u, kind == 3u);
  if (life <= decay) {
    pt.size = 0.0;
    particles[idx] = pt;
    return;
  }
  life -= decay;

  if (kind != 3u && waterY <= EMPTY_FLUSH_Y) {
    pt.size = 0.0;
    particles[idx] = pt;
    return;
  }

  if (drainOn > 0.05 && kind != 3u) {
    let dDr = length(pt.pos - DRAIN_POS);
    if (dDr < 0.065) {
      pt.size = 0.0;
      particles[idx] = pt;
      return;
    }
  }

  let fluidV = sampleVel(worldToCell(pt.pos));

  if (kind == 0u) {
    pt.size = 0.0;
    particles[idx] = pt;
    return;
  } else if (kind == 1u) {
    let wobble = vec3f(sin(time * 11.0 + f32(idx) * 0.43) * 0.05, 0.28, cos(time * 9.7 + f32(idx) * 0.61) * 0.05);
    pt.vel = mix(pt.vel, fluidV * 0.85 + wobble, clamp(5.5 * dt, 0.0, 1.0));
    pt.pos += pt.vel * dt;
    if (pt.pos.y >= waterY - 0.003) {
      pt.size = 0.0;
      particles[idx] = pt;
      return;
    }
  } else if (kind == 2u) {
    let surfV = sampleVel(worldToCell(vec3f(pt.pos.x, max(0.08, waterY - 0.02), pt.pos.z)));
    pt.vel = mix(pt.vel, vec3f(surfV.x, 0.0, surfV.z) * 0.85, clamp(4.5 * dt, 0.0, 1.0));
    pt.pos.x += pt.vel.x * dt;
    pt.pos.z += pt.vel.z * dt;
    pt.pos.y = waterY + 0.003;
    if (waterY <= 0.07) {
      pt.size = 0.0;
      particles[idx] = pt;
      return;
    }
  } else {
    // --- SPLASH / OVERFLOW WATER DROPLET (air parabola!) ---
    pt.vel.y -= 3.6 * dt;
    pt.pos += pt.vel * dt;
    let insideTubXZ = sdPillXZ(pt.pos.xz, TUB_HALF_SEG, TUB_INNER_R) < 0.0;
    let hitY = select(0.004, waterY, insideTubXZ);
    if (pt.pos.y <= hitY && pt.vel.y < 0.0) {
      pt.size = 0.0;
      particles[idx] = pt;
      return;
    }
  }

  // Keep submerged particles cleanly inside the curved pill tub
  if (kind != 3u) {
    let dCav = sdInnerCavity(pt.pos);
    if (dCav > -0.012) {
      let cx = clamp(pt.pos.x, -TUB_HALF_SEG, TUB_HALF_SEG);
      let toIn = vec3f(cx - pt.pos.x, max(0.0, 0.25 - pt.pos.y), -pt.pos.z);
      let l = length(toIn);
      if (l > 1e-4) {
        pt.pos += (toIn / l) * (dCav + 0.015);
      }
      pt.vel *= 0.6;
    }
    pt.pos.y = max(pt.pos.y, TUB_FLOOR_THICK + 0.01);
  }

  pt.packed = packMeta(kind, life, col);
  particles[idx] = pt;
}

// -----------------------------------------------------------------------------
// 9. Pre-baked 512 x 256 World-Space Chromatic Caustics + Foam Shadow Map
//    Runs once per frame (~131K compute threads) instead of millions of 2x-DPR fragment pixels!
// -----------------------------------------------------------------------------
fn voronoiCausticCellFluid(p: vec2f, time: f32) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2f(f32(i), f32(j));
      let h = hash33(vec3u(vec3i(i32(n.x) + i + 4096, i32(n.y) + j + 4096, 19)));
      let anim = vec2f(
        sin(time * (0.95 + h.z * 0.45) + h.x * 6.28318),
        cos(time * (0.85 + h.x * 0.45) + h.y * 6.28318)
      ) * 0.36;
      let o = vec2f(0.5) + anim;
      let r = g + o - f;
      let d = length(r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  let edge = d2 - d1;
  let filament = exp(-edge * 7.8);
  let vertexBoost = pow(clamp(d1 * 1.15, 0.0, 1.0), 3.0);
  return filament * (0.65 + 0.75 * vertexBoost);
}

@compute @workgroup_size(8, 8)
fn bake_caustics(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= CAUSTIC_W || gid.y >= CAUSTIC_H) { return; }

  let waterY = sim.waterMeta.x;
  let time = sim.timeMeta.x;
  if (waterY <= 0.09) {
    textureStore(causticTexOut, vec2i(gid.xy), vec4f(0.0, 0.0, 0.0, 1.0));
    return;
  }

  let xz = vec2f(
    CAUSTIC_MIN.x + ((f32(gid.x) + 0.5) / f32(CAUSTIC_W)) * CAUSTIC_SIZE.x,
    CAUSTIC_MIN.y + ((f32(gid.y) + 0.5) / f32(CAUSTIC_H)) * CAUSTIC_SIZE.y
  );

  // 5-tap penumbra lookup of surface foam/bubble coverage right where sunlight enters the water
  let s0 = sampleSurfDye(worldToSurf(xz)).a;
  let s1 = sampleSurfDye(worldToSurf(xz + vec2f(0.045, 0.0))).a;
  let s2 = sampleSurfDye(worldToSurf(xz - vec2f(0.045, 0.0))).a;
  let s3 = sampleSurfDye(worldToSurf(xz + vec2f(0.0, 0.045))).a;
  let s4 = sampleSurfDye(worldToSurf(xz - vec2f(0.0, 0.045))).a;
  let foamCover = s0 * 0.40 + (s1 + s2 + s3 + s4) * 0.15;

  let causticLight = 1.0 - smoothstep(0.24, 0.88, foamCover);
  let foamFloorShade = mix(1.0, 0.62, smoothstep(0.62, 1.35, foamCover));

  var cRGB = vec3f(0.0);
  if (causticLight > 0.005) {
    let e = 0.026;
    let hC = sampleWaveSrc(xz);
    let hL = sampleWaveSrc(xz - vec2f(e, 0.0));
    let hR = sampleWaveSrc(xz + vec2f(e, 0.0));
    let hB = sampleWaveSrc(xz - vec2f(0.0, e));
    let hF = sampleWaveSrc(xz + vec2f(0.0, e));
    let wGrad = vec2f(hR - hL, hF - hB) * (0.5 / e);
    let lapFocus = max(0.0, (4.0 * hC - hL - hR - hB - hF) * 24.0);

    let depthScale = clamp(waterY * 1.1, 0.25, 0.85);
    let base = xz + wGrad * (0.14 * depthScale);
    let rot = mat2x2f(0.7986, -0.6018, 0.6018, 0.7986);
    let disp = normalize(vec2f(0.56, 0.35)) * (0.013 * depthScale);

    let pG1 = base * 6.4 + vec2f(time * 0.16, -time * 0.12);
    let pG2 = (rot * base) * 9.8 + vec2f(-time * 0.19, time * 0.14);
    let c1 = voronoiCausticCellFluid(pG1, time);
    let c2 = voronoiCausticCellFluid(pG2, time * 1.15);
    let c1Shift = voronoiCausticCellFluid(pG1 + disp * 6.4, time);

    let cG = c1 * 0.72 + c2 * 0.52;
    let cR = c1Shift * 0.72 + c2 * 0.52;
    let cB = max(0.0, (2.0 * c1 - c1Shift)) * 0.72 + c2 * 0.52;

    cRGB = pow(clamp(vec3f(cR, cG, cB), vec3f(0.0), vec3f(1.6)), vec3f(2.05)) * 1.12 + vec3f(lapFocus * 0.60);
    cRGB *= causticLight;
  }

  // Pack HDR caustics * 0.25 into rgb (range 0..4.0) and soft foam floor shade into alpha!
  textureStore(causticTexOut, vec2i(gid.xy), vec4f(clamp(cRGB * 0.25, vec3f(0.0), vec3f(1.0)), foamFloorShade));
}
