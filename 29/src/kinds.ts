import * as THREE from 'three';

// The kinds of thing the garden is painted in, each tuned on its own: how long and wide its marks are, how
// much they curl, how wet, how the wind takes them, how worked together they are in the smudge pass, how
// lumpy. A stroke carries its kind (garden.ts, Brush.kind); the shaders read the kind's numbers from
// uniform arrays (stroke.vert.glsl, smudge.ts). ?debug shows each kind in its own colour and tunes them one
// by one (debug.ts); Copy gives the numbers to bake in here.

export type KindTune = {
  /** the marks this much longer, and wider */
  len: number;
  wid: number;
  /** how far a bent mark bends (a straight one stays straight) */
  curl: number;
  /** how soft its edges are, wet into wet */
  wet: number;
  /** how much the wind takes it (0 still), how fast, how much it sways */
  wind: number;
  speed: number;
  sway: number;
  /** how much it goes with the wind rather than along itself */
  across: number;
  /** the smudge pass: how far it reaches, how much, how much the relief catches the light */
  smudge: number;
  amount: number;
  bump: number;
  /** how many lumps on top of it, late (above 1: some before the late years too) */
  lumps: number;
  /** a mark lying on the water, laid for his eye: how far it is laid again for yours, seen from elsewhere (0 as
   * he laid it, 1 drawn along your line of sight, foreshortened as you see the water) */
  relay: number;
  /** a mark lying on the water: how much of its colour is what the water reflects there (the frame before) */
  reflect: number;
  /** its colour: the hue turned (in turns, −0.5…0.5), the saturation ×, the value × */
  hue: number;
  sat: number;
  val: number;
};

/** A layer of a kind's mix: some of its marks laid in another colour, as he laid colours side by side. */
export type MixLayer = {
  /** the colour, and how far a mark of the layer goes to it (1 all the way) */
  colour: string;
  amount: number;
  /** how many of the kind's marks are in it, 0…1 (the layers take their shares in turn: 0.3 and 0.2 is half) */
  share: number;
  /** where: −1 only low down, 0 anywhere, 1 only high up, over `height` metres from the ground */
  gradient: number;
  height: number;
  /** −1 only the marks that lie, 0 any, 1 only those that stand */
  angle: number;
  /** its marks this much longer, and wider */
  len: number;
  wid: number;
};
export const MIX_LAYERS = 3;
const L = (o: Partial<MixLayer> = {}): MixLayer => ({ colour: '#7a5a34', amount: 1, share: 0, gradient: 0, height: 0.5, angle: 0, len: 1, wid: 1, ...o });

export type Kind = {
  name: string;
  /** its colour in the debug view */
  colour: string;
  /** on the water: moves over its face only, and the sky in it lies still */
  water?: boolean;
  /** only its green moves in the wind */
  green?: boolean;
  tune: KindTune;
  /** its mix (MIX_LAYERS layers, those not given laid in none: share 0) */
  mix: MixLayer[];
};
type KindDef = Omit<Kind, 'mix'> & { mix?: Partial<MixLayer>[] };

const T = (o: Partial<KindTune> = {}): KindTune => ({ len: 1, wid: 1, curl: 1, wet: 1, wind: 0, speed: 1, sway: 1, across: 0.3, smudge: 1, amount: 1, bump: 1, lumps: 1, relay: 1, reflect: 0, hue: 0, sat: 1, val: 1, ...o });

// the water's marks: an olive green over most of it, a deeper green a little higher, thinner, an ochre
const WATER_MIX: Partial<MixLayer>[] = [
  { colour: '#536336', amount: 0.81, share: 0.41, height: 1.73 },
  { colour: '#396f2a', amount: 0.56, share: 0.18, gradient: 0.08, wid: 0.65 },
  { colour: '#766732', amount: 0.69, share: 0.27 },
];

