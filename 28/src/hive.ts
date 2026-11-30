// The hive: many bees on a flat surface, each about its own business, on white, with no floor to see and no
// shadows, as a photograph on a light table. All of them are three draws (body, wings, eyes), instanced: a bee is a row in two tables, where it stands and how much of each target it wears. So every
// bee has its own pose, and a pose is still only a mix of targets.
// What a bee does is small and local: it walks, wandering, round the others; it stops and looks about, or cleans
// its face; it puts its head down into a cell; now and then it fans. Its legs turn by how far it has gone, not by
// the clock, so the feet hold the ground.
// They walk on faces, a few of them (`layers`): each has its own bees, who only know of each other within it, and
// its own instances. A face is either a sheet of glass (`glass`: horizontal, one above another, seen from above a
// hairline ring and a faint veil over what lies under it) or, as in a real hive, a face of comb (`comb`, the
// default): vertical, two facing each other across a narrow gap and the next pair back to back, bees walking on
// them with gravity along the comb, in a dark room lit from underneath. A face is a group turned so that the
// bees' floor, in which they are simulated, is its surface.
// Or a ball (`ball`, the default): bees climbing all over a sphere of comb, each with a place on it and a way it
// faces, its up the way out of the ball, so there are curved edges, every direction, and depth. Two balls, one inside
// the other (`layers`, 2): the outer one's cells have no floors, so the inner, with its own bees, shows through.
// Every bee wears the body its own distance from the camera asks for (low, tiny or speck, `view`), and a bee a
// hero has none: the page draws it. So the crowd is drawn in buckets: for each layer and each level its own
// instances, filled afresh each frame with the bees that are at that level, a count to say how many.
import * as THREE from 'three';

/** how much the light is on, 0 to 1 (the comb's cells read it; main.ts drives it and the lamps) */
export const lightOn = { value: 1 };

export type Hive = {
  group: THREE.Group; step(dt: number): void; count: number; layers: number; away(): number; lofi(i: number): boolean;
  refresh(): void; // choose the levels and fill the buckets again, without moving anyone (the camera moved)
  /** what the crowd is drawn for: where the camera is, how many device pixels high the picture is, the quality
   * (1, 2, 4: so many fourths of the pixels a level wants are spent), and a level to hold (1 to 3, or -1) */
  view: { camera: THREE.Camera | undefined; height: number; quality: number; force: number };
  /** how many bees wear each body: low, tiny, speck, and how many are heroes */
  counts: number[];
  /** the geometry of a level (1 low, 2 tiny, 3 speck) by part name: body, wing, eye (eyes: not the speck's) */
  setGeometry(level: number, geometry: Record<string, THREE.BufferGeometry | undefined>): void;
  kind: 'glass' | 'comb' | 'ball';
  radius: number; // cm: how wide each layer is (glass)
  mid: number; // cm: the height of the middle of the stack (glass)
  top: number; // cm: the height of the highest layer (glass)
  gapX: number; // cm: where the middle gap is (comb)
  faceAt: number[]; // cm: where each face stands along x (comb)
  half: { x: number; z: number }; // cm: half the height and half the depth of a face (comb)
  // Taking a bee out of the crowd, to be drawn some other way (a hero: the page gives it hair): where it is in the
  // world, its row of weights (a 1, then each target), its world matrix, and hiding its instance.
  where(i: number, out: THREE.Vector3): THREE.Vector3;
  row(i: number): Float32Array;
  matrix(i: number, out: THREE.Matrix4): THREE.Matrix4;
  hide(i: number, on: boolean): void;
};
type State = 'walk' | 'pause' | 'inspect' | 'fan';

const LEGS = ['fl', 'fr', 'ml', 'mr', 'hl', 'hr'];
const TRIPOD = new Set(['fl', 'mr', 'hl']); // the three feet that move together
const STRIDE = 0.95; // cm a bee covers in one turn of its legs
const ROOM = 3.0; // cm2 of floor to a bee: close, as on a comb, legs among each other's
const BALL_ROOM = 1.6; // cm2 of a ball to a bee: closer still, they climb over one another
const NEAR = 1.3; // cm: closer than this to another (middle to middle), a bee gives way
const CROWD = 2.4; // cm: within this the others are a crowd, and a bee leans out of it
const GAP = 5; // cm from one glass to the next: room for a bee to fan, and for each layer to read as another
const GAPW = 2.2; // cm between two faces of comb that face each other: a bee and a bee, close
const THICK = 2.3; // cm of comb between two that are back to back (two cells' depth, and a hair)
const BEE_LENGTH = 1.85; // cm, head to sting, as modelled
const AWAY = Number(new URLSearchParams(location.search).get('away') ?? 0.1); // the share of all bees that is always in the air (they leave the outer ball) (?away=0: none)
const CELLS_PER_BEE = 2.75; // a bee is so many cells long (across their flats)
const CELL_DEPTH = 1.1; // cm
const CELL_WALL = 0.09; // cm: thick and rough, the rim a bee walks on
const MIDDLE = 0.45; // cm behind where a bee is said to be (its thorax) is the middle of it

const clamp = THREE.MathUtils.clamp, smoothstep = THREE.MathUtils.smoothstep;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const RING = 24; // points round a cell's outline

/** the distance from a cell's middle to its outline at angle a: a hexagon (pointed up, so its flats face 0, 60,
 * 120... degrees) of apothem `apothem`, its corners rounded by `round` (0 sharp, 1 as far as a circle) */
function outline(a: number, apothem: number, round: number) {
  const third = Math.PI / 3;
  const rel = ((((a + Math.PI / 6) % third) + third) % third) - Math.PI / 6; // from the nearest flat's normal
  return apothem * (1 + (1 / Math.cos(rel) - 1) * (1 - round));
}

/** A cell, as in the photographs: a hollow whose mouth is a thick rim (sharp hexagon outside, so the rims of
 * neighbours meet and fill the corners, a rounded one inside, a chamfer between), walls tapering down to a floor
 * `depth` below, open at z = 0 and facing +z. The floor has a ring in the middle so that it can be a dome (wax) or a
 * dish (honey). Not indexed: per vertex, what it is (rim, wall, floor), how far down it is, how far out on the
 * floor, and which way it faces. */
