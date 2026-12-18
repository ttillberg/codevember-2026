// The water's own motion: a coarse grid of velocities over the inside of the cup, solved the way Jos Stam's
// stable fluids are (carry the flow along itself, then take out what would pile up), so a stir becomes a
// swirl that keeps turning for a while. Two thousand cells: nothing for the CPU, and the shader never sees
// it. Things write into it (stir) and read from it (sample).

const NX = 12;
const NY = 14;
const NZ = 12;
const N = NX * NY * NZ;
const CELL = 1.04 / NX;
const X0 = -0.52;
const Y0 = 0.18;       // the lowest sand; the top row ends at the surface
const SY = NX;
const SZ = NX * NY;
const FADE = 0.05;     // how fast a flow left alone dies, per second, on top of what the grid loses
const ROUNDS = 18;     // of the pressure solve

/** the sand's height at a place, as in scene.wgsl */
export const sandH = (x: number, z: number) =>
  0.19 + 0.03 * Math.sin(x * 7 + 0.6) * Math.sin(z * 6 + 1.9) + 0.01 * Math.sin(x * 17 - z * 13) + 0.16 * (x * x + z * z);
// the cup's wall at a height, as in scene.wgsl
const wallR = (y: number) => 0.4 + 0.082 * y;

export type Water = ReturnType<typeof createWater>;

