// Off-thread moss chunk builder (Web Worker): computes heightfield geometry, species fields,
// instanced moss frond buffers, and dew drops on a background CPU core and transfers the raw
// typed arrays zero-copy back to the main thread so walking never stalls the render loop.
import { fbm3, mulberry32, noise3 } from './noise';
import { CHUNK, SPECIES, baseHeight, clamp, deadField, groundHeight, hummockZone, land, mossAt, pillowField, puddleAt, ss } from './terrain';

export interface ChunkJob {
  key: string;
  cx: number;
  cz: number;
  lod: number;
  step: number;
  frondCount: number;
  seed: number;
  dewCount: number;
  coarse: boolean;
}

export interface FrondBuffers {
  count: number;
  texW: number;
  texH: number;
  iPos: Float32Array;
  iNor: Float32Array;
  iTan: Float32Array;
  iSeed: Float32Array;
  iVert: Float32Array;
  iDead: Float32Array;
  iStraw: Float32Array;
  iPick: Float32Array;
  iDome: Float32Array;
  iCavity: Float32Array;
  ageData: Float32Array;
  puffData: Float32Array;
}

export interface ChunkResult {
  key: string;
  cx: number;
  cz: number;
  lod: number;
  centerY: number;
  pos: Float32Array;
  nor: Float32Array;
  mnor: Float32Array;
  surf: Float32Array;
  fields: Float32Array;
  moss: Float32Array;
  species: Float32Array;
  idx: Uint32Array;
  fronds: FrondBuffers | null;
  drops: Float32Array | null;
}