function cellGeometry(w: number, depth: number, wall: number) {
  const ao = w / 2, ai = ao - wall, ab = ai * 0.85, chamfer = 0.035;
  const ring = (i: number, apothem: number, round: number, z: number): number[] => {
    const a = (i / RING) * Math.PI * 2, r = outline(a, apothem, round);
    return [Math.cos(a) * r, Math.sin(a) * r, z];
  };
  const pos: number[] = [], nor: number[] = [], part: number[] = [], dep: number[] = [], rad: number[] = [];
  const push = (p: number[], n: number[], kind: number, d: number, r: number) => {
    const len = Math.hypot(n[0], n[1], n[2]);
    pos.push(...p);
    nor.push(n[0] / len, n[1] / len, n[2] / len);
    part.push(kind);
    dep.push(d);
    rad.push(r);
  };
  const inward = (p: number[], up: number) => { // facing the axis, and up by `up`
    const l = Math.hypot(p[0], p[1]) || 1;
    return [-p[0] / l, -p[1] / l, up];
  };
  for (let i = 0; i < RING; i++) {
    const j = (i + 1) % RING;
    const o0 = ring(i, ao, 0, 0), o1 = ring(j, ao, 0, 0);
    const i0 = ring(i, ai, 0.8, -chamfer), i1 = ring(j, ai, 0.8, -chamfer);
    const b0 = ring(i, ab, 1, -depth), b1 = ring(j, ab, 1, -depth);
    // the rim, sloping in a little
    const up = (p: number[]) => [-p[0] * 0.6 / (Math.hypot(p[0], p[1]) || 1), -p[1] * 0.6 / (Math.hypot(p[0], p[1]) || 1), 1];
    push(o0, up(o0), 0, 0, 1); push(o1, up(o1), 0, 0, 1); push(i1, up(i1), 0, 0, 1);
    push(o0, up(o0), 0, 0, 1); push(i1, up(i1), 0, 0, 1); push(i0, up(i0), 0, 0, 1);
    // the wall
    push(i0, inward(i0, 0.25), 1, 0, 1); push(i1, inward(i1, 0.25), 1, 0, 1); push(b1, inward(b1, 0.25), 1, 1, 1);
    push(i0, inward(i0, 0.25), 1, 0, 1); push(b1, inward(b1, 0.25), 1, 1, 1); push(b0, inward(b0, 0.25), 1, 1, 1);
    // the floor: a middle, a ring half way out, the edge
    const m0 = [b0[0] * 0.5, b0[1] * 0.5, -depth], m1 = [b1[0] * 0.5, b1[1] * 0.5, -depth], flat = [0, 0, 1];
    push([0, 0, -depth], flat, 2, 1, 0); push(m0, flat, 2, 1, 0.5); push(m1, flat, 2, 1, 0.5);
    push(m0, flat, 2, 1, 0.5); push(b0, flat, 2, 1, 1); push(b1, flat, 2, 1, 1);
    push(m0, flat, 2, 1, 0.5); push(b1, flat, 2, 1, 1); push(m1, flat, 2, 1, 0.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
  g.setAttribute('aRad', new THREE.Float32BufferAttribute(rad, 1));
  return g;
}

/** The mesh of all a comb's cells, as many as `total`, one hexagon w across its flats each; its light is beneath, bright at
 * y = bottom and dark at y = top. The caller places them (setMatrixAt) and fills the three per-cell arrays: its state
 * (0 empty, 1 honey, 2 wax), how far down the tube its floor is, and a seed.
 * Empty, a cell is dark and granular with the light a little through; with honey it is a dish of amber with a
 * glint; capped, it is a dome of pale wax the light shines through. Its rim is crusty tan wax, and its wall orange
 * glaze at the mouth, going to dark brown down in it. */
function cellsOf(w: number, total: number, top: number, bottom: number, inside = false) {
  const state = new Float32Array(total), seeds = new Float32Array(total), fill = new Float32Array(total);
  const geometry = cellGeometry(w, CELL_DEPTH, CELL_WALL);
  geometry.setAttribute('aState', new THREE.InstancedBufferAttribute(state, 1));
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geometry.setAttribute('aFloor', new THREE.InstancedBufferAttribute(fill, 1)); // how far down the cell its floor is, 0 to 1
  const cellsMesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uLight: lightOn, uTop: { value: top }, uBottom: { value: bottom }, uInside: { value: inside ? 1 : 0 } },
    vertexShader: `
      attribute float aPart, aDepth, aRad, aState, aSeed, aFloor;
      varying vec3 vW, vN;
      varying float vPart, vDepth, vState, vSeed;
      float h2(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        mat4 M = modelMatrix * instanceMatrix;
        vec3 at = position, nrm = normal;
        if (aPart > 1.5) {
          // Every cell is a tube as deep as every other. What fills it is its floor, which is moved up the tube (and
          // made as wide as the tube is there): honey to some height, wax at the mouth. Wax bulges, honey dishes.
          at.z = -aFloor * ${CELL_DEPTH.toFixed(3)};
          at.xy *= (1.0 - 0.15 * aFloor) / 0.85;
          float bulge = aState > 1.5 ? 0.075 : aState > 0.5 ? -0.04 : 0.0;
          float edge = 1.0 - aRad * aRad;
          at.z += bulge * edge;
          nrm = normalize(vec3(2.0 * bulge * at.xy / ${((w / 2) * 0.85).toFixed(3)} * 0.6, 1.0));
        } else if (aPart < 0.5) {
          // the rim is not true: a crust, a little up and down and a little in and out. By where it is in the world,
          // so that two cells' rims, which meet, are the same.
          vec3 wp = (M * vec4(at, 1.0)).xyz;
          vec3 q = floor(wp * 150.0 + 0.5);
          float n = h2(q) - 0.5;
          at.z += n * 0.045;
          at.xy *= 1.0 + n * 0.06;
        }
        vec4 w = M * vec4(at, 1.0);
        vW = w.xyz;
        vN = mat3(M) * nrm;
        vPart = aPart; vDepth = aDepth; vState = aState; vSeed = aSeed;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float uLight, uTop, uBottom, uInside;
      varying vec3 vW, vN;
      varying float vPart, vDepth, vState, vSeed;
      float h1(float n) { return fract(sin(n) * 43758.5453); }
      float vnoise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n = i.x + i.y * 57.0 + i.z * 113.0;
        return mix(mix(mix(h1(n), h1(n + 1.0), f.x), mix(h1(n + 57.0), h1(n + 58.0), f.x), f.y),
                   mix(mix(h1(n + 113.0), h1(n + 114.0), f.x), mix(h1(n + 170.0), h1(n + 171.0), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { return vnoise(p) * 0.5 + vnoise(p * 2.1) * 0.3 + vnoise(p * 4.3) * 0.2; }
      void main() {
        if (vPart > 1.5 && vState > 2.5) discard;                       // a tube with no floor
        float g = clamp((uTop - vW.y) / (uTop - uBottom), 0.0, 1.0);
        float lit = mix(0.06, 0.05 + 1.0 * pow(g, 2.2), uLight);      // the light is beneath: bright low, dark high
        vec3 N = normalize(vN), L = normalize(vec3(0.0, -1.0, 0.25)), V = normalize(cameraPosition - vW);
        // A lamp in the middle of the ball (uInside): the comb is lit from behind, all round, and what light there is is
        // what goes through the wax. Subsurface scattering, by hand: more of it the more the eye looks along the light
        // (out from the middle), some always, thin wax (the rim, the edge of a cell) more, the walls brighter the nearer
        // the lamp (down the tube).
        float sss = 0.0;
        if (uInside > 0.5) {
          lit = mix(0.06, 0.5, uLight);
          sss = (0.35 + 0.65 * pow(max(dot(normalize(vW), V), 0.0), 1.5)) * uLight;
        }
        float diff = clamp(dot(N, L), 0.0, 1.0);
        float crust = fbm(vW * 42.0), fine = vnoise(vW * 170.0);
        vec3 col;
        float glow;
        if (vPart < 0.5) {                                              // the rim: crusty tan wax, pale where it has crystallised
          col = vec3(0.80, 0.60, 0.38) * (0.5 + 1.0 * crust);
          col = mix(col, vec3(0.93, 0.78, 0.55), smoothstep(0.72, 1.0, fine) * 0.7);
          col *= 0.65 + 0.6 * diff;
          col += step(0.988, vnoise(vW * 420.0)) * 0.45;               // glints
          col += vec3(0.95, 0.42, 0.08) * sss * (0.5 + 0.7 * crust);
          glow = 0.55;
        } else if (vPart < 1.5) {                                       // the wall: orange glaze at the mouth, dark down in it
          float d = vDepth;
          col = mix(vec3(0.93, 0.42, 0.05), vec3(0.26, 0.15, 0.07), smoothstep(0.05, 0.9, d));
          col *= 0.75 + 0.5 * crust * (1.0 - d);                        // mottled near the mouth
          col = mix(vec3(0.96, 0.64, 0.24), col, smoothstep(0.0, 0.14, d)); // a lighter lip under the rim
          col *= 1.0 - 0.45 * d;
          col += vec3(1.0, 0.45, 0.06) * sss * (0.3 + 1.5 * d) * 1.4;
          glow = 0.4 + 0.75 * diff;                                     // the walls that face the lamp are lit
        } else if (vState < 0.5) {                                      // an empty floor: dark, granular, the light a little through
          col = vec3(0.24, 0.19, 0.14) * (0.55 + 0.9 * fine) + vec3(0.5, 0.32, 0.1) * 0.12 * lit + vec3(0.9, 0.4, 0.08) * sss * 0.5;
          glow = 0.55;
        } else if (vState < 1.5) {                                      // honey: a dish of amber with a glint
          col = vec3(0.95, 0.52, 0.08) * (0.85 + 0.3 * crust);
          col += pow(max(dot(reflect(-L, N), V), 0.0), 22.0) * 0.55;
          glow = 0.75 + 0.55 * sss;
        } else {                                                        // wax: a dome of pale butter, the light through it
          col = vec3(0.95, 0.74, 0.36) * (0.82 + 0.25 * fine) * (0.7 + 0.5 * clamp(dot(N, normalize(vec3(0.0, 0.3, 1.0))), 0.0, 1.0));
          glow = 0.8 + 0.3 * sss;
        }
        col *= lit * glow * (0.85 + 0.3 * vSeed);
        // unlit, nothing glows: grey, blue, dim
        col = mix(vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.5, 0.65, 1.0), col, uLight);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), total);
  cellsMesh.frustumCulled = false;
  return { cellsMesh, state, seeds, fill };
}

export function makeHive(
  parts: { name: string; geometry: THREE.BufferGeometry; material: THREE.Material; names: string[] }[],
  count: number,
  coat?: { geometry: THREE.BufferGeometry; material: THREE.Material; layers: number },
  layers = 1,
  layout: 'glass' | 'comb' | 'ball' = 'glass',
  radius?: number, // cm, of a ball (otherwise what its bees need)
): Hive {
  const names = parts[0].names;
  const at: Record<string, number> = {};
  names.forEach((n, i) => (at[n] = i + 1)); // a row starts with how much of the bee as made
  const row = names.length + 1;
  const BALL = layout === 'ball';
  const LAYERS = BALL ? Math.max(1, Math.min(Math.floor(layers), 2, count)) : Math.max(1, Math.min(Math.floor(layers), count));
  const RATIO = [1, 0.8]; // the radii of the balls, one inside another (close under the outer), as a part of the outer's
  // How many bees on each layer. On two balls, two in ten are inside; otherwise they are dealt out, the bee i to the layer i mod LAYERS.
  const share = LAYERS === 2 ? [0.8, 0.2] : [1];
  const perLayer: number[] = BALL
    ? (() => {
        const c = share.map((a) => Math.max(1, Math.round(count * a)));
        c[0] += count - c.reduce((x, y) => x + y, 0);
        return c;
      })()
    : Array.from({ length: LAYERS }, (_, k) => Math.max(1, Math.ceil((count - k) / LAYERS)));
  const layerOf: number[] = [], slotOf: number[] = [];
  for (let i = 0, k = 0, at = 0; i < count; i++) {
    if (BALL) {
      while (k < LAYERS - 1 && i >= at + perLayer[k]) at += perLayer[k++];
      layerOf.push(k);
      slotOf.push(i - at);
    } else {
      layerOf.push(i % LAYERS);
      slotOf.push(Math.floor(i / LAYERS));
    }
  }
  const L = coat?.layers ?? 0;
  const COMB = layout === 'comb';
  // a face of comb is as many square cm as its bees need, a little longer along the slot (z) than it is tall (y)
  const faceH = COMB ? Math.sqrt((Math.ceil(count / LAYERS) * ROOM) / 1.6) : 0, faceW = faceH * 1.6;
  const gaps = Math.ceil(LAYERS / 2), x0 = -(gaps * GAPW + (gaps - 1) * THICK) / 2;
  /** where face k stands along x: the even ones on the left of a gap, the odd on its right */
  const faceX = (k: number) => x0 + Math.floor(k / 2) * (GAPW + THICK) + (k % 2) * GAPW;
  const gapX = x0 + Math.floor(gaps / 2) * (GAPW + THICK) + GAPW / 2;

  const group = new THREE.Group();
  // A slab: the bees of one layer (bee i is bee i div LAYERS of layer i mod LAYERS). Their poses are written to its
  // rows as they are made; then each bee is copied, by the level it wears, to a bucket: the instances of that
  // level, as many of them as are filled. (The coat is shells, many to a bee. To the renderer each shell is one
  // more bee, with its bee's row in both tables; which shell it is, it knows from its number.)
  type Bucket = {
    weights: Float32Array; morphs: THREE.DataTexture; places: THREE.InstancedBufferAttribute;
    coatWeights: Float32Array; coatMorphs: THREE.DataTexture; coatPlaces: THREE.InstancedBufferAttribute;
    count: number; meshes: THREE.InstancedMesh[]; coatMesh?: THREE.InstancedMesh;
  };
  type Slab = { n: number; weights: Float32Array; buckets: Bucket[] };
  const slabs: Slab[] = [];
  const holders: THREE.Group[] = [];
  for (let k = 0; k < LAYERS; k++) {
    const n = perLayer[k];
    const buckets: Bucket[] = [];
    for (let lv = 0; lv < 3; lv++) {
      const weights = new Float32Array(row * n);
      const places = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16);
      places.setUsage(THREE.DynamicDrawUsage);
      const shells = lv === 0 ? L : 0; // a coat of shells only on the low bees: on the smaller ones a hair is a pixel, and shells are noise
      const coatPlaces = new THREE.InstancedBufferAttribute(new Float32Array(n * shells * 16), 16);
      coatPlaces.setUsage(THREE.DynamicDrawUsage);
      const coatWeights = new Float32Array(row * n * shells);
      buckets.push({
        weights, places, coatPlaces, coatWeights, count: 0, meshes: [],
        morphs: new THREE.DataTexture(weights, row, n, THREE.RedFormat, THREE.FloatType),
        coatMorphs: new THREE.DataTexture(coatWeights, row, Math.max(1, n * shells), THREE.RedFormat, THREE.FloatType),
      });
    }
    slabs.push({ n, weights: new Float32Array(row * n), buckets });
    // the layer's holder: glass, one above another; comb, standing on its edge, its floor turned to face the gap
    const holder = new THREE.Group();
    if (COMB) {
      holder.position.x = faceX(k);
      holder.rotation.z = k % 2 ? Math.PI / 2 : -Math.PI / 2;
    } else if (!BALL) holder.position.y = k * GAP;
    group.add(holder);
    holders.push(holder);
  }
  const have = [false, false, false]; // which levels have their geometry
  let floor = 0; // how far under its middle a bee's feet are (set by the first level)

  /** a level's meshes, in every layer: its parts (body, wing, eye) and its coat of shells */
  function setGeometry(level: number, geometry: Record<string, THREE.BufferGeometry | undefined>) {
    const lv = level - 1;
    if (have[lv]) return;
    have[lv] = true;
    if (lv === 0 && geometry.body) {
      const pos = geometry.body.getAttribute('position'); // (how far under its middle a bee's feet are)
      for (let i = 0; i < pos.count; i++) floor = Math.min(floor, pos.getY(i));
    }
    slabs.forEach((slab, k) => {
      const bucket = slab.buckets[lv];
      for (const { name, material } of parts) {
        const geo = geometry[name];
        if (!geo) continue;
        const mesh = new THREE.InstancedMesh(geo, material, slab.n);
        mesh.instanceMatrix = bucket.places;
        mesh.morphTexture = bucket.morphs;
        mesh.frustumCulled = false;
        mesh.count = 0;
        // a layer's wings are drawn after the glass under them and before the glass over them (see the panes)
        if (name === 'wing') mesh.renderOrder = 2 * k + 1;
        holders[k].add(mesh);
        bucket.meshes.push(mesh);
      }
      if (coat && geometry.body && lv === 0) {
        const mesh = new THREE.InstancedMesh(geometry.body, [coat.material], slab.n * L);
        mesh.instanceMatrix = bucket.coatPlaces;
        mesh.morphTexture = bucket.coatMorphs;
        mesh.frustumCulled = false;
        mesh.count = 0;
        holders[k].add(mesh);
        bucket.coatMesh = mesh;
      }
    });
  }
  setGeometry(1, Object.fromEntries(parts.map(({ name, geometry }) => [name, geometry])));

  let seed = 2028;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // each layer is as wide as one floor of all the bees would be: the same view as before, the bees spread over the glasses
  // (so a layer is as many times less crowded: ?hive=600 for as crowded)
  const ratioSum = 1 / share[0]; // (the outer ball is as crowded as one alone would be with its share)
  const R = BALL
    ? (radius ? Math.max(radius, 2.5) : Math.sqrt((count * BALL_ROOM) / (4 * Math.PI * ratioSum))) // (a ball: its radius, the outer's)
    : Math.sqrt((count * ROOM) / Math.PI);
  const radiusOf = (k: number) => R * RATIO[k]; // (balls: the radius of the ball a layer is)
  const hx = faceH / 2, hz = faceW / 2; // (comb: its floor is a rectangle, x being the way up the face)
  const bees = Array.from({ length: count }, (_, i) => {
    const r = R * Math.sqrt(rand()), a = rand() * 6.283, rx = (rand() - 0.5) * 1.84 * hx, rz = (rand() - 0.5) * 1.84 * hz;
    return {
      layer: layerOf[i], slot: slotOf[i], x: COMB ? rx : r * Math.cos(a), z: COMB ? rz : r * Math.sin(a), heading: rand() * 6.283, speed: 0, turn: 0, phase: rand() * 6.283,
      state: 'walk' as State, until: rand() * 6,
      size: 0.9 + 0.2 * rand(), seed: rand() * 100, pace: 0.9 + 1.3 * rand(),
      fold: 0.8 + 0.2 * rand(), askew: (rand() - 0.5) * 0.2, pollen: rand() < 0.15 ? 1 : 0, groomer: rand() < 0.4,
      gait: 0, still: 0, down: 0, fan: 0, mx: 0, mz: 0, hero: false, lv: 0, local: new THREE.Matrix4(),
      P: new THREE.Vector3(), f: new THREE.Vector3(), mP: new THREE.Vector3(), wp: new THREE.Vector3(), // (on a ball, and where it is in the world)
      air: 0, fly: 0, rest: 0, away: 0, om: 0, orad: 0, ph0: 0, fsp: 0, app: false, // (in the air: 0 no, 1 out on its round, 2 coming home; how much of it, and for how long)
      F: new THREE.Vector3(), V: new THREE.Vector3(), ou: new THREE.Vector3(), ow: new THREE.Vector3(), back: new THREE.Vector3(),
    };
  });

  if (BALL) {
    // a place on the ball, and a way to face along it
    for (const b of bees) {
      const rk = radiusOf(b.layer);
      b.P.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(rk);
      b.f.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
      b.f.addScaledVector(b.P, -b.f.dot(b.P) / (rk * rk)).normalize();
    }
  }

  let t = 0;
  const cells = new Map<number, number[]>();
  // a cell of the grid, in a layer: bees on different glasses do not see each other
  const cellOf = (x: number, z: number, layer: number) => layer * 1048576 + Math.floor(x / NEAR + 512) * 1024 + Math.floor(z / NEAR + 512);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3(), s = new THREE.Vector3();

  // ---- on a ball
  const ballCell = (x: number, y: number, z: number, k: number) => (((k * 512 + Math.floor(x / CROWD + 256)) * 512 + Math.floor(y / CROWD + 256)) * 512) + Math.floor(z / CROWD + 256);
  const bn = new THREE.Vector3(), bleft = new THREE.Vector3(), bd = new THREE.Vector3(), baway = new THREE.Vector3();
  const basis = new THREE.Matrix4(), tilt = new THREE.Matrix4();
  /** a bee on the ball: the same wandering, giving way and leaning out of a crowd, in the tangent plane of where it
   * is. Forward is f, its left is up cross forward; a turn is f about its up. */
  function moveBall(b: (typeof bees)[number], dt: number, walking: boolean, ease: (k: number) => number) {
    const rk = radiusOf(b.layer);
    const n = bn.copy(b.P).multiplyScalar(1 / rk), left = bleft.crossVectors(n, b.f);
    let steer = (Math.sin(t * 0.55 + b.seed) * 0.6 + Math.sin(t * 1.5 + b.seed * 2.3) * 0.4) * 1.2;
    let blocked = 0;
    baway.set(0, 0, 0);
    const ix = Math.floor(b.mP.x / CROWD + 256), iy = Math.floor(b.mP.y / CROWD + 256), iz = Math.floor(b.mP.z / CROWD + 256);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const near = cells.get((((b.layer * 512 + ix + dx) * 512 + iy + dy) * 512) + iz + dz);
          if (!near) continue;
          for (const j of near) {
            const o = bees[j];
            if (o === b) continue;
            bd.subVectors(o.mP, b.mP);
            bd.addScaledVector(n, -bd.dot(n)); // along the ground, not through the ball
            const d = bd.length();
            if (d < 1e-4) continue;
            if (d < CROWD) baway.addScaledVector(bd, -(1 - d / CROWD) / d);
            if (d > NEAR) continue;
            const push = 1 - d / NEAR;
            b.P.addScaledVector(bd, -(push / d) * dt * (walking ? 4 : 2));
            const ahead = bd.dot(b.f) / d;
            if (ahead > 0.2) {
              blocked += push * ahead * 1.2;
              steer += (bd.dot(left) > 0 ? -1 : 1) * push * 3.5; // it is on my left: I go right
            }
          }
        }
      }
    }
    const crowded = baway.length();
    if (crowded > 0.6) steer += 0.7 * Math.min(1.5, crowded) * wrap(Math.atan2(baway.dot(left), baway.dot(b.f)));
    b.speed += ((walking ? b.pace * (1 - Math.min(0.75, blocked)) : 0) - b.speed) * ease(4);
    b.turn += ((walking ? steer : 0) - b.turn) * ease(5);
    const a = b.turn * dt;
    b.f.multiplyScalar(Math.cos(a)).addScaledVector(left, Math.sin(a));
    b.P.addScaledVector(b.f, b.speed * dt).normalize().multiplyScalar(rk);
    n.copy(b.P).multiplyScalar(1 / rk);
    b.f.addScaledVector(n, -b.f.dot(n)).normalize(); // and still along the ground
  }

  // ---- in the air
  // A tenth of the bees is always away: one leaves as another lands. A bee out rounds the ball on a great
  // circle of its own (a point on it, moving, which it chases: loops, and no two alike), for a while, then picks a
  // place on the ball, goes to just above it, and comes down. Over the ball it is pushed out, so that it goes round.
  const flyers = BALL ? bees.filter((b) => b.layer === 0) : [];
  let airborne = 0;
  const fa = new THREE.Vector3(), fb = new THREE.Vector3(), fup = new THREE.Vector3();
  const orbitAt = (b: (typeof bees)[number], at: number, out: THREE.Vector3) => {
    const a = b.om * at + b.ph0;
    return out.copy(b.ou).multiplyScalar(Math.cos(a)).addScaledVector(b.ow, Math.sin(a)).multiplyScalar(b.orad);
  };
  function launch(b: (typeof bees)[number], fromGround: boolean) {
    b.air = 1;
    airborne++;
    b.away = t + 7 + 8 * rand();
    fa.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(); // the axis of its round
    b.ou.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    b.ou.addScaledVector(fa, -b.ou.dot(fa)).normalize();
    b.ow.crossVectors(fa, b.ou);
    b.om = (0.3 + 0.35 * rand()) * (rand() < 0.5 ? -1 : 1);
    b.orad = R * (1.7 + 0.9 * rand());
    b.ph0 = rand() * 6.283 - b.om * t;
    b.fsp = 6 + 3 * rand();
    if (fromGround) {
      fb.copy(b.P).normalize();
      b.F.copy(b.P).addScaledVector(fb, 0.3);
      b.V.copy(fb).multiplyScalar(3).addScaledVector(b.f, 2);
    } else {
      orbitAt(b, t, b.F);
      b.V.copy(orbitAt(b, t + 0.1, fa)).sub(b.F).normalize().multiplyScalar(b.fsp);
    }
  }
  function land(b: (typeof bees)[number]) {
    b.P.copy(b.back);
    fb.copy(b.P).normalize();
    b.f.copy(b.V).addScaledVector(fb, -b.V.dot(fb));
    if (b.f.lengthSq() < 1e-4) b.f.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    b.f.addScaledVector(fb, -b.f.dot(fb)).normalize();
    b.speed = 0;
    b.turn = 0;
    b.air = 0;
    airborne--;
    b.rest = t + 4 + 4 * rand();
    b.state = 'pause';
    b.until = t + 1 + 2 * rand();
  }
  function fly(b: (typeof bees)[number], dt: number, ease: (k: number) => number) {
    if (b.air === 1 && t > b.away) {
      b.air = 2;
      b.app = true;
      b.back.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(R);
    }
    const r = b.F.length();
    if (b.air === 1) orbitAt(b, t, fa);
    else if (b.app) {
      fa.copy(b.back).multiplyScalar((R + 2.2) / R); // above its place first, then down
      if (fa.distanceTo(b.F) < 1.2) b.app = false;
    } else fa.copy(b.back).multiplyScalar(1.02);
    fb.subVectors(fa, b.F);
    const dist = fb.length();
    const speed = b.air === 2 ? Math.min(b.fsp, 1.5 + dist * 1.5) : b.fsp;
    fb.multiplyScalar(speed / Math.max(dist, 1e-3));
    if ((b.air === 1 || b.app) && r < R * 1.25) fb.addScaledVector(fa.copy(b.F).multiplyScalar(1 / Math.max(r, 1e-3)), speed * (1.25 - r / R) * 5);
    b.V.addScaledVector(fb.sub(b.V), ease(3));
    b.F.addScaledVector(b.V, dt);
    if (b.F.length() < R * 1.0) b.F.setLength(R);
    if (b.air === 2 && !b.app && b.F.distanceTo(b.back) < 0.5) land(b);
  }

  /** a bee's pose: its row of weights, and where it stands */
  function pose(b: (typeof bees)[number]) {
    // ---- its pose: a row of weights
    const slab = slabs[b.layer], weights = slab.weights, o = b.slot * row;
    weights.fill(0, o, o + row);
    weights[o] = 1;
    const set = (name: string, v: number) => (weights[o + at[name]] = v);
    const g = b.gait, turned = clamp(b.turn / 1.6, -1, 1);
    for (const leg of LEGS) {
      const a = b.phase + (TRIPOD.has(leg) ? 0 : Math.PI);
      set(`leg_${leg}_fwd`, Math.max(0, Math.cos(a)) * 0.8 * g);
      set(`leg_${leg}_back`, Math.max(0, -Math.cos(a)) * 0.8 * g);
      set(`leg_${leg}_lift`, Math.max(0, -Math.sin(a)) * 0.8 * g);
    }
    if (b.fly > 0.01) for (const leg of LEGS) set(`leg_${leg}_back`, Math.max(weights[o + at[`leg_${leg}_back`]], 0.5 * b.fly));
    // cleaning its face with one front foot and then the other
    if (b.groomer && b.still > 0.01) {
      const wipe = Math.sin(t * 5 + b.seed);
      set('leg_fl_lift', Math.max(0, wipe) * 0.9 * b.still);
      set('leg_fr_lift', Math.max(0, -wipe) * 0.9 * b.still);
      set('head_down', 0.35 * b.still);
    }
    // the body bends into a turn, and sways as it walks; standing, the head looks about
    const sway = Math.sin(b.phase), look = Math.sin(t * 0.9 + b.seed * 3) * b.still * (b.groomer ? 0.2 : 0.8);
    set('abdomen_left', Math.max(0, sway) * 0.25 * g + Math.max(0, turned) * 0.5);
    set('abdomen_right', Math.max(0, -sway) * 0.25 * g + Math.max(0, -turned) * 0.5);
    set('head_left', clamp(Math.max(0, turned) * 0.6 + Math.max(0, look), 0, 1));
    set('head_right', clamp(Math.max(0, -turned) * 0.6 + Math.max(0, -look), 0, 1));
    set('head_tilt_l', Math.max(0, Math.sin(t * 0.6 + b.seed * 5)) * 0.4 * b.still);
    set('abdomen_stretch', 0.12 + 0.1 * Math.sin(t * 3.1 + b.seed)); // it breathes with its abdomen
    set('abdomen_down', 0.12 * (1 - b.down) + 0.25 * b.fly);
    set('abdomen_up', 0.35 * b.down + 0.55 * b.fan);
    set('head_down', Math.max(weights[o + at.head_down], 0.75 * b.down));
    set('tongue_out', b.down * Math.max(0, Math.sin(t * 1.3 + b.seed)) * 0.7);
    // antennae never still: feeling ahead as it walks, down into the cell as it looks
    const quick = 5 + (b.seed % 3);
    set('antenna_l_up', (0.35 + 0.35 * Math.sin(t * quick + b.seed)) * (1 - b.down));
    set('antenna_r_up', (0.35 + 0.35 * Math.sin(t * quick + b.seed + 2)) * (1 - b.down));
    set('antenna_l_out', 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2));
    set('antenna_r_out', 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2 + 1.4));
    set('antenna_l_down', 0.8 * b.down);
    set('antenna_r_down', 0.8 * b.down);
    // wings folded over the back, none quite alike; a fanning bee opens and beats them where it stands
    const beat = t * 6.2832 * 13 + b.seed;
    const open = Math.max(b.fan, b.fly);
    set('wing_l_fold', clamp(b.fold + b.askew, 0, 1) * (1 - open));
    set('wing_r_fold', clamp(b.fold - b.askew, 0, 1) * (1 - open));
    for (const side of ['l', 'r']) {
      set(`wing_${side}_up`, Math.max(0, Math.sin(beat)) * (0.6 * b.fan + 0.9 * b.fly));
      set(`wing_${side}_down`, Math.max(0, -Math.sin(beat)) * (0.3 * b.fan + 0.5 * b.fly));
      set(`wing_${side}_twist`, Math.cos(beat) * 0.6 * (b.fan + b.fly));
    }
    set('pollen', b.pollen);

    // ---- where it stands
    if (BALL && b.air) {
      // flying: its z along where it goes, its up as far from the ball as that lets it be, the nose a little up
      fup.copy(b.F).normalize();
      fa.copy(b.V);
      if (fa.lengthSq() < 1e-6) fa.copy(b.f);
      fa.normalize();
      bleft.crossVectors(fup, fa);
      if (bleft.lengthSq() < 1e-6) bleft.set(1, 0, 0);
      bleft.normalize();
      fup.crossVectors(fa, bleft);
      basis.makeBasis(bleft, fup, fa);
      q.setFromEuler(e.set(-0.3 * b.fly, 0, 0));
      m.multiplyMatrices(basis, tilt.makeRotationFromQuaternion(q));
      m.scale(s.setScalar(b.size));
      m.setPosition(b.F.x - fup.x * floor * b.size, b.F.y - fup.y * floor * b.size, b.F.z - fup.z * floor * b.size);
      b.wp.copy(b.F).addScaledVector(fup, 0.4);
    } else if (BALL) {
      // its up the way out of the ball, its z the way it faces, its x (the bee's left) up cross forward
      const n = bn.copy(b.P).multiplyScalar(1 / radiusOf(b.layer));
      bleft.crossVectors(n, b.f);
      basis.makeBasis(bleft, n, b.f);
      q.setFromEuler(e.set(0.16 * b.down, 0, Math.sin(b.phase) * 0.03 * g));
      m.multiplyMatrices(basis, tilt.makeRotationFromQuaternion(q));
      m.scale(s.setScalar(b.size));
      m.setPosition(b.P.x - n.x * floor * b.size, b.P.y - n.y * floor * b.size, b.P.z - n.z * floor * b.size);
      b.wp.copy(b.P).addScaledVector(n, 0.4);
    } else {
      e.set(0.16 * b.down, b.heading, Math.sin(b.phase) * 0.03 * g);
      q.setFromEuler(e);
      m.compose(p.set(b.x, -floor * b.size, b.z), q, s.setScalar(b.size));
      b.wp.set(b.x, 0.4, b.z).applyMatrix4(holders[b.layer].matrixWorld);
    }
    b.local.copy(m);
  }

  function simulate(dt: number) {
    t += dt;
    cells.clear();
    if (BALL && AWAY > 0) {
      // one in the air for every one down
      const want = Math.min(flyers.length, Math.round(AWAY * count));
      for (let n = 0; airborne < want && n < 10; n++) {
        for (let tries = 0; tries < 12; tries++) {
          const b = flyers[Math.floor(rand() * flyers.length)];
          if (b.air || b.hero || t < b.rest) continue;
          launch(b, true);
          break;
        }
      }
    }
    bees.forEach((b, i) => {
      if (b.air) return;
      let c: number;
      if (BALL) {
        b.mP.copy(b.P).addScaledVector(b.f, -MIDDLE * b.size);
        c = ballCell(b.mP.x, b.mP.y, b.mP.z, b.layer);
      } else {
        b.mx = b.x - Math.sin(b.heading) * MIDDLE * b.size;
        b.mz = b.z - Math.cos(b.heading) * MIDDLE * b.size;
        c = cellOf(b.mx, b.mz, b.layer);
      }
      if (!cells.has(c)) cells.set(c, []);
      cells.get(c)!.push(i);
    });
    const ease = (k: number) => 1 - Math.exp(-dt * k);

    bees.forEach((b, i) => {
      b.fly += ((b.air ? 1 : 0) - b.fly) * ease(6);
      if (b.air) {
        fly(b, dt, ease);
        b.speed = 0;
        b.gait += (0 - b.gait) * ease(8);
        b.still += (0 - b.still) * ease(4);
        b.down += (0 - b.down) * ease(4);
        b.fan += (0 - b.fan) * ease(4);
        pose(b);
        return;
      }
      if (t > b.until) {
        const r = rand(), long = rand();
        b.state = r < 0.56 ? 'walk' : r < 0.79 ? 'pause' : r < 0.95 ? 'inspect' : 'fan';
        b.until = t + (b.state === 'walk' ? 3 + 7 * long : b.state === 'pause' ? 1 + 3 * long : 2 + 5 * long);
      }
      const walking = b.state === 'walk';
      if (BALL) moveBall(b, dt, walking, ease);
      else {
        const fx = Math.sin(b.heading), fz = Math.cos(b.heading);

        // where it would go: wandering, back from the rim, and round whoever is in the way
        let steer = (Math.sin(t * 0.55 + b.seed) * 0.6 + Math.sin(t * 1.5 + b.seed * 2.3) * 0.4) * 1.2;
        const rim = COMB ? Math.max(Math.abs(b.x) / hx, Math.abs(b.z) / hz) : Math.hypot(b.x, b.z) / R; // 1 at the edge
        if (rim > 0.85) steer += 2.5 * wrap(Math.atan2(-b.x, -b.z) - b.heading) * smoothstep(rim, 0.85, 1.05);
        let blocked = 0, awayX = 0, awayZ = 0;
        const cx = Math.floor(b.mx / NEAR + 512), cz = Math.floor(b.mz / NEAR + 512), base = b.layer * 1048576;
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const near = cells.get(base + (cx + dx) * 1024 + cz + dz);
            if (!near) continue;
            for (const j of near) {
              if (j === i) continue;
              const o = bees[j], ox = o.mx - b.mx, oz = o.mz - b.mz, d = Math.hypot(ox, oz);
              if (d < 1e-4) continue;
              // a crowd further off is something to walk out of, gently: or they end in knots with bare floor between
              if (d < CROWD) (awayX -= (ox / d) * (1 - d / CROWD)), (awayZ -= (oz / d) * (1 - d / CROWD));
              if (d > NEAR) continue;
              const push = 1 - d / NEAR;
              // nobody stands in anybody: both give, the one walking gives more
              b.x -= (ox / d) * push * dt * (walking ? 4 : 2);
              b.z -= (oz / d) * push * dt * (walking ? 4 : 2);
              const ahead = (ox * fx + oz * fz) / d;
              if (ahead > 0.2) {
                blocked += push * ahead * 1.2;
                steer += (ox * fz - oz * fx > 0 ? -1 : 1) * push * 3.5; // it is on my left: I go right
              }
            }
          }
        }

        const crowded = Math.hypot(awayX, awayZ);
        if (crowded > 0.6) steer += 0.7 * Math.min(1.5, crowded) * wrap(Math.atan2(awayX, awayZ) - b.heading);
        b.speed += ((walking ? b.pace * (1 - Math.min(0.75, blocked)) : 0) - b.speed) * ease(4);
        b.turn += ((walking ? steer : 0) - b.turn) * ease(5);
        b.heading += b.turn * dt;
        b.x += fx * b.speed * dt;
        b.z += fz * b.speed * dt;
        if (COMB) {
          b.x = clamp(b.x, -hx * 1.03, hx * 1.03);
          b.z = clamp(b.z, -hz * 1.03, hz * 1.03);
        }
      }
      // the legs turn by the ground covered, and a little by turning on the spot
      b.phase += ((b.speed / (STRIDE * b.size)) + Math.abs(b.turn) * 0.3) * 6.2832 * dt;
      b.gait += (clamp((b.speed + Math.abs(b.turn) * 0.5) / 0.5, 0, 1) - b.gait) * ease(8);
      b.still += ((b.state === 'pause' ? 1 : 0) - b.still) * ease(4);
      b.down += ((b.state === 'inspect' ? 1 : 0) - b.down) * ease(3);
      b.fan += ((b.state === 'fan' ? 1 : 0) - b.fan) * ease(5);

      pose(b);
    });
  }

  // ---- what each bee wears
  const view = { camera: undefined as THREE.Camera | undefined, height: 800, quality: 4, force: -1 };
  const counts = [0, 0, 0, 0];
  const BOUND = [90, 28]; // pixels to a cm (spent) under which the next sparser body is enough (main.ts: BODY_LOD)
  function dispatch() {
    counts.fill(0);
    for (const slab of slabs) for (const bucket of slab.buckets) bucket.count = 0;
    const cam = view.camera as THREE.PerspectiveCamera | undefined;
    const tanHalf = cam && cam.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) : 0.268;
    for (const b of bees) {
      if (b.hero) {
        counts[3]++;
        continue;
      }
      // its level, by how large it is: a few per cent of give each way, or a bee at a boundary would flicker
      if (view.force >= 1) b.lv = Math.min(3, view.force);
      else if (cam) {
        const d = b.wp.distanceTo(cam.position);
        const spent = (view.height / (2 * tanHalf * Math.max(d, 0.05))) * view.quality / 4;
        if (b.lv === 0) b.lv = spent >= BOUND[0] ? 1 : spent >= BOUND[1] ? 2 : 3;
        else {
          while (b.lv > 1 && spent > BOUND[b.lv - 2] * 1.08) b.lv--;
          while (b.lv < 3 && spent < BOUND[b.lv - 1] * 0.92) b.lv++;
        }
      } else if (b.lv === 0) b.lv = 2;
      if (BALL && b.layer > 0 && view.force < 1) b.lv = 3; // (the inner ball's bees are seen far off, through the tubes, in the dark: the sparsest)
      // (a level whose geometry has not come yet is the nearest that has)
      let use = b.lv;
      while (use > 1 && !have[use - 1]) use--;
      while (use < 3 && !have[use - 1]) use++;
      const slab = slabs[b.layer], bucket = slab.buckets[use - 1], at = bucket.count++;
      const mine = slab.weights.subarray(b.slot * row, (b.slot + 1) * row);
      bucket.weights.set(mine, at * row);
      b.local.toArray(bucket.places.array, at * 16);
      for (let k = 0; k < (use === 1 ? L : 0); k++) {
        bucket.coatWeights.set(mine, (at * L + k) * row);
        bucket.coatPlaces.array.set(bucket.places.array.subarray(at * 16, at * 16 + 16), (at * L + k) * 16);
      }
      counts[use - 1]++;
    }
    for (const slab of slabs) {
      for (const bucket of slab.buckets) {
        const used = bucket.count > 0;
        for (const mesh of bucket.meshes) {
          mesh.count = bucket.count;
          mesh.visible = used;
        }
        if (bucket.coatMesh) {
          bucket.coatMesh.count = bucket.count * L;
          bucket.coatMesh.visible = used;
        }
        if (used) {
          bucket.places.needsUpdate = true;
          bucket.morphs.needsUpdate = true;
          bucket.coatPlaces.needsUpdate = true;
          bucket.coatMorphs.needsUpdate = true;
        }
      }
    }
  }
  function step(dt: number) {
    simulate(dt);
    dispatch();
  }

  // The glass: under each layer a sheet, a hairline ring at its edge and over the bees below it a faint veil. The
  // veil must not touch what the picture says a pixel is (its fourth number, see main.ts: the fluff), so it blends
  // its colour and leaves the alpha alone: over the paper it is nothing. Drawn between the layers' wings: the sheet
  // under layer k after layer k-1's wings and before layer k's.
  if (layout === 'glass' && LAYERS > 1) {
    const veil = new THREE.MeshBasicMaterial({
      // 0.16 a pane, but never so much that the lowest bee, under all the others, is more than 60 % haze
      color: 0xd6e6ee, transparent: true, opacity: Math.min(0.16, 1 - Math.pow(0.4, 1 / (LAYERS - 1))), depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const hairline = new THREE.LineBasicMaterial({ color: 0x8aa0ab, transparent: true, opacity: 0.6, depthWrite: false });
    const wide = R * 1.12;
    const ring = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 128 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * 6.2832) * wide, 0, Math.sin((i / 128) * 6.2832) * wide)));
    const sheet = new THREE.CircleGeometry(wide, 96).rotateX(-Math.PI / 2);
    for (let k = 0; k < LAYERS; k++) {
      const glass = new THREE.Mesh(sheet, veil), edge = new THREE.LineLoop(ring, hairline);
      glass.position.y = edge.position.y = k * GAP - 0.04; // the feet are on it
      glass.renderOrder = edge.renderOrder = 2 * k;
      glass.frustumCulled = edge.frustumCulled = false;
      group.add(glass, edge);
    }
  }

  // The comb: a face of hollow cells, hexagon tubes whose mouths are the face the bees walk on and whose floors are
  // a cell's depth into it. A cell is empty, or part full of honey (the floor is then its surface, not as deep),
  // or capped with wax (a floor at the mouth). All the cells of all the faces are one instanced mesh, and the
  // light is beneath: a cell glows, orange at its mouth, dark down in it, brightest low on the face. And under each
  // gap a lit floor, the bright end of a slot. Light off, it is all dim and cold.
  if (COMB) {
    const w = BEE_LENGTH / CELLS_PER_BEE, rowStep = w * 0.8660254;
    const rows = Math.max(1, Math.floor(faceH / rowStep)), cols = Math.max(1, Math.floor(faceW / w) - 1);
    const { cellsMesh, state, seeds, fill } = cellsOf(w, rows * cols * LAYERS, faceH / 2, -faceH / 2);
    const basis = new THREE.Matrix4(), ex = new THREE.Vector3(), ey = new THREE.Vector3(0, 1, 0), ez = new THREE.Vector3();
    let n = 0;
    for (let k = 0; k < LAYERS; k++) {
      const sign = k % 2 ? -1 : 1; // which way the face looks along x
      ex.set(0, 0, -sign);         // (so the cell's x, y, z are right handed, its z out of the comb into the gap)
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = (c - (cols - 1) / 2 + (r % 2 ? 0.25 : -0.25)) * w, v = (r - (rows - 1) / 2) * rowStep;
          const pick = rand();
          // empty (the light shines through), honey to some height, or capped with wax at the mouth
          fill[n] = pick < 0.46 ? 1 : pick < 0.82 ? 0.2 + 0.55 * rand() : 0.05;
          state[n] = pick < 0.46 ? 0 : pick < 0.82 ? 1 : 2;
          seeds[n] = rand();
          ez.set(sign, 0, 0);
          basis.makeBasis(ex, ey, ez);
          basis.setPosition(faceX(k) - sign * 0.02, v, -sign * u);
          cellsMesh.setMatrixAt(n++, basis);
        }
      }
    }
    group.add(cellsMesh);

    // The comb is a solid thing round its cells: its two ends, and the back of the outermost faces, are wood.
    const wood = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uLight: lightOn, uTop: { value: faceH / 2 }, uBottom: { value: -faceH / 2 } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `
        uniform float uLight, uTop, uBottom;
        varying vec3 vW;
        void main() {
          float g = clamp((uTop - vW.y) / (uTop - uBottom), 0.0, 1.0);
          vec3 col = vec3(0.17, 0.10, 0.045) * mix(0.1, 0.1 + 0.9 * pow(g, 2.2), uLight);
          col = mix(vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.5, 0.65, 1.0), col, uLight);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const slab = (xa: number, xb: number) => {
      // a comb between x = xa and xb: its end plates (both ends of the slot) and, for the outermost, its back
      const width = Math.abs(xb - xa), cx = (xa + xb) / 2;
      for (const zEnd of [-1, 1]) {
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(width, faceH + 0.2), wood);
        plate.position.set(cx, 0, zEnd * (faceW / 2 + w * 0.6));
        plate.frustumCulled = false;
        group.add(plate);
      }
    };
    for (let j = 0; j < gaps - 1; j++) slab(faceX(2 * j + 1), faceX(2 * j + 2)); // between two gaps, back to back
    slab(faceX(0) - CELL_DEPTH, faceX(0)); // the outermost faces, with only their own cells' depth
    if (LAYERS > 1) slab(faceX(LAYERS - 1), faceX(LAYERS - 1) + (LAYERS % 2 ? -1 : 1) * CELL_DEPTH);
    for (const k of new Set([0, LAYERS - 1])) {
      const back = new THREE.Mesh(new THREE.PlaneGeometry(faceW + w * 1.2, faceH + 0.2).rotateY(Math.PI / 2), wood);
      back.position.set(faceX(k) - (k % 2 ? -1 : 1) * (CELL_DEPTH + 0.02), 0, 0);
      back.frustumCulled = false;
      group.add(back);
    }

    const floorGeometry = new THREE.PlaneGeometry(GAPW, faceW).rotateX(-Math.PI / 2);
    const floorMaterial = new THREE.ShaderMaterial({
      uniforms: { uLight: lightOn },
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uLight; void main() { gl_FragColor = vec4(mix(vec3(0.02, 0.03, 0.06), vec3(2.6, 1.7, 0.55), uLight), 1.0); }',
    });
    for (let j = 0; j < gaps; j++) {
      const floorPlate = new THREE.Mesh(floorGeometry, floorMaterial);
      floorPlate.position.set(x0 + j * (GAPW + THICK) + GAPW / 2, -faceH / 2 - 0.03, 0);
      floorPlate.frustumCulled = false;
      group.add(floorPlate);
    }
  }

  // The ball: a cell at every vertex of an icosphere (each with six neighbours, but twelve), the hexagon turned so that
  // a flat faces its first neighbour: all but a dozen sit true to the others. Its mouth is the surface the bees walk on.
  // A ball with another inside it has no floors: its cells are tubes, and the inner shows through.
  if (BALL) {
    const w = BEE_LENGTH / CELLS_PER_BEE;
    type Lattice = { spots: THREE.Vector3[]; neighbours: Set<number>[]; radius: number; open: boolean };
    const lattices: Lattice[] = [];
    for (let k = 0; k < LAYERS; k++) {
      const radius = radiusOf(k);
      const ico = new THREE.IcosahedronGeometry(radius, Math.max(2, Math.round((1.0515 * radius) / w) - 1));
      const at3 = ico.getAttribute('position');
      const ids = new Map<string, number>(), spots: THREE.Vector3[] = [], neighbours: Set<number>[] = [];
      const idOf = (i: number) => {
        const key = `${Math.round(at3.getX(i) * 1e3)},${Math.round(at3.getY(i) * 1e3)},${Math.round(at3.getZ(i) * 1e3)}`;
        if (!ids.has(key)) {
          ids.set(key, spots.length);
          spots.push(new THREE.Vector3(at3.getX(i), at3.getY(i), at3.getZ(i)));
          neighbours.push(new Set());
        }
        return ids.get(key)!;
      };
      for (let f = 0; f < at3.count; f += 3) {
        const tri = [idOf(f), idOf(f + 1), idOf(f + 2)];
        for (let j = 0; j < 3; j++) neighbours[tri[j]].add(tri[(j + 1) % 3]).add(tri[(j + 2) % 3]);
      }
      lattices.push({ spots, neighbours, radius, open: k < LAYERS - 1 });
    }
    const { cellsMesh, state, seeds, fill } = cellsOf(w, lattices.reduce((sum, l) => sum + l.spots.length, 0), R, -R, true);
    const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), cell = new THREE.Matrix4();
    let at = 0;
    for (const { spots, neighbours, radius, open } of lattices) {
      spots.forEach((v, j) => {
        bz.copy(v).normalize();
        // The cell is as wide as the distance to its neighbours (the icosphere's are not all one), and turned to the
        // mean of where they lie (folded to sixths of a turn), so that its flats meet theirs and nothing is between.
        let near = 0, spacing = 0, turn = 0, first = -1;
        const t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
        for (const o of neighbours[j]) {
          bx.subVectors(spots[o], v);
          spacing += bx.length();
          near++;
          bx.addScaledVector(bz, -bx.dot(bz)).normalize();
          if (first < 0) {
            first = o;
            t1.copy(bx);
            t2.crossVectors(bz, t1);
          }
          const a = Math.atan2(bx.dot(t2), bx.dot(t1)), sixth = Math.PI / 3;
          turn += ((((a + sixth / 2) % sixth) + sixth) % sixth) - sixth / 2;
        }
        turn /= near;
        bx.copy(t1).multiplyScalar(Math.cos(turn)).addScaledVector(t2, Math.sin(turn));
        by.crossVectors(bz, bx);
        const grow = (spacing / near / w) * 1.04; // (a little over, so that the rims overlap and no crack is left)
        cell.makeBasis(bx.multiplyScalar(grow), by.multiplyScalar(grow), bz);
        cell.setPosition(bz.x * (radius - 0.02), bz.y * (radius - 0.02), bz.z * (radius - 0.02));
        const pick = rand();
        const full = open && pick < 0.3; // (on a ball with another inside it, most cells are tubes, but some are filled: honey, and a few capped)
        fill[at] = full ? (pick < 0.24 ? 0.12 + 0.35 * rand() : 0.05) : pick < 0.46 ? 1 : pick < 0.82 ? 0.2 + 0.55 * rand() : 0.05;
        state[at] = full ? (pick < 0.24 ? 1 : 2) : open ? 3 : pick < 0.46 ? 0 : pick < 0.82 ? 1 : 2; // (3: no floor)
        seeds[at] = rand();
        cellsMesh.setMatrixAt(at++, cell);
      });
    }
    group.add(cellsMesh);
  }

  // a quarter of them are up from the start
  if (BALL && AWAY > 0) flyers.forEach((b, i) => i % Math.max(1, Math.round(flyers.length / Math.max(1, Math.round(AWAY * count)))) === 0 && airborne < Math.round(AWAY * count) && launch(b, false));

  // let them find room before anyone looks
  holders.forEach((h) => h.updateMatrixWorld(true));
  for (let i = 0; i < 400; i++) simulate(1 / 30);
  dispatch();
  return {
    group, step, refresh: dispatch, view, counts, setGeometry, count, away: () => airborne, lofi: (i) => BALL && bees[i].layer > 0, layers: LAYERS, kind: layout, radius: R, mid: ((LAYERS - 1) * GAP) / 2, top: (LAYERS - 1) * GAP,
    gapX, faceAt: Array.from({ length: LAYERS }, (_, k) => faceX(k)), half: { x: hx, z: hz },
    where: (i, out) => out.copy(bees[i].wp),
    row: (i) => slabs[bees[i].layer].weights.subarray(bees[i].slot * row, (bees[i].slot + 1) * row),
    matrix: (i, out) => out.multiplyMatrices(holders[bees[i].layer].matrixWorld, bees[i].local),
    hide: (i, on) => (bees[i].hero = on),
  };
}