export function createWater() {
  const u = new Float32Array(N);
  const v = new Float32Array(N);
  const w = new Float32Array(N);
  const u0 = new Float32Array(N);
  const v0 = new Float32Array(N);
  const w0 = new Float32Array(N);
  const p = new Float32Array(N);
  const div = new Float32Array(N);
  const solid = new Uint8Array(N);
  // The wall is round and the cells are square. Cut out of cells it would be a staircase, and a flow
  // going round a staircase is slowed. So the grid knows no wall: only the sand is solid, and each step the
  // flow is told what a wall would have told it. rim: 1 against the wall inside, 2 beyond it
  const rim = new Uint8Array(N);
  const outX = new Float32Array(N);
  const outZ = new Float32Array(N);

  for (let k = 0; k < NZ; k++) {
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const c = i + j * SY + k * SZ;
        const x = X0 + (i + 0.5) * CELL;
        const y = Y0 + (j + 0.5) * CELL;
        const z = X0 + (k + 0.5) * CELL;
        const r = Math.hypot(x, z);
        solid[c] = y < sandH(x, z) ? 1 : 0;
        rim[c] = r > wallR(y) - 0.02 ? 2 : r > wallR(y) - 0.02 - CELL ? 1 : 0;
        outX[c] = x / (r || 1);
        outZ[c] = z / (r || 1);
      }
    }
  }
  const wall = (i: number, j: number, k: number) =>
    i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ || solid[i + j * SY + k * SZ] === 1;

  // nothing flows into the wall, the sand or out through the surface. Along them it slides
  function fence() {
    for (let k = 0; k < NZ; k++) {
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const c = i + j * SY + k * SZ;
          if (solid[c]) {
            u[c] = v[c] = w[c] = 0;
            continue;
          }
          if (rim[c]) {
            const out = u[c] * outX[c] + w[c] * outZ[c];
            if (out > 0 || rim[c] === 2) {
              u[c] -= out * outX[c];
              w[c] -= out * outZ[c];
            }
          }
          if (v[c] < 0 && wall(i, j - 1, k)) v[c] = 0;
          if (v[c] > 0 && j === NY - 1) v[c] = 0;
        }
      }
    }
  }

  // take out what would pile up: after this as much flows into a cell as out of it
  function project() {
    for (let k = 0; k < NZ; k++) {
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const c = i + j * SY + k * SZ;
          p[c] = 0;
          if (solid[c]) continue;
          // a wall next door mirrors the flow, so nothing crosses the face between
          const ur = wall(i + 1, j, k) ? -u[c] : u[c + 1];
          const ul = wall(i - 1, j, k) ? -u[c] : u[c - 1];
          const vu = wall(i, j + 1, k) ? -v[c] : v[c + SY];
          const vd = wall(i, j - 1, k) ? -v[c] : v[c - SY];
          const wf = wall(i, j, k + 1) ? -w[c] : w[c + SZ];
          const wb = wall(i, j, k - 1) ? -w[c] : w[c - SZ];
          div[c] = -0.5 * CELL * (ur - ul + vu - vd + wf - wb);
        }
      }
    }
    for (let n = 0; n < ROUNDS; n++) {
      for (let k = 0; k < NZ; k++) {
        for (let j = 0; j < NY; j++) {
          for (let i = 0; i < NX; i++) {
            const c = i + j * SY + k * SZ;
            if (solid[c]) continue;
            const here = p[c];
            p[c] = (div[c]
              + (wall(i + 1, j, k) ? here : p[c + 1]) + (wall(i - 1, j, k) ? here : p[c - 1])
              + (wall(i, j + 1, k) ? here : p[c + SY]) + (wall(i, j - 1, k) ? here : p[c - SY])
              + (wall(i, j, k + 1) ? here : p[c + SZ]) + (wall(i, j, k - 1) ? here : p[c - SZ])) / 6;
          }
        }
      }
    }
    const g = 0.5 / CELL;
    for (let k = 0; k < NZ; k++) {
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const c = i + j * SY + k * SZ;
          if (solid[c]) continue;
          const here = p[c];
          u[c] -= g * ((wall(i + 1, j, k) ? here : p[c + 1]) - (wall(i - 1, j, k) ? here : p[c - 1]));
          v[c] -= g * ((wall(i, j + 1, k) ? here : p[c + SY]) - (wall(i, j - 1, k) ? here : p[c - SY]));
          w[c] -= g * ((wall(i, j, k + 1) ? here : p[c + SZ]) - (wall(i, j, k - 1) ? here : p[c - SZ]));
        }
      }
    }
  }

  // a wall cell borrows the flow beside it, so reading across the wall does not read a standstill
  function extend() {
    for (let k = 0; k < NZ; k++) {
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const c = i + j * SY + k * SZ;
          if (!solid[c]) continue;
          let n = 0;
          let su = 0;
          let sv = 0;
          let sw = 0;
          const take = (ii: number, jj: number, kk: number) => {
            if (wall(ii, jj, kk)) return;
            const o = ii + jj * SY + kk * SZ;
            su += u0[o];
            sv += v0[o];
            sw += w0[o];
            n++;
          };
          take(i + 1, j, k);
          take(i - 1, j, k);
          take(i, j + 1, k);
          take(i, j - 1, k);
          take(i, j, k + 1);
          take(i, j, k - 1);
          if (n) {
            u[c] = su / n;
            v[c] = sv / n;
            w[c] = sw / n;
          }
        }
      }
    }
  }

  const at: [number, number, number] = [0, 0, 0];
  // the flow at a place, between the cells round it, from the given grids
  function read(a: Float32Array, b: Float32Array, c: Float32Array, x: number, y: number, z: number) {
    const gx = Math.min(Math.max((x - X0) / CELL - 0.5, 0), NX - 1.001);
    const gy = Math.min(Math.max((y - Y0) / CELL - 0.5, 0), NY - 1.001);
    const gz = Math.min(Math.max((z - X0) / CELL - 0.5, 0), NZ - 1.001);
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const k = Math.floor(gz);
    const fx = gx - i;
    const fy = gy - j;
    const fz = gz - k;
    const o = i + j * SY + k * SZ;
    const mix = (g: Float32Array) => {
      const x00 = g[o] + (g[o + 1] - g[o]) * fx;
      const x10 = g[o + SY] + (g[o + SY + 1] - g[o + SY]) * fx;
      const x01 = g[o + SZ] + (g[o + SZ + 1] - g[o + SZ]) * fx;
      const x11 = g[o + SZ + SY] + (g[o + SZ + SY + 1] - g[o + SZ + SY]) * fx;
      const y0 = x00 + (x10 - x00) * fy;
      const y1 = x01 + (x11 - x01) * fy;
      return y0 + (y1 - y0) * fz;
    };
    at[0] = mix(a);
    at[1] = mix(b);
    at[2] = mix(c);
    return at;
  }

  // carry the flow along itself: each cell takes what was upstream of it a moment ago
  function advect(dt: number) {
    u0.set(u);
    v0.set(v);
    w0.set(w);
    extend();
    u0.set(u);
    v0.set(v);
    w0.set(w);
    for (let k = 0; k < NZ; k++) {
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const c = i + j * SY + k * SZ;
          if (solid[c]) continue;
          const x = X0 + (i + 0.5) * CELL;
          const y = Y0 + (j + 0.5) * CELL;
          const z = X0 + (k + 0.5) * CELL;
          const s = read(u0, v0, w0, x - u0[c] * dt, y - v0[c] * dt, z - w0[c] * dt);
          u[c] = s[0];
          v[c] = s[1];
          w[c] = s[2];
        }
      }
    }
  }

  return {
    step(dt: number) {
      fence();
      project();
      advect(dt);
      const keep = Math.exp(-FADE * dt);
      for (let c = 0; c < N; c++) {
        u[c] *= keep;
        v[c] *= keep;
        w[c] *= keep;
      }
      fence();
    },
    // the flow at a place: valid until the next call
    sample: (x: number, y: number, z: number) => read(u, v, w, x, y, z),
    // drag the water round a place toward a velocity. rate: how hard, per second
    stir(x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, rate: number, dt: number) {
      const span = Math.ceil(radius / CELL);
      const ci = Math.floor((x - X0) / CELL);
      const cj = Math.floor((y - Y0) / CELL);
      const ck = Math.floor((z - X0) / CELL);
      for (let k = ck - span; k <= ck + span; k++) {
        for (let j = cj - span; j <= cj + span; j++) {
          for (let i = ci - span; i <= ci + span; i++) {
            if (wall(i, j, k)) continue;
            const dx = X0 + (i + 0.5) * CELL - x;
            const dy = Y0 + (j + 0.5) * CELL - y;
            const dz = X0 + (k + 0.5) * CELL - z;
            const q = 1 - (dx * dx + dy * dy + dz * dz) / (radius * radius);
            if (q <= 0) continue;
            const c = i + j * SY + k * SZ;
            const blend = 1 - Math.exp(-rate * q * q * dt);
            u[c] += (vx - u[c]) * blend;
            v[c] += (vy - v[c]) * blend;
            w[c] += (vz - w[c]) * blend;
          }
        }
      }
    },
    // for looking at it: how fast the water turns round the straw, and how fast it moves at all
    stats() {
      let turn = 0;
      let speed = 0;
      let most = 0;
      let wet = 0;
      for (let c = 0; c < N; c++) {
        if (solid[c] || rim[c] === 2) continue;
        wet++;
        turn += w[c] * outX[c] - u[c] * outZ[c];
        const s = Math.hypot(u[c], v[c], w[c]);
        speed += s;
        most = Math.max(most, s);
      }
      return { turn: turn / wet, speed: speed / wet, most, wet };
    },
  };
}