const DEFS: KindDef[] = [
  { name: 'Leaf wall', colour: '#2f8f3a', tune: T({ wind: 1, smudge: 1.93, bump: 0.6, hue: 0.07, sat: 0.74, val: 1.05 }),
    // a few broad brown marks in the leaves, and a few of a pale olive
    mix: [
      { colour: '#634a2c', amount: 0.68, share: 0.06, len: 1.22, wid: 2.03 },
      { colour: '#aea64c', share: 0.05 },
    ] },
  { name: 'Banks', colour: '#a3c94a', tune: T({ wid: 0.6, wind: 0.26, speed: 1.16, sway: 0.56, across: 0.6, smudge: 1.87, hue: 0.06, sat: 0.7, val: 1.11 }),
    // brown at the foot of the grass, by the water, and a darker one under it
    mix: [
      { colour: '#7d5a32', amount: 0.85, share: 0.35, gradient: -1, height: 0.35 },
      { colour: '#5a4226', share: 0.18, gradient: -1 },
      { colour: '#61c268', amount: 0.61, share: 0.16 }, // and a bright green anywhere
    ] },
  { name: 'Water', colour: '#2f6fd0', water: true, tune: T({ wind: 0, len: 1.12, wid: 0.39, curl: 2.11, wet: 1.8, reflect: 0.8, hue: 0.18, sat: 0.94 }), mix: WATER_MIX },
  { name: 'Pads', colour: '#38c0b0', water: true, tune: T({ wind: 0.3 }) },
  { name: 'Water flowers', colour: '#f070b0', tune: T({ wid: 1.61, curl: 0.82, wet: 0.86 }) },
  { name: 'Bridge', colour: '#7fe0e0', tune: T({ wid: 1.12, curl: 1.63, wet: 1.82, smudge: 2.91, amount: 1.67, bump: 0.88, lumps: 1.07 }) },
  { name: 'Willow', colour: '#e0d040', tune: T({ wind: 1.3, across: 0.8 }) },
  // the way up to the house: its gravel, and the grass beside it (and what is in no other kind)
  { name: 'Path', colour: '#d08a3a', green: true, tune: T({ wind: 0.35 }) },
  { name: 'Rose arches', colour: '#d03a4a', tune: T({ wind: 0.2, across: 0.15 }) },
  { name: 'Rose beds', colour: '#f0a0a0', green: true, tune: T({ wind: 0.25 }) },
  { name: 'Bushes', colour: '#5a7a2a', green: true, tune: T({ wind: 0.8 }) },
  { name: 'House', colour: '#f0e0b0', tune: T() },
  { name: 'Sky', colour: '#c8d8f0', tune: T() },
  // (its marks few and far between: wider, reflecting less, the mix's colours less than half the way)
  { name: 'East water', colour: '#4a3ad0', water: true, tune: T({ wind: 0, len: 1.1, wid: 2.95, curl: 1.38, wet: 1.8, relay: 0.94, reflect: 0.61, hue: 0.3, sat: 0.94 }),
    mix: WATER_MIX.map((l, j) => ({ ...l, amount: [0.37, 0.36, 0.39][j] })) },
  { name: 'East pads', colour: '#20a070', water: true, tune: T({ wind: 0.3, len: 0.5, wid: 0.32, wet: 0.52, smudge: 1.27, amount: 1.22, bump: 0.32 }) },
  { name: 'East lawn', colour: '#c0e070', tune: T({ len: 2.64, wid: 0.85, curl: 1.72, wet: 2.47, wind: 0, across: 0.6, smudge: 1.88, amount: 1.09, bump: 0, sat: 0.83 }) },
  { name: 'East reeds', colour: '#708a30', tune: T({ wind: 0.8, across: 0.6 }) },
  { name: 'East trees', colour: '#1a5a4a', green: true, tune: T({ wind: 0.8, len: 0.78, wid: 1.92, smudge: 1.86, lumps: 1.16 }) },
  { name: 'East bridge', colour: '#a0f0c0', tune: T() },
  // the allée: the borders the arches spring from (red on the right, blue on the left), and the nasturtiums
  // creeping in over its gravel
  { name: 'Borders', colour: '#b0306a', green: true, tune: T({ wind: 0.35 }) },
  { name: 'Nasturtiums', colour: '#f0a020', green: true, tune: T({ wind: 0.25 }) },
];
export const KINDS: Kind[] = DEFS.map((d) => ({ ...d, mix: Array.from({ length: MIX_LAYERS }, (_, j) => L(d.mix?.[j])) }));