function buildChunkBuffers(job: ChunkJob): ChunkResult {
  const { key, cx, cz, lod, step, frondCount, seed, dewCount, coarse } = job;
  const n = Math.round(CHUNK / step);
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const count = (n + 1) * (n + 1);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const mnor = new Float32Array(count * 3);
  const surf = new Float32Array(count * 3);
  const fields = new Float32Array(count * 4);
  const moss = new Float32Array(count);
  const species = new Float32Array(count * SPECIES);
  const w = new Float32Array(SPECIES);

  const B = Math.max(1, Math.round(0.08 / step));
  const G = n + 1 + 2 * B;
  const hgt = new Float32Array(G * G);
  for (let j = 0; j < G; j++) for (let k = 0; k < G; k++) hgt[j * G + k] = groundHeight(x0 + (k - B) * step, z0 + (j - B) * step);
  const H = (k: number, j: number) => hgt[(j + B) * G + (k + B)];
  const setN = (arr: Float32Array, i: number, k: number, j: number, e: number) => {
    const dx = (H(k + e, j) - H(k - e, j)) / (2 * e * step), dz = (H(k, j + e) - H(k, j - e)) / (2 * e * step);
    const l = Math.hypot(dx, 1, dz);
    arr[i * 3] = -dx / l; arr[i * 3 + 1] = 1 / l; arr[i * 3 + 2] = -dz / l;
  };
  const oct = step >= 0.024 ? 2 : 3;
  for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) {
    const x = x0 + k * step, z = z0 + j * step;
    const y = H(k, j);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    setN(nor, i, k, j, 1);
    setN(mnor, i, k, j, B);
    surf[i * 3 + 1] = x; surf[i * 3 + 2] = z;
    const pd = puddleAt(x, z);
    const wet = pd ? 1 - ss(pd.u, 0.96, 1.24) : 0;
    const hz = hummockZone(x, z);
    const hollowAO = hz > 0.001 ? (1 - ss(y - land(x, z), -0.06, 0.16)) * hz * 0.46 : 0;
    const pil = pillowField(x, y, z);
    fields[i * 4] = deadField(x, y, z) * (1 - 0.62 * hz);
    fields[i * 4 + 1] = pil + (1 - pil) * 0.45 * hz;
    fields[i * 4 + 2] = 1;
    fields[i * 4 + 3] = Math.min(1, wet * 0.65 + hollowAO);
    moss[i] = mossAt(x, y, z);
    w[0] = 1.0;
    w[1] = (1.4 + 0.55 * hz) * ss(fbm3(x * 1.4, y * 1.4, z * 1.4, oct, 31), 0.05 - 0.06 * hz, 0.3);
    w[2] = 0;
    w[3] = 0;
    w[4] = 0.6 * (1 - 0.45 * hz) * ss(fbm3(x * 2.0, y * 2.0, z * 2.0, oct, 34), 0.15, 0.35);
    let sum = 0;
    for (let c = 0; c < SPECIES; c++) { w[c] = w[c] ** 3; sum += w[c]; }
    for (let c = 0; c < SPECIES; c++) species[i * SPECIES + c] = w[c] / sum;
  }

  const idx = new Uint32Array(n * n * 6);
  for (let j = 0, t = 0; j < n; j++) for (let k = 0; k < n; k++) {
    const a = j * (n + 1) + k, b = a + 1, c = a + n + 1, d = c + 1;
    idx[t++] = a; idx[t++] = c; idx[t++] = b;
    idx[t++] = b; idx[t++] = c; idx[t++] = d;
  }

  let fronds: FrondBuffers | null = null;
  if (frondCount > 0) {
    const rand = mulberry32(seed);
    const fertility = new Float32Array(count);
    for (let i = 0; i < count; i++) fertility[i] = ss(moss[i], 0.05, 0.4);
    const triCount = idx.length / 3;
    const cum = new Float32Array(triCount);
    let total = 0;
    for (let i = 0; i < triCount; i++) {
      const ia = idx[i * 3], ib = idx[i * 3 + 1], ic = idx[i * 3 + 2];
      const ax = pos[ia * 3], ay = pos[ia * 3 + 1], az = pos[ia * 3 + 2];
      const abx = pos[ib * 3] - ax, aby = pos[ib * 3 + 1] - ay, abz = pos[ib * 3 + 2] - az;
      const acx = pos[ic * 3] - ax, acy = pos[ic * 3 + 1] - ay, acz = pos[ic * 3 + 2] - az;
      const cxp = aby * acz - abz * acy, cyp = abz * acx - abx * acz, czp = abx * acy - aby * acx;
      const area = Math.hypot(cxp, cyp, czp) * 0.5;
      const fert = (fertility[ia] + fertility[ib] + fertility[ic]) / 3;
      total += area * Math.pow(fert, 1.5);
      cum[i] = total;
    }

    const iPos = new Float32Array(frondCount * 3);
    const iNor = new Float32Array(frondCount * 3);
    const iTan = new Float32Array(frondCount * 3);
    const iSeed = new Float32Array(frondCount * 4);
    const iVert = new Float32Array(frondCount);
    const iDead = new Float32Array(frondCount);
    const iStraw = new Float32Array(frondCount);
    const iPick = new Float32Array(frondCount);
    const iDome = new Float32Array(frondCount);
    const iCavity = new Float32Array(frondCount);

    for (let i = 0; i < frondCount; i++) {
      const r = rand() * total;
      let lo = 0, hi = triCount - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < r) lo = mid + 1; else hi = mid;
      }
      const ia = idx[lo * 3], ib = idx[lo * 3 + 1], ic = idx[lo * 3 + 2];
      let u = rand(), v = rand();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const bw = 1 - u - v;
      const px = pos[ia * 3] * bw + pos[ib * 3] * u + pos[ic * 3] * v;
      const py = pos[ia * 3 + 1] * bw + pos[ib * 3 + 1] * u + pos[ic * 3 + 1] * v;
      const pz = pos[ia * 3 + 2] * bw + pos[ib * 3 + 2] * u + pos[ic * 3 + 2] * v;
      let nx = mnor[ia * 3] * bw + mnor[ib * 3] * u + mnor[ic * 3] * v;
      let ny = mnor[ia * 3 + 1] * bw + mnor[ib * 3 + 1] * u + mnor[ic * 3 + 1] * v;
      let nz = mnor[ia * 3 + 2] * bw + mnor[ib * 3 + 2] * u + mnor[ic * 3 + 2] * v;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      let tx = Math.abs(ny) > 0.9 ? 1 : 0;
      let ty = Math.abs(ny) > 0.9 ? 0 : 1;
      let tz = 0;
      const dot = tx * nx + ty * ny + tz * nz;
      tx -= nx * dot; ty -= ny * dot; tz -= nz * dot;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;

      iPos[i * 3] = px; iPos[i * 3 + 1] = py; iPos[i * 3 + 2] = pz;
      iNor[i * 3] = nx; iNor[i * 3 + 1] = ny; iNor[i * 3 + 2] = nz;
      iTan[i * 3] = tx; iTan[i * 3 + 1] = ty; iTan[i * 3 + 2] = tz;
      iSeed[i * 4] = rand(); iSeed[i * 4 + 1] = rand(); iSeed[i * 4 + 2] = rand(); iSeed[i * 4 + 3] = rand();
      iVert[i] = bw >= u && bw >= v ? ia : u >= v ? ib : ic;
      iDead[i] = deadField(px, py, pz) * (1 - 0.62 * hummockZone(px, pz));
      iDome[i] = 1;
      iCavity[i] = fields[iVert[i] * 4 + 3];
      iStraw[i] = 0;
      const pickN = coarse ? noise3(px * 4.5, py * 4.5, pz * 4.5, 83) : fbm3(px * 4.5, py * 4.5, pz * 4.5, 3, 83);
      iPick[i] = clamp(pickN * 0.9 + 0.5 + (rand() - 0.5) * 0.12, 0, 1);
    }

    const texW = Math.ceil(Math.sqrt(count));
    const texH = Math.ceil(count / texW);
    const ageData = new Float32Array(texW * texH * 4);
    const puffData = new Float32Array(texW * texH * 4);
    for (let i = 0; i < count; i++) {
      ageData[i * 4] = moss[i];
      ageData[i * 4 + 1] = species[i * SPECIES];
      ageData[i * 4 + 2] = species[i * SPECIES + 1];
      ageData[i * 4 + 3] = species[i * SPECIES + 2];
      puffData[i * 4 + 1] = fields[i * 4 + 1];
      puffData[i * 4 + 2] = species[i * SPECIES + 3];
    }
    fronds = {
      count: frondCount, texW, texH,
      iPos, iNor, iTan, iSeed, iVert, iDead, iStraw, iPick, iDome, iCavity,
      ageData, puffData,
    };
  }

  let drops: Float32Array | null = null;
  if (dewCount > 0) {
    const r = mulberry32(seed + 9);
    const list: number[] = [];
    for (let k = 0; k < dewCount; k++) {
      const x = x0 + r() * CHUNK, z = z0 + r() * CHUNK;
      const y = groundHeight(x, z), m = mossAt(x, y, z);
      if (m < 0.35 || r() > m) continue;
      list.push(x, y + 0.055 * m * (0.75 + 0.45 * r()) + 0.008, z, 0.0022 + 0.0045 * Math.pow(r(), 2));
    }
    if (list.length) drops = new Float32Array(list);
  }

  return {
    key, cx, cz, lod,
    centerY: baseHeight(x0 + CHUNK / 2, z0 + CHUNK / 2),
    pos, nor, mnor, surf, fields, moss, species, idx,
    fronds, drops,
  };
}

self.onmessage = (e: MessageEvent<ChunkJob>) => {
  const res = buildChunkBuffers(e.data);
  const transfer: ArrayBufferLike[] = [
    res.pos.buffer, res.nor.buffer, res.mnor.buffer, res.surf.buffer,
    res.fields.buffer, res.moss.buffer, res.species.buffer, res.idx.buffer,
  ];
  if (res.fronds) {
    const f = res.fronds;
    transfer.push(
      f.iPos.buffer, f.iNor.buffer, f.iTan.buffer, f.iSeed.buffer, f.iVert.buffer,
      f.iDead.buffer, f.iStraw.buffer, f.iPick.buffer, f.iDome.buffer, f.iCavity.buffer,
      f.ageData.buffer, f.puffData.buffer,
    );
  }
  if (res.drops) transfer.push(res.drops.buffer);
  (self as unknown as Worker).postMessage(res, transfer as Transferable[]);
};