/** The kinds by name, for the brush. */
export const KIND = {
  leafWall: 0, banks: 1, water: 2, pads: 3, flowers: 4, bridge: 5, willow: 6, way: 7, arches: 8, beds: 9, bushes: 10, house: 11, sky: 12,
  eastWater: 13, eastPads: 14, eastLawn: 15, eastReeds: 16, eastTrees: 17, eastBridge: 18, borders: 19, nasturtiums: 20,
} as const;

/** How many kinds the shaders hold (their uniform arrays are this long). */
export const KIND_COUNT = KINDS.length;


/** The kinds' numbers as the stroke shaders take them (stroke.vert.glsl, stroke.frag.glsl). */
export function kindUniforms() {
  const v4 = () => Array.from({ length: KIND_COUNT }, () => new THREE.Vector4());
  // (the colours as written: the paint is not colour managed)
  // the mix: a row a kind, three texels a layer (colour and amount; share, gradient, height, angle; length, width)
  const mix = new THREE.DataTexture(new Float32Array(MIX_LAYERS * 3 * KIND_COUNT * 4), MIX_LAYERS * 3, KIND_COUNT, THREE.RGBAFormat, THREE.FloatType);
  const u = { uMix: { value: mix }, uKA: { value: v4() }, uKB: { value: v4() }, uKC: { value: v4() }, uKD: { value: v4() }, uKS: { value: v4() }, uSolo: { value: -1 }, uKindColour: { value: KINDS.map((k) => new THREE.Color().setStyle(k.colour, THREE.LinearSRGBColorSpace)) } };
  applyKinds(u);
  return u;
}
export type KindUniforms = ReturnType<typeof kindUniforms>;

/** Send the kinds' numbers to the shaders, after a change; `hidden`, the kinds not drawn at all (?debug). */
export function applyKinds(u: Pick<KindUniforms, 'uMix' | 'uKA' | 'uKB' | 'uKC' | 'uKD' | 'uKS'>, hidden: ReadonlySet<number> = new Set()) {
  KINDS.forEach((k, i) => {
    const t = k.tune;
    u.uKA.value[i].set(t.len, t.wid, t.curl, t.wet);
    u.uKB.value[i].set(t.wind, t.speed, t.sway, t.across);
    u.uKC.value[i].set(k.water ? 1 : 0, k.green ? 1 : 0, t.lumps, t.relay);
    u.uKD.value[i].set(t.hue, t.sat, t.val, hidden.has(i) ? 1 : 0);
    u.uKS.value[i].set(t.smudge, t.amount, t.bump, t.reflect);
    const data = u.uMix.value.image.data as Float32Array, c = new THREE.Color();
    k.mix.forEach((l, j) => {
      c.setStyle(l.colour, THREE.LinearSRGBColorSpace);
      data.set([c.r, c.g, c.b, l.amount, l.share, l.gradient, l.height, l.angle, l.len, l.wid, 0, 0], (i * MIX_LAYERS * 3 + j * 3) * 4);
    });
  });
  u.uMix.value.needsUpdate = true;
}

/** For the smudge pass, which knows a pixel only by its group: the kind of each group, as a texture. */
export function kindOfGroupTexture(groupKind: Uint8Array) {
  const t = new THREE.DataTexture(groupKind, groupKind.length, 1, THREE.RedFormat, THREE.UnsignedByteType);
  t.needsUpdate = true;
  return t;
}
