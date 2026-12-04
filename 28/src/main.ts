// A honeybee (model/bee.py -> public/bee.glb) with no skeleton: every pose is a morph target, and the page only
// mixes them. This is the bench for looking at them: a slider per target, a few poses, and two loops (fly, walk)
// that drive the targets the way an animation would. The fur is made here, in three layers: a painted ground, quads
// wearing painted tufts, and hairs (?nofur for the ground alone), fewer of the last two the smaller the bee is seen.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeHive, lightOn, type Hive } from './hive';
import { makePost, gpuMs } from './post';
import { noiseTexture } from './noise';
import { makeBuzz } from './buzz';
import { makeFloaters } from './floaters';
import { makeField, FIELD, wobble } from './field';
import { makeLabels, type Labels } from './labels';
import { makeFlowers, seeded, meadowSpecies, complete, LAYOUT, FLOWER_LOD, flowerCull, flowerTime, flowerCam, flowerPaper, flowerPaperDrawn, MEADOW, SAVED, SAVED_V, type Saved, type Species } from './flowers';

const query = new URLSearchParams(location.search);
// Lite, on a phone or a tablet (a finger for a pointer; ?lite to see it here, ?lite=0 for the full one there): the
// flowers whole only up close, no occlusion, the post chain's blurs with fewer taps, 2x msaa, 3 heroes
const LITE = query.has('lite') ? query.get('lite') !== '0' : matchMedia('(pointer: coarse)').matches;
// The hive is where it lands: 1000 bees on a ball (hive.ts; 600 lite), ?hive=N for another number. ?detail is the one bee on its bench.
const crowd = query.has('detail') ? 0 : Number(query.get('hive')) || (LITE ? 600 : 1000); // (lite: a phone steps 600 in the time)
// ?turn=N: how fast the ball turns about its axis, the camera still (6 degrees a second at 1; 0.5 is a turn in two minutes; 0 for none)
const TURN = Number(query.get('turn') ?? (crowd === 1 ? 0 : 0.5)); // (one bee, for looking at, holds still)
// What the post chain does, live (the `post` section of the bench; ?dof=, ?ssao=, ?look=, ?debug= are where they start)
const tune = {
  dof: Number(query.get('dof') ?? (crowd ? 1 : 0)), // blur away from the focus, 0 none
  ssao: Number(query.get('ssao') ?? (crowd && !LITE ? 1.8 : 0)), // dark in creases (none lite)
  look: Number(query.get('look') ?? (crowd ? 0.2 : 0)), // the colour grade, bloom and vignette (half what it was: less is more)
  focus: 0, // cm, moved from where it is (the bees' backs on the ball): plus further from the camera (the hive too: the ball and its bees always sharp)
  dim: crowd > 1 && query.has('dark') ? 1 : 0, // how dark what is far from the hive goes (only in the warm dark room)
  debug: Number(query.get('debug')) || 0, // 0 the picture, 1 how much each pixel blurs, 2 how far it is
};
const balls = Math.max(1, Math.min(2, Math.floor(Number(query.get('balls') ?? 1)) || 1)); // ?balls=2: two balls, one inside the other (one is the default)
let hive: Hive | undefined;
// the field notes on the bees (labels.ts): on as the page opens (?notes=0 off), the button top right or i switches
// them; none in the dance nor in the field, nor with ?clean
let notes: Labels | undefined, notesOn = query.get('notes') !== '0';
let meadow: ReturnType<typeof makeFlowers> | undefined; // (the flowers round the hive, that the foragers fly out to)
let meadowSaved: Saved | undefined; // (in dev, what the flower lab saved, if it did: its seed, species and layout)
let meadowRadii = Number(query.get('meadow')) || MEADOW; // (?meadow=: so many radii of the ball out)
if (query.has('flowerlod')) FLOWER_LOD.px = Number(query.get('flowerlod')); // (?flowerlod=N: whole from N px tall, 0 all whole)
else if (LITE) FLOWER_LOD.px = 2000; // (lite: whole only right up close, half the triangles)
if (query.get('cull') === '0') flowerCull.value = 0; // (?cull=0: every flower drawn, those behind the camera too)
/** the meadow's species as tuned on the panel (?debug): each one's stem, flowers and how many of it, times as set,
 * and whether it is alone (solo) or gone (mute; both only shown, the meadow the same) */
type Tweak = { stem: number; size: number; amount: number; solo: boolean; mute: boolean };
const untweaked = (): Tweak => ({ stem: 1, size: 1, amount: 1, solo: false, mute: false });
let tweaks: Tweak[] = [];
const meadowBase = () => (meadowSaved?.species ?? meadowSpecies()).map(complete);
const meadowSeed = () => meadowSaved?.seed ?? (Number(query.get('flowerseed')) || 7);
/** a species as tuned: what it would be set to (to copy into the known ones) */
const tuned = (sp: Species, t: Tweak = untweaked()): Species =>
  ({ ...sp, height: +(sp.height * t.stem).toFixed(2), size: +(sp.size * t.size).toFixed(2), common: +(sp.common * t.amount).toFixed(2) });
/** each species' meshes shown as the panel says: the soloed ones alone, if any are; else all but the muted */
function showSpecies() {
  if (!meadow) return;
  const solo = tweaks.some((t) => t.solo);
  for (const m of meadow.group.children) {
    const t = tweaks[m.userData.kind];
    if (t) m.visible = solo ? t.solo : !t.mute;
  }
}
/** the meadow round the hive, `radii` of its ball out, made again when the panel moves it (the same seed: the same
 * plants, so a bee flying to one still finds it), shown and worked as the one before was */
function plantMeadow(radii: number) {
  if (!hive) return;
  const base = meadowBase();
  if (tweaks.length !== base.length) tweaks = base.map(untweaked);
  const shown = meadow ? meadow.group.visible : !demo, working = meadow ? hive.view.forage === meadow : !demo;
  if (meadow) {
    hive.group.remove(meadow.group);
    meadow.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(), (o.material as THREE.Material).dispose(); });
  }
  meadowRadii = radii;
  meadow = makeFlowers(hive.radius * radii, seeded(meadowSeed()), base.map((sp, i) => tuned(sp, tweaks[i])), meadowSaved?.layout);
  hive.group.add(meadow.group);
  meadow.group.visible = shown;
  showSpecies();
  if (working) hive.view.forage = meadow;
}
// ---- the field (field.ts): the meadow unwrapped, flat and endless, flown over. g goes there and back, ?field opens there.
// Made the first time it is asked for, from the meadow's species as they are; the hive holds still while it is shown
// (its clock and the camera's place kept, so coming back is to where it was left)
let field: ReturnType<typeof makeField> | undefined, fieldFocus = 10;
const FIELD_BLUR = Number(query.get('blur') ?? 0.05); // (the field's motion blur: s the shutter is open, a twentieth; ?blur=0 none)
const FIELD_SKY = new THREE.Color(query.has('sky') ? `#${query.get('sky')}` : FIELD.sky); // (the field's sky, ?sky=ffffff another)
const fieldWas = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 30, far: 200 };
function setField(on: boolean) {
  if (!hive || demo) return;
  if (on && !field) {
    field = makeField(scene.environment, hive.radius * meadowRadii, meadowBase().map((sp, i) => tuned(sp, tweaks[i])), meadowSeed(), meadowSaved?.layout);
    field.hand(canvas);
  }
  if (!field || field.on.value === on) return;
  field.on.value = on;
  controls.enabled = !on;
  if (on) {
    if (openOn) endOpening(false);
    fieldWas.pos.copy(camera.position), fieldWas.quat.copy(camera.quaternion), (fieldWas.fov = camera.fov), (fieldWas.far = camera.far);
    (camera.fov = FIELD.fov), (camera.far = FIELD.tile);
  } else {
    camera.position.copy(fieldWas.pos), camera.quaternion.copy(fieldWas.quat), (camera.fov = fieldWas.fov), (camera.far = fieldWas.far);
  }
  camera.updateProjectionMatrix();
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyG' && !(e.target instanceof HTMLInputElement) && !e.metaKey && !e.ctrlKey) setField(!field?.on.value);
});
// ---- the hum (buzz.ts): a browser lets a page make sound only after a touch, so the page opens on a frosted card in
// the middle, BEES MAKE SOUND (as day 25's), and the tap that takes it away starts it; any other first touch on the
// scene does too. The round button top right (a speaker, struck through when off) and the m key then switch it.
// ?mute starts it off, with no card; ?clean, ?nocard and a script driving the page get none either.
const buzz = crowd ? makeBuzz() : undefined;
// The demo (the dance to the song, about/script.md) is hidden: ↑ ↑ ↓ ↓ ← → ← → B A starts it, from the top, with
// its song. ?demo (or ?at=N, to look at a part of it) starts it at once, on the page's clock until a touch starts the song.
let demo = !!crowd && (query.has('demo') || query.has('at'));
let saySound = () => {};
if (buzz) {
  buzz.muted = query.has('mute');
  const SPEAKER = '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>', WAVES = '<path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>';
  const sound = document.createElement('button');
  sound.type = 'button';
  sound.className = 'sound';
  sound.title = 'Sound on or off (m)';
  const say = () => {
    const on = buzz.started && !buzz.muted;
    sound.classList.toggle('off', !on);
    sound.setAttribute('aria-pressed', String(on));
    sound.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}${on ? WAVES : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'}</svg>`;
  };
  const toggle = () => {
    if (!buzz.started) buzz.muted = false;
    else buzz.muted = !buzz.muted;
    buzz.start();
    say();
  };
  sound.onclick = toggle;
  saySound = say;
  say();
  document.body.append(sound);
  if (!buzz.muted && !query.has('clean') && !query.has('nocard') && !navigator.webdriver) {
    const card = document.createElement('div');
    card.className = 'soundcard';
    card.innerHTML = `<div class="card"><svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}${WAVES}</svg><b>Bees make sound</b><i lang="ja">サウンドオンで体験</i><span class="choose"><button type="button" class="ok">OK</button><button type="button" class="hush">Mute</button></span></div>`;
    // OK (or a tap on the card, or a key) starts the hum, being a press; Mute (or Esc) leaves it off. Either does nothing else
    const lift = (on: boolean) => {
      if (card.classList.contains('gone')) return;
      card.classList.add('gone');
      window.removeEventListener('keydown', key);
      window.setTimeout(() => card.remove(), 500);
      buzz.muted = !on;
      if (on) {
        if (demo) buzz.song();
        buzz.start();
      }
      say();
    };
    const key = (e: KeyboardEvent) => lift(e.key !== 'Escape');
    card.addEventListener('pointerdown', (e) => e.stopPropagation());
    card.addEventListener('pointerup', (e) => e.stopPropagation());
    card.addEventListener('click', (e) => lift(!(e.target as Element).closest('.hush')));
    window.addEventListener('keydown', key);
    document.body.append(card);
  }
  const first = (e: Event) => {
    if ((e.target as Element | null)?.closest?.('.sound')) return;
    window.removeEventListener('pointerdown', first);
    if (demo) buzz.song();
    if (!buzz.muted) buzz.start();
    say();
  };
  window.addEventListener('pointerdown', first);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) toggle();
  });
}
// ?pause, the space bar or p, or the bench's button: everything holds still, and can still be looked round
let paused = query.has('pause');
const pauseButtons: HTMLButtonElement[] = [];
function pause(on = !paused) {
  paused = on;
  for (const b of pauseButtons) b.textContent = paused ? 'play' : 'pause';
}
function pauseButton() {
  const b = document.createElement('button');
  b.textContent = paused ? 'play' : 'pause';
  b.onclick = () => pause();
  pauseButtons.push(b);
  return b;
}
window.addEventListener('keydown', (e) => {
  if ((e.code !== 'Space' && e.code !== 'KeyP') || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  pause();
});
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: Number(query.get('fluff') ?? 1) <= 0 }); // (the post chain draws to its own multisampled buffer: the window's needs none)
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.setClearColor(0xe8e3d6);

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
sun.position.set(2, 4, 3);
// and one from the other side, lower, so neither flank of the bee is in the dark
const fill = new THREE.DirectionalLight(0xfff6e8, 0.7);
fill.position.set(-3, 1.5, 2.5);
scene.add(sun, fill);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
camera.position.set(2.6, 1.3, 2.9);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.1, -0.2);
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 100; // far enough to see the coat thin out (the level of detail)
// How large the bee is seen, 1 as the page opens: the camera stands so many times further off. ?scale=0.25, or
// the bench's slider, which goes in these steps so two sizes are easily held against each other.
let HOME = camera.position.distanceTo(controls.target);
const SCALES = [1, 0.75, 0.5, 0.35, 0.25, 0.15, 0.1, 0.05];
let nearest = 0; // (the nearest the wheel takes the camera to the hive, cm; a camera put nearer by a script stays there)
let home = HOME; // the distance that is scale 1: as the page opens, or where a reference's photographer stood
function seen(scale: number) {
  camera.position.sub(controls.target).setLength(home / scale).add(controls.target);
}
if (query.has('scale')) seen(Number(query.get('scale')) || 1);
// ?far=: from so many cm away
if (query.has('far')) camera.position.sub(controls.target).setLength(Number(query.get('far'))).add(controls.target);

// ---- the bee ---------------------------------------------------------------------------------------------------------------
type Weights = Record<string, number>;
const parts: THREE.Mesh[] = []; // one mesh per material, all with the same targets
let names: string[] = [];
const now: Weights = {}; // what is on the mesh
const goal: Weights = {}; // what a pose asks for; `now` eases to it

const LEGS = ['fl', 'fr', 'ml', 'mr', 'hl', 'hr'];
const TRIPOD = new Set(['fl', 'mr', 'hl']); // the three feet that move together; the other three are half a step behind
const FOLDED: Weights = { wing_l_fold: 1, wing_r_fold: 1 };
const POSES: Record<string, Weights> = {
  rest: {},
  fold: FOLDED,
  fly: { legs_tuck: 1, abdomen_down: 0.7, head_down: 0.15, antenna_l_up: 0.8, antenna_r_up: 0.8 },
  // fly, held still at the top of a stroke
  hover: { legs_tuck: 1, wing_l_up: 1, wing_r_up: 1, abdomen_down: 0.8, head_down: 0.2, antenna_l_up: 0.8, antenna_r_up: 0.8, pollen: 1 },
  walk: FOLDED,
  sting: { ...FOLDED, abdomen_down: 1, abdomen_stretch: 1, head_down: 0.8, mandibles_open: 1 },
  feed: { ...FOLDED, tongue_out: 1, head_down: 0.5, antenna_l_down: 1, antenna_r_down: 1, abdomen_up: 0.6 },
  look: { ...FOLDED, head_right: 1, head_tilt_l: 0.5, antenna_l_up: 1, antenna_r_out: 1, leg_fr_lift: 1 },
};
let mode = 'manual';
let clock = 0;

function mark(name: string) {
  mode = name;
  document.querySelectorAll<HTMLButtonElement>('.bench button[data-pose]').forEach((b) => b.classList.toggle('on', b.dataset.pose === name));
}

function pose(name: string) {
  if (!POSES[name]) return;
  mark(name);
  for (const n of names) goal[n] = POSES[name][n] ?? 0;
}

/** a slider was touched: whatever was driving lets go, and the bee stays as it is */
function manual() {
  if (mode === 'manual') return;
  mark('manual');
  for (const n of names) goal[n] = now[n];
}

/** the loops: written over the pose each frame, the way an animation would drive the targets */
function drive(t: number) {
  if (mode === 'fly') {
    // a stroke is up and down; the blade pitches as it turns round at either end
    const a = t * Math.PI * 2 * 11;
    for (const side of ['l', 'r']) {
      goal[`wing_${side}_up`] = Math.max(0, Math.sin(a));
      goal[`wing_${side}_down`] = Math.max(0, -Math.sin(a));
      goal[`wing_${side}_twist`] = Math.cos(a) * 0.9;
    }
    goal.abdomen_down = 0.7 + 0.1 * Math.sin(t * 3);
    goal.abdomen_left = Math.max(0, Math.sin(t * 1.7)) * 0.2;
    goal.abdomen_right = Math.max(0, -Math.sin(t * 1.7)) * 0.2;
  } else if (mode === 'walk') {
    // two tripods, half a step apart: a foot goes back on the ground and comes forward in the air
    LEGS.forEach((leg) => {
      const a = t * Math.PI * 2 * 2.2 + (TRIPOD.has(leg) ? 0 : Math.PI);
      goal[`leg_${leg}_fwd`] = Math.max(0, Math.cos(a)) * 0.8;
      goal[`leg_${leg}_back`] = Math.max(0, -Math.cos(a)) * 0.8;
      goal[`leg_${leg}_lift`] = Math.max(0, -Math.sin(a)) * 0.8;
    });
    const sway = Math.sin(t * Math.PI * 2 * 2.2);
    goal.abdomen_left = Math.max(0, sway) * 0.3;
    goal.abdomen_right = Math.max(0, -sway) * 0.3;
    goal.antenna_l_up = 0.5 + 0.5 * Math.sin(t * 7);
    goal.antenna_r_up = 0.5 + 0.5 * Math.sin(t * 7 + 2);
  }
}

function step(dt: number) {
  clock += dt;
  drive(clock);
  const looping = mode === 'fly' || mode === 'walk';
  const k = 1 - Math.exp(-dt * (looping ? 40 : 9));
  names.forEach((n, i) => {
    now[n] += (goal[n] - now[n]) * k;
    for (const part of parts) part.morphTargetInfluences![i] = now[n];
    const slider = sliders[n];
    if (slider && document.activeElement !== slider) slider.value = String(now[n]);
  });
  for (const hair of hairs) hair.names.forEach((n, j) => (hair.mesh.morphTargetInfluences![j] = now[n]));
  if (shells?.visible) {
    // an instanced mesh takes its targets a row an instance: every shell the same row
    const rows = shells.morphTexture!.image.data as Float32Array, row = names.length + 1;
    rows[0] = 1;
    names.forEach((n, i) => (rows[i + 1] = now[n]));
    for (let k = 1; k < LOD.shell.most; k++) rows.copyWithin(k * row, 0, row);
    shells.morphTexture!.needsUpdate = true;
  }
}

let body: THREE.Mesh | undefined;
let eyes: THREE.Mesh | undefined;
let root: THREE.Object3D | undefined;
let coatPicture: { paint: THREE.Texture; relief: THREE.Texture } | undefined, plushPicture: typeof coatPicture; // painted once, whoever asks
// The hair as modelled is a clean yellow gold; a bee's is deeper, amber and honey, and dark at the root. One grade
// over everything that is hair (the painted coats, the shells, the tufts, the hairs): how much of its colour it
// keeps, how bright, and how far towards amber. ?grade=0.85,0.62,0.2. And hair glows where light comes through it,
// at the edge of the coat seen against the light: a rim of gold (?glow=0.8). With them goes the shade baked in the
// file (_AO): dark where shell meets shell and underneath, on the shell and on whatever hair grows there.
const graded = query.get('grade')?.split(',').map(Number) ?? [];
const grade = { value: new THREE.Vector3(graded[0] ?? 0.85, graded[1] ?? 0.62, graded[2] ?? 0.2) };
const glow = { value: Number(query.get('glow') ?? 0.8) };
const GRADE = `
  uniform vec3 uGrade;
  uniform float uGlow;
  vec3 beeGrade(vec3 c) {
    return mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, uGrade.x) * uGrade.y * mix(vec3(1.0), vec3(1.1, 0.84, 0.5), uGrade.z);
  }
  // The back of the thorax, from where it is (the same formula as in model/bee.py, evaluated per pixel so its edge is
  // round and not the zigzag of the mesh): 0 off it, 1 on it; its bare middle (the scutum); and the narrow ring just
  // outside that, where the fur is black at the root.
  float beeBack(vec3 p) {
    float b = clamp(((p.y - 0.01) / 0.225 + 0.2) / 0.5, 0.0, 1.0) * clamp((1.05 - abs(p.z / 0.255 - 0.05)) / 0.4, 0.0, 1.0);
    return b * b * (3.0 - 2.0 * b);
  }
  float beeCore(vec3 p) { float c = clamp((beeBack(p) - 0.6) / 0.35, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
  float beeRing(vec3 p) { return smoothstep(0.25, 0.6, beeBack(p)) * (1.0 - beeCore(p)) * smoothstep(-0.12, -0.05, p.z); }
  // how much the hair lights itself (light let in among it): all of it with the light on, a third with it off
  float beeSelf() { return 0.35 + 0.65 * clamp(uGlow / 0.8, 0.0, 1.0); }
  // light through hair at the edge of the coat
  vec3 beeRim(vec3 c, vec3 n, vec3 toEye) {
    float edge = 1.0 - abs(dot(normalize(n), normalize(toEye)));
    return c * vec3(1.35, 1.05, 0.55) * edge * edge * uGlow;
  }`;

// ---- the abdomen's coat ------------------------------------------------------------------------------------------------------
// A picture, painted here when the page opens: across it is once round the abdomen, from the belly and back to it,
// and down it are the six plates, front to rear, a strip each. First the shell (the band across the front of each
// plate, amber on the first three, the rest black, mottled, a lip at the rear), then some thirty thousand hairs,
// each a thin stroke lying backwards, brown at its root and straw at its tip, the rearmost first so that each row
// lies over the roots of the one behind. Thick in the bands, where they hang over the edge as a fringe, and a few
// short dusky ones on the bare part. A second canvas takes the same strokes in white: how much hair is where, which
// is the relief, and where the shell is not polished. Colour and that go to the shader as one texture.
function abdomenCoat() {
  const W = 2048, H = 1024, strip = H / 6;
  const sheet = (fill: string) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!; // (drawn on the chip and handed to it as it is: never read back, which drew it all on the cpu)
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, H);
    return ctx;
  };
  const paint = sheet('#0c0806'), relief = sheet('#000');
  let seed = 2811;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // how much of each plate its band covers: a narrow stripe of hair at the front of a plate that is mostly dark
  // and polished (model/bee.py bands the plates the same)
  const BAND = [1, 0.3, 0.28, 0.26, 0.25, 0.25];
  type Hair = { x: number; y: number; dx: number; length: number; bend: number; wide: number; root: string; tip: string };
  const coat: Hair[] = [];

  for (let k = 0; k < 6; k++) {
    const top = k * strip, band = BAND[k] * strip;
    // the band, its rear edge a little uneven, paler where it starts
    const tone = paint.createLinearGradient(0, top, 0, top + band);
    tone.addColorStop(0, k < 3 ? '#a05f18' : '#5e4622');
    tone.addColorStop(1, k < 3 ? '#6a3a10' : '#33240f');
    paint.fillStyle = tone;
    paint.beginPath();
    paint.moveTo(0, top);
    paint.lineTo(W, top);
    for (let x = W; x >= 0; x -= 16) paint.lineTo(x, top + band + (k ? (rand() - 0.5) * 10 : 0));
    paint.fill();
    // mottled, and the lip at the rear of the plate in its own shade
    for (let i = 0; i < 500; i++) {
      paint.fillStyle = rand() > 0.5 ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 190, 90, 0.05)';
      paint.beginPath();
      paint.ellipse(rand() * W, top + rand() * strip, 6 + rand() * 26, 4 + rand() * 12, 0, 0, 7);
      paint.fill();
    }
    paint.fillStyle = 'rgba(0, 0, 0, 0.55)';
    paint.fillRect(0, top + strip - 5, W, 5);

    // the hairs of this plate: of its band (the first plate is all band, but under the plush, so fewer), and of the bare part
    const thick = k ? 3400 : 2600;
    for (let i = 0; i < thick; i++) {
      const pale = rand(), light = rand() > 0.85;
      coat.push({
        x: rand() * W, y: top + rand() * band * 1.04, dx: (rand() - 0.5) * 16, length: k ? 16 + rand() * 20 : 24 + rand() * 30, bend: (rand() - 0.5) * 10, wide: 0.9 + rand() * 0.8,
        root: 'rgba(96, 54, 16, 0.9)',
        tip: light ? 'rgba(246, 228, 180, 0.95)' : `rgba(${215 + pale * 25}, ${152 + pale * 45}, ${62 + pale * 50}, 0.95)`,
      });
    }
    for (let i = 0; k && i < 1300; i++) {
      coat.push({
        x: rand() * W, y: top + band + rand() * (strip - band - 12), dx: (rand() - 0.5) * 12, length: 10 + rand() * 18, bend: (rand() - 0.5) * 6, wide: 0.8 + rand() * 0.5,
        root: 'rgba(24, 14, 6, 0.9)', tip: `rgba(${95 + rand() * 45}, ${62 + rand() * 30}, 28, 0.6)`,
      });
    }
  }

  coat.sort((a, b) => b.y - a.y);
  paint.lineCap = relief.lineCap = 'round';
  for (const h of coat) {
    // twice where it crosses the edge of the sheet, which is the belly
    for (const shift of h.x + h.dx < 12 ? [0, W] : h.x + h.dx > W - 12 ? [0, -W] : [0]) {
      const x = h.x + shift;
      for (const [ctx, root, tip, wide] of [[paint, h.root, h.tip, h.wide], [relief, 'rgba(255, 255, 255, 0.45)', 'rgba(255, 255, 255, 0.95)', h.wide + 0.5]] as const) {
        const along = ctx.createLinearGradient(x, h.y, x + h.dx, h.y + h.length);
        along.addColorStop(0, root);
        along.addColorStop(0.45, tip);
        along.addColorStop(1, tip);
        ctx.strokeStyle = along;
        ctx.lineWidth = wide;
        ctx.beginPath();
        ctx.moveTo(x, h.y);
        ctx.quadraticCurveTo(x + h.dx * 0.5 + h.bend, h.y + h.length * 0.5, x + h.dx, h.y + h.length);
        ctx.stroke();
      }
    }
  }

  return { paint: canvasTexture(paint, true), relief: canvasTexture(relief, true, false) };
}

/** a canvas as it is, as a texture (the colour sRGB; the relief, how much hair, as data) */
function canvasTexture(ctx: CanvasRenderingContext2D, repeat: boolean, colour = true) {
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.flipY = false; // (as the data it was before: row 0 at v 0)
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  if (repeat) texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

// ---- the plush: its ground, and its tufts -------------------------------------------------------------------------------------
// Fur is built in three layers, coarse to fine, and they must be one colour or the layers show: so every one of
// them is a hair's own tone (the file's _FURCOL, by where it grows) times the same scale from root to tip, dark and
// red at the root, the tone itself from halfway, and that scale is all these two pictures hold.
const ROOT = 'rgb(124, 93, 60)', SHADE = 'rgb(69, 48, 29)'; // a hair's root, and the dark between the hairs, as that scale
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sheet(W: number, H: number, fill?: string, read = true) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: read })!; // (one never read back is drawn on the chip)
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, H);
  }
  return ctx;
}

/** a canvas as a texture; its alpha is another canvas's red, or its own */
function asTexture(paint: CanvasRenderingContext2D, alpha?: CanvasRenderingContext2D, repeat = false) {
  const { width: W, height: H } = paint.canvas;
  const rgb = paint.getImageData(0, 0, W, H).data, other = alpha?.getImageData(0, 0, W, H).data;
  for (let i = 0; i < rgb.length; i += 4) {
    if (other) rgb[i + 3] = other[i];
    else if (!rgb[i + 3]) (rgb[i] = 225), (rgb[i + 1] = 215), (rgb[i + 2] = 195); // nothing here: but not black, or it darkens the edge of what is next to it
  }
  const texture = new THREE.DataTexture(new Uint8Array(rgb.buffer), W, H, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  if (repeat) texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return texture;
}

/** a hair on a canvas: a sliver from a root of some width to a point, by way of a bend */
function sliver(ctx: CanvasRenderingContext2D, x: number, y: number, tx: number, ty: number, bend: number, wide: number, fill: CanvasGradient | string) {
  const mx = (x + tx) / 2 + bend, my = (y + ty) / 2;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x - wide, y);
  ctx.quadraticCurveTo(mx - wide * 0.7, my, tx, ty);
  ctx.quadraticCurveTo(mx + wide * 0.7, my, x + wide, y);
  ctx.fill();
}

// The ground: what the plush looks like from straight above, laid on the skin of the thorax and the head the way
// the abdomen's coat is laid on it. Locks of a dozen hairs, their tips drawn together, lying down the picture
// (which is backwards on the thorax and down the face), the rearmost first, with the dark between them.
function plushGround() {
  const W = 2048, H = 1024, rand = prng(2812);
  const paint = sheet(W, H, SHADE, false), relief = sheet(W, H, '#000', false);
  const locks = Array.from({ length: 2100 }, () => ({ x: rand() * W, y: rand() * H - 40, reach: 46 + rand() * 64, lean: (rand() - 0.5) * 0.9, hairs: 9 + Math.floor(rand() * 9) }));
  locks.sort((a, b) => b.y - a.y);
  for (const lock of locks) {
    const tx = lock.x + Math.sin(lock.lean) * lock.reach, ty = lock.y + Math.cos(lock.lean) * lock.reach;
    for (let i = 0; i < lock.hairs; i++) {
      const x = lock.x + (rand() - 0.5) * 36, y = lock.y + (rand() - 0.5) * 22, ex = tx + (rand() - 0.5) * 9, ey = ty + (rand() - 0.5) * 16;
      const bend = (rand() - 0.5) * 9, wide = 1.3 + rand() * 1.3, grey = Math.round(205 + rand() * 50);
      for (const shift of x < 70 ? [0, W] : x > W - 70 ? [0, -W] : [0]) {
        const along = paint.createLinearGradient(x + shift, y, ex + shift, ey);
        along.addColorStop(0, ROOT);
        along.addColorStop(0.5, `rgb(${grey}, ${grey}, ${grey})`);
        sliver(paint, x + shift, y, ex + shift, ey, bend, wide, along);
        sliver(relief, x + shift, y, ex + shift, ey, bend, wide + 0.4, 'rgba(255, 255, 255, 0.7)');
      }
    }
  }
  return { paint: canvasTexture(paint, true), relief: canvasTexture(relief, true, false) };
}

// The tufts: four of them side by side, each a lock of hairs from a broad root (the top of the picture) to a
// drawn-out tip, with nothing between the hairs. A quad wears one.
const TUFTS = 4;
function tuftSheet() {
  const TW = 128, TH = 512, rand = prng(2813);
  const paint = sheet(TW * TUFTS, TH);
  for (let tile = 0; tile < TUFTS; tile++) {
    paint.save();
    paint.beginPath();
    paint.rect(tile * TW + 2, 0, TW - 4, TH);
    paint.clip();
    const hairs = 15 + Math.floor(rand() * 8), lean = (rand() - 0.5) * 0.3;
    for (let i = 0; i < hairs; i++) {
      const at = rand(), x = tile * TW + TW * (0.1 + 0.8 * at), reach = TH * (0.5 + 0.5 * Math.sqrt(rand()));
      const ex = tile * TW + TW * (0.5 + (at - 0.5) * 0.3 + lean + (rand() - 0.5) * 0.16), grey = Math.round(205 + rand() * 50);
      const along = paint.createLinearGradient(x, 0, ex, reach);
      along.addColorStop(0, ROOT);
      along.addColorStop(0.5, `rgb(${grey}, ${grey}, ${grey})`);
      sliver(paint, x, 0, Math.min(Math.max(ex, tile * TW + 8), (tile + 1) * TW - 8), reach, (rand() - 0.5) * 14, 5 + rand() * 4, along);
    }
    paint.restore();
  }
  return asTexture(paint);
}

// ---- the hair --------------------------------------------------------------------------------------------------------------
// Over the ground, two more layers, both grown here at random spots of the skin and shaped by the file's four
// attributes. Close to the body, where there is most of it, the plush is quads: a few thousand, each wearing a
// painted tuft. And over those, real hairs for the detail and the outline: each a ribbon of three bits, twisted so
// it is never edge on all the way up. Both have to follow the targets, and a target only knows the skin's own
// vertices: so for the triangle one stands on, each target is read as the turn and move it gives that triangle,
// and it is given the same. They are grouped by which targets move their ground, a mesh a group, so the thorax's
// (most of them) carry no targets at all.
const HAIR = { length: 0.12, plush: 2600, fine: 1800, tufts: 1500 }; // cm at _FUR 1 in plush; hairs, and tufts, per cm2
const hairs: { mesh: THREE.Mesh; names: string[]; strands: number }[] = [];
const PER = 18; // indices to a strand: three bits, two triangles each
const PIC_FACE = ['0.3', '0.55']; // (a strand over a picture: all there where its skin is this square on to the camera, and gone by this)

// ---- the level of detail ---------------------------------------------------------------------------------------------------
// The bee is seldom seen as large as the bench shows it, and a hair thinner than a pixel is only noise. So by how
// large the bee is on the screen: a hair is never drawn thinner than LOD.hair pixels, a tuft never narrower than
// LOD.tuft. Where they would be, there are fewer of them, each as much wider (to LOD.most times), so the coat covers
// what it did. Smaller still and they go altogether: first the hairs, then the tufts, and what is left is the
// painted ground, which is the same colours. Each mesh's strands are in no order, so the first so many are a
// thinner coat. The body itself is always whole.
// The wings let light through (transmission), and for that the renderer draws everything behind them a second time,
// every frame, into a picture as large as the window. Under LOD.wing pixels to a cm they are plain see-through
// film instead, and that second drawing is not done.
// Between the two, where the bee is a few hundred pixels long, the coat is shells (shellsOn): the plush parts of
// the body drawn again a few times, each a little further out, each showing only where a hair would be cut at
// that height. One draw for all of them, and it reads as plush, where a few thousand hairs a pixel wide read as
// bristle and noise. The strands are for close to; they go as the shells come.
const LOD = {
  hair: { thin: 1.5, most: 2, gone: 0.6, grown: 0.0045 }, // never thinner than `thin` pixels, never more than `most` times
  tuft: { thin: 7, most: 3, gone: 0.7, grown: 0.042 }, // as wide as grown (cm); all gone at `gone` of that
  // shells: coming in between `near` and `full` pixels to a cm, going between `far` and `gone`; one every `step`
  // pixels of hair, `most` at most; a hair in them `cell` pixels across at least; and so much of the tufts kept
  shell: { near: 320, full: 240, far: 60, gone: 38, step: 5, most: 10, cell: 2.4, tufts: 0.3 },
  wing: 240,
};
// Quality, 1, 2 or 4 (?q=, the bench's buttons): how much is spent on a bee of a given size. Everything above is
// decided as if the bee were quality/4 as large as it is, so at 1 a bee is drawn as one a quarter its size is at 4.
// And the body itself has levels, the same bee built four times (model/bee.py: whole, low, tiny, speck), the same
// targets in each, the geometry swapped under the same meshes by those same pixels: whole while it has hairs, then
// 4 000 triangles, then 670, then 124. Tufts only on the whole one: they were grown on it. ?level=2 holds one.
// The hive starts at 2 (a crowd is seen small, and 4 spent 25 frames a second on an M2); the one bee at what was last set.
let quality = [1, 2, 4].includes(Number(query.get('q'))) ? Number(query.get('q')) : crowd ? (LITE ? 1 : 2) : Number(stored('bee-q')) || 4;
const FILES = ['bee.glb', 'bee-low.glb', 'bee-tiny.glb', 'bee-speck.glb'];
const BODY_LOD = [240, 90, 28]; // pixels to a cm under which the next sparser is enough
const BODY_NAME = ['whole', 'low', 'tiny', 'speck'];
const levels: Record<string, THREE.BufferGeometry>[] = [{}, {}, {}, {}];
const part: Record<string, THREE.Mesh> = {};
const heroSource: Record<string, THREE.Mesh> = {}; // the whole bee's meshes, for the heroes of a crowd
let held = query.has('level') ? Number(query.get('level')) : -1;
let level = -1;
/** the level a bee of so many (spent) pixels to a cm wants, of those there are */
function levelFor(eff: number) {
  let want = held >= 0 ? held : BODY_LOD.findIndex((under) => eff >= under);
  if (want < 0) want = 3;
  while (want < 3 && !levels[want].body) want++;
  while (want > 0 && !levels[want].body) want--;
  return want;
}
/** put that level's geometry under these meshes (a part a level has not got is not drawn) */
function wear(meshes: Record<string, THREE.Mesh>, want: number) {
  for (const name of Object.keys(meshes)) {
    const g = levels[want][name === 'coat' ? 'body' : name];
    meshes[name].visible = !!g;
    if (g) meshes[name].geometry = g;
  }
}
const shellU = { uShells: { value: 8 }, uLong: { value: 0.1 }, uCell: { value: 0.012 }, uShow: { value: 0 } }; // uLong: cm, the longest
let shells: THREE.InstancedMesh | undefined;
const HIVE_SHELLS = Math.max(1, Math.min(10, Math.floor(Number(query.get('shells'))) || 3)); // to a bee in the crowd (?shells=N)
const wing: { mesh?: THREE.Mesh; near?: THREE.Material; far?: THREE.Material } = {};
const wide = { hair: { value: 1 }, tuft: { value: 1 } };
const bare = { value: 0 }; // how much of the coat over the ground is gone: the ground then takes its colour
const drawn = { px: 0, hair: 0, tuft: 0, text: '' };
let forced: number | undefined; // pixels to a cm, when the bench says (?lod=, bee.lod())
if (query.has('lod')) forced = Number(query.get('lod'));
let readout: HTMLElement | undefined;

function detail() {
  if (hive) return; // a crowd is all one level: the ground alone
  // how many pixels a cm of bee is
  const far = camera.position.distanceTo(root ? root.position : controls.target);
  const px = forced ?? canvas.height / (2 * far * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  if (Math.abs(px - drawn.px) < 0.5) return;
  drawn.px = px;
  drawn.hair = drawn.tuft = 0;
  const eff = (px * quality) / 4; // what is spent is decided by this; how fine a hair may be drawn, by the pixels there are
  // the body: whole, or one of the sparser
  const want = levelFor(eff);
  if (want !== level && levels[want].body) {
    level = want;
    wear(part, level);
    if (shells) shells.geometry = part.body.geometry;
  }
  const lean = level > 0;
  const keep = { hair: 0, tuft: 0 };
  for (const kind of ['hair', 'tuft'] as const) {
    const { thin, most, gone, grown } = LOD[kind];
    const across = grown * eff;
    const grow = THREE.MathUtils.clamp(thin / across, 1, most);
    wide[kind].value = grow;
    const left = THREE.MathUtils.smoothstep((across * most) / thin, gone, 1);
    keep[kind] = left / grow;
    bare.value = (kind === 'hair' ? 1 : bare.value) - left * (kind === 'hair' ? 0.35 : 0.65);
  }
  let layers = 0;
  if (shells) {
    const { near, full, far: low, gone, step, most, cell, tufts } = LOD.shell;
    // they come as the hairs go (by what is spent), and go only where the bee really is too small to show them
    const show = (1 - THREE.MathUtils.smoothstep(eff, full, near)) * THREE.MathUtils.smoothstep(px, gone, low);
    layers = show > 0 ? THREE.MathUtils.clamp(Math.round((HAIR.length * eff) / step), 3, most) : 0;
    shells.count = Math.max(1, query.has('shells') ? Math.min(layers, HIVE_SHELLS) : layers); // (?shells=N: only the inner N are drawn, the outer ones go, the rest stay where they are)
    shells.visible = layers > 0;
    shellU.uShells.value = Math.max(1, layers);
    shellU.uShow.value = show;
    shellU.uCell.value = Math.max(0.011, cell / px);
    // as the shells come the hairs go, all of them; the tufts stay only as the fringe at the outline; the ground is covered
    keep.hair *= THREE.MathUtils.smoothstep(eff, full, near);
    keep.tuft *= THREE.MathUtils.lerp(1, tufts, show);
    bare.value *= 1 - show;
  }
  if (lean) keep.tuft = 0;
  for (const { mesh, strands } of hairs) {
    const kind = mesh.userData.tuft ? 'tuft' : 'hair';
    const count = Math.round(strands * keep[kind]);
    mesh.geometry.setDrawRange(0, count * PER);
    mesh.visible = count > 0;
    drawn[kind] += count;
  }
  const film = eff < LOD.wing;
  if (wing.mesh) wing.mesh.material = (film ? wing.far : wing.near)!;
  spread.value = FLUFF * THREE.MathUtils.clamp(0.016 * px, 1.5, 5);
  drawn.text = `${Math.round(px)} px/cm · ${drawn.hair} hairs · ${drawn.tuft} tufts${layers ? ` · ${layers} shells` : ''}${lean ? ` · ${BODY_NAME[level]} body` : ''}${film ? ' · film wings' : ''}`;
}

/** the readout's last word: how many triangles the frame just drawn was (a thing drawn twice counts twice) */
function tally() {
  if (!readout) return;
  const tris = drew.tris;
  const line = `${drawn.text} · ${tris > 99999 ? `${(tris / 1e6).toFixed(2)}M` : tris > 9999 ? `${Math.round(tris / 1000)}k` : tris} tris`;
  if (readout.textContent !== line) readout.textContent = line;
}

// ---- the shells ------------------------------------------------------------------------------------------------------------
// Shell fur for the middle distance. The body's triangles are put in two lots, plush first, and the shells are
// that first lot only, instanced: copy k of n stands k/n of a hair's length out from the skin, bent the way the
// hair lies, as a strand is. What shows of a copy is decided where it is drawn: space is cut in cells (by where
// the skin was at rest, so the pattern is the same in every copy and rides the targets), a cell has one hair, of
// its own length, thick at the root and thin at the tip. The colours are the strands': the hair's tone times the
// same scale from root to tip.
function plushFirst(g: THREE.BufferGeometry) {
  const index = g.index!, a = index.array as Uint16Array | Uint32Array;
  const soft = g.getAttribute('_soft'), fur = g.getAttribute('_fur');
  const plush: number[] = [], rest: number[] = [];
  for (let f = 0; f < a.length; f += 3) {
    const s = (soft.getX(a[f]) + soft.getX(a[f + 1]) + soft.getX(a[f + 2])) / 3, l = (fur.getX(a[f]) + fur.getX(a[f + 1]) + fur.getX(a[f + 2])) / 3;
    (s > 0.3 && l > 0.05 ? plush : rest).push(a[f], a[f + 1], a[f + 2]);
  }
  a.set(plush);
  a.set(rest, plush.length);
  index.needsUpdate = true;
  // a mesh with one material draws both lots; the shells' second material is none, so they draw the first only
  g.clearGroups();
  g.addGroup(0, plush.length, 0);
  g.addGroup(plush.length, rest.length, 1);
}

// ---- the halo ------------------------------------------------------------------------------------------------------------
// A bee of the crowd has its plush painted on (plushGround) and a few short shells, which from above read as a smooth
// ring round the bare back: a hero's plush, the same bee taken out of the crowd, stands out round the thorax as a
// ragged fringe. So each low bee wears a halo, an impostor of that fringe: a card always square on to the camera, at
// the thorax, a picture of a ring of hairs (haloPicture) with nothing in its middle, so the bare back shows through.
// It is drawn a little in front of the thorax's middle (HALO.front, in its radius), over the slope of the plush and
// out past the outline, and lit as the bee's back is. Only on a bee nearly as large as a hero (HALO.at), where one
// becomes the other; it goes as a hero's hairs come, grain by grain.
// (in the thorax's radius: how far towards the camera, how far out the hairs reach; their roots, of the reach. at: it
// comes in between these pixels to a cm (the crowd's are by size alone), under the 300 a hero is made at by default
// (600 / quality): further off the shells read as plush well enough, and a card would be a hat)
const HALO = { front: 0.75, reach: 1.6, inner: 0.38, at: [190, 280] as [number, number], down: ['0.72', '0.9'] }; // (down: how square on to its back the camera looks, from none of it to all)
function haloPicture() {
  const W = 512, rand = prng(4411), paint = sheet(W, W), c = W / 2;
  // in tufts, as the plush grows: each a few dozen hairs from round one place drawing together to a tip, of its own
  // length (so the outline is ragged) and tone; the shortest first, so the long ones lie over them
  const tufts = Array.from({ length: 260 }, () => ({ a: rand() * Math.PI * 2, reach: 0.7 + 0.2 * rand() + 0.1 * rand() * rand(), tone: 0.84 + 0.16 * rand() }));
  tufts.sort((p, q) => p.reach - q.reach);
  for (const t of tufts) {
    const tip = t.a + (rand() - 0.5) * 0.08, hairs = 18 + Math.floor(rand() * 14);
    for (let i = 0; i < hairs; i++) {
      const a = t.a + (rand() - 0.5) * 0.16, from = c * (HALO.inner + rand() * 0.12), to = c * t.reach * (0.82 + 0.18 * rand());
      const end = tip + (a - t.a) * 0.7, grey = Math.round(255 * t.tone * (0.8 + 0.2 * rand()));
      const x0 = c + Math.cos(a) * from, y0 = c + Math.sin(a) * from, x1 = c + Math.cos(end) * to, y1 = c + Math.sin(end) * to;
      const along = paint.createLinearGradient(x0, y0, x1, y1);
      along.addColorStop(0, ROOT);
      along.addColorStop(0.55, `rgb(${grey}, ${grey}, ${grey})`);
      sliver(paint, x0, y0, x1, y1, (rand() - 0.5) * 8, 1.1 + rand() * 1.2, along);
    }
  }
  return asTexture(paint);
}
/** the halo's material: the thorax's middle and radius (bee cm) and the tone of its plush, from the low body */
function haloMaterial(skin: THREE.BufferGeometry) {
  const pos = skin.getAttribute('position'), uv = skin.getAttribute('uv'), tone = skin.getAttribute('_furcol'), soft = skin.getAttribute('_soft');
  const box = new THREE.Box3(), p = new THREE.Vector3(), mean = new THREE.Vector3();
  let n = 0;
  for (let i = 0; i < pos.count; i++) {
    if (uv.getX(i) < 1.5 || uv.getX(i) > 2.5) continue; // (the thorax: the file's uv)
    box.expandByPoint(p.fromBufferAttribute(pos, i));
    if (soft.getX(i) > 0.3) mean.add(p.fromBufferAttribute(tone, i)), n++;
  }
  const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) / 2;
  const mat = new THREE.MeshStandardMaterial({ map: haloPicture(), color: new THREE.Color().setRGB(mean.x / n, mean.y / n, mean.z / n), roughness: 0.85, alphaTest: 0.5, alphaToCoverage: FLUFF <= 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCentre: { value: centre }, uReach: { value: radius * HALO.reach }, uFront: { value: radius * HALO.front }, uGrade: grade, uGlow: glow });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShow;\nuniform vec3 uCentre;\nuniform float uReach, uFront;\nvarying float vShow, vDown;\nvarying vec3 vBack;')
      .replace('#include <project_vertex>', `
        vShow = aShow;
        vBack = normalize((modelViewMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); // (the bee's up: lit as its back is)
        // square on to the camera at the thorax, brought towards it, turned the way the bee faces (not by its instance:
        // that is its place in the bucket, which changes as bees come and go, and the picture would spin)
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(uCentre, 1.0);
        float scale = length(instanceMatrix[0].xyz), dist = length(mvPosition.xyz);
        float k = max(dist - uFront * scale, 0.01) / dist;
        vec2 ahead = (modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xy;
        ahead = dot(ahead, ahead) > 1e-8 ? normalize(ahead) : vec2(0.0, 1.0);
        vec2 xy = mat2(ahead.y, -ahead.x, ahead.x, ahead.y) * position.xy;
        mvPosition.xyz *= k;
        // only looked down on: seen at a slant the plush is the shells' as well as the hairs', and a card is a hat
        float down = smoothstep(${HALO.down[0]}, ${HALO.down[1]}, dot(vBack, normalize(-mvPosition.xyz)));
        mvPosition.xy += xy * uReach * scale * k * step(0.001, down);
        vDown = down;
        gl_Position = projectionMatrix * mvPosition;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${GRADE}\nvarying float vShow, vDown;\nvarying vec3 vBack;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (fract(sin(dot(floor(vMapUv * 256.0), vec2(12.9898, 78.233))) * 43758.5453) > vShow) discard; // (as a hero's hairs come it goes, grain by grain)
        {
          // at a slant its hairs are shorter, from the tip, to none (each its own: the outline stays ragged)
          vec2 d = vMapUv - 0.5;
          float jag = fract(sin(floor((atan(d.y, d.x) + 3.1416) * 40.0) * 78.233) * 43758.5453);
          if (length(d) * 2.0 > mix(${HALO.inner}, 1.15, vDown) * (0.85 + 0.3 * jag)) discard;
        }
        diffuseColor.rgb = beeGrade(diffuseColor.rgb);`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(mix(normalize(vBack), vec3(0.0, 0.0, 1.0), 0.3));')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeSelf();')
      .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 2.0;' : '#include <dithering_fragment>');
  };
  return mat;
}

let cheapEye: THREE.Material | undefined;
let cheapBody: THREE.Material | undefined; // (the chitin without its fine noise, for the sparser levels of a crowd)
/** showCol: the column of a shell's row that says how much of its coat is drawn (the hive's, fading a bee's coat), or -1 */
function shellMaterial(skin: THREE.Mesh, showCol = -1) {
  plushFirst(skin.geometry);
  // (coverage by alpha is for drawing straight to the window: the fluff pass needs the alpha, and softens the edge itself)
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, alphaTest: 0.5, alphaToCoverage: FLUFF <= 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shellU, { uGrade: grade, uGlow: glow, uShowCol: { value: showCol } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float _fur, _soft, _ao;
        attribute vec3 _furcol, _comb;
        uniform float uShells, uLong;
        uniform int uShowCol;
        varying float vUp, vAo, vShow;
        varying vec3 vRest0, vTone;
        varying vec2 vCoat;`)
      .replace('#include <project_vertex>', `
        vUp = (float(gl_InstanceID % int(uShells)) + 1.0) / uShells;   // in a crowd, bee after bee, each its shells
        vRest0 = position; vTone = _furcol; vCoat = vec2(_fur, _soft); vAo = _ao;
        vShow = 1.0;
        #ifdef USE_INSTANCING_MORPH
          if (uShowCol >= 0) vShow = texelFetch(morphTexture, ivec2(uShowCol, gl_InstanceID), 0).r;
        #endif
        {
          float len = uLong * max(_fur, 0.45 * smoothstep(0.03, 0.1, _fur)) * mix(0.55, 1.0, _soft);   // (short fur is at least a short coat: the plush ground shows through it as blobs)
          vec3 lie = _comb * mix(1.0, 0.4, _soft);
          lie -= objectNormal * dot(lie, objectNormal);
          transformed += objectNormal * (vUp * len - 0.004) + lie * ((0.35 * vUp + 0.6 * vUp * vUp) * len)
            - vec3(0.0, 1.0, 0.0) * (vUp * vUp * len * 0.1);
        }
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uCell, uShow;${GRADE}
        varying float vUp, vAo, vShow;
        varying vec3 vRest0, vTone;
        varying vec2 vCoat;
        float sh3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 c = vRest0 / uCell, cell = floor(c);
          float r1 = sh3(cell), r2 = sh3(cell + 17.0), r3 = sh3(cell + 31.0), r4 = sh3(cell + 47.0);
          float even = max(0.85, 1.0 - smoothstep(0.5, 0.9, vCoat.x));       // the coat is all of a length
          float reach = vUp / mix(mix(0.45, 0.82, even), 1.0, r2);  // 0 at this hair's root, 1 at its tip
          if (r3 > uShow * vShow || reach > 1.0) discard;
          float across = length(fract(c) - 0.5 - (vec3(r1, r2, r4) - 0.5) * 0.4);
          // Seen edge on, a shell shows only the cross-section of each hair: a dot, and the shells are further apart
          // than the dots are wide, so it is dots in rows. The hair is made as much thicker as the surface is turned
          // from us, and the dots run into one another: strands.
          float seen = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
          float thick = 0.5 * (1.0 - 0.5 * reach * reach * (1.0 - seen)) * (1.0 + 2.2 * seen * seen);   // (tips keep their width at the edge: thin ones were the loose dots)
          diffuseColor.a = 0.5 + (thick - across) * 2.0;
          vec3 tone = vTone * vec3(0.93 + 0.19 * r1, 0.74 + 0.38 * r1, 0.5 + 0.5 * r1);
          // (the pale hairs and the pale tips are what shows at the edge of a body as a string of pearls: less of
          // them where the surface is turned from us)
          if (r4 > 0.875) tone = mix(tone, vec3(1.2, 1.15, 1.0) * (tone.r + tone.g + tone.b) * 0.45, 0.65 * (1.0 - seen));
          // (dark in the depth of the coat, bright only at the tips)
          float k = smoothstep(0.1, 1.0, reach), pale = vCoat.y * reach * reach * (1.0 - 0.7 * seen);
          diffuseColor.rgb = mix(tone * vec3(0.2, 0.11, 0.045), tone * (1.0 + vec3(0.15, 0.25, 0.5) * pale) + 0.04 * pale, k);
          diffuseColor.rgb *= 1.0 - 0.9 * beeRing(vRest0); // (the black ring round the back's bare middle)
          diffuseColor.rgb = beeGrade(diffuseColor.rgb) * mix(vAo, 1.0, 0.5 * reach) * mix(0.6, 1.0, smoothstep(0.15, 0.8, reach));   // a tip sees more light than its root; the first layer is the darkest
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition);')
      .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 2.0;' : '#include <dithering_fragment>');
  };
  return mat;
}

function shellsOn(skin: THREE.Mesh) {
  const g = skin.geometry;
  shells = new THREE.InstancedMesh(g, [shellMaterial(skin)], LOD.shell.most);
  const row = Object.keys(skin.morphTargetDictionary!).length + 1;
  shells.morphTexture = new THREE.DataTexture(new Float32Array(row * LOD.shell.most), row, LOD.shell.most, THREE.RedFormat, THREE.FloatType);
  for (let k = 0; k < LOD.shell.most; k++) shells.setMatrixAt(k, new THREE.Matrix4()); // all where the skin is
  shells.frustumCulled = false;
  shells.visible = false;
  skin.add(shells);
}

/** the black ring round the bare middle of the thorax's back, 0 to 1 (the same formula as beeRing in the shaders) */
function backRing(p: THREE.Vector3) {
  const sm = (x: number) => x * x * (3 - 2 * x), cl = (x: number) => Math.min(1, Math.max(0, x));
  const back = sm(cl(((p.y - 0.01) / 0.225 + 0.2) / 0.5) * cl((1.05 - Math.abs(p.z / 0.255 - 0.05)) / 0.4));
  const core = sm(cl((back - 0.6) / 0.35));
  return sm(cl((back - 0.25) / 0.35)) * (1 - core) * THREE.MathUtils.smoothstep(p.z, -0.12, -0.05);
}

function hairOn(skin: THREE.Mesh) {
  const g = skin.geometry;
  const index = g.index!.array, pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const furA = g.getAttribute('_fur'), softA = g.getAttribute('_soft'), toneA = g.getAttribute('_furcol'), combA = g.getAttribute('_comb');
  const aoA = g.getAttribute('_ao'), uvA = g.getAttribute('uv');
  const morphs = g.morphAttributes.position as THREE.BufferAttribute[];
  const targetNames = Object.keys(skin.morphTargetDictionary!);
  let seed = 28;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const cellRand = (x: number, y: number, z: number, k: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + k * 19.19) * 43758.5453;
    return s - Math.floor(s);
  };

  // which targets move each vertex
  const moved: number[][] = Array.from({ length: pos.count }, () => []);
  morphs.forEach((m, k) => {
    for (let i = 0; i < m.count; i++) if (Math.abs(m.getX(i)) + Math.abs(m.getY(i)) + Math.abs(m.getZ(i)) > 1e-6) moved[i].push(k);
  });

  type Group = { tuft: boolean; targets: number[]; pos: number[]; nor: number[]; col: number[]; uv: number[]; out: number[]; pic: number[]; idx: number[]; morph: number[][] };
  const groups = new Map<string, Group>();
  const v = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) => new THREE.Vector3().fromBufferAttribute(a, i);
  const mix3 = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, u: number, w: number) =>
    a.clone().multiplyScalar(1 - u - w).addScaledVector(b, u).addScaledVector(c, w);
  const frame = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const e1 = b.clone().sub(a), e2 = c.clone().sub(a), n = e1.clone().cross(e2).normalize();
    return new THREE.Matrix3().set(e1.x, e2.x, n.x, e1.y, e2.y, n.y, e1.z, e2.z, n.z);
  };
  const TS = [0, 0.3, 0.65, 1], WIDTH = [1, 0.85, 0.55, 0.1];
  const down = new THREE.Vector3(0, -1, 0);

  for (let f = 0; f < index.length; f += 3) {
    const ia = index[f], ib = index[f + 1], ic = index[f + 2];
    const fur = (furA.getX(ia) + furA.getX(ib) + furA.getX(ic)) / 3, soft = (softA.getX(ia) + softA.getX(ib) + softA.getX(ic)) / 3;
    if (fur < 0.05) continue;
    const A = v(pos, ia), B = v(pos, ib), C = v(pos, ic);
    const area = B.clone().sub(A).cross(C.clone().sub(A)).length() / 2;
    // a _FUR over 1 is a thicker coat as well as a longer one
    const thick = area * THREE.MathUtils.smoothstep(fur, 0.05, 0.4) * (1 + 1.6 * Math.max(0, fur - 1));
    const hairCount = Math.floor(thick * THREE.MathUtils.lerp(HAIR.fine, HAIR.plush, soft) + rand());
    const tuftCount = soft > 0.3 ? Math.floor(thick * HAIR.tufts * soft + rand()) : 0;
    if (!hairCount && !tuftCount) continue;

    const targets = [...new Set([...moved[ia], ...moved[ib], ...moved[ic]])].sort((a, b) => a - b);
    const groupOf = (tuft: boolean) => {
      const key = (tuft ? 't' : 'h') + targets.join(',');
      if (!groups.has(key)) groups.set(key, { tuft, targets, pos: [], nor: [], col: [], uv: [], out: [], pic: [], idx: [], morph: targets.map(() => []) });
      return groups.get(key)!;
    };
    // what each of its targets does to this triangle: where its first corner goes, and how the rest turns about it
    const rest = frame(A, B, C).invert();
    const turns = targets.map((k) => {
      const A2 = A.clone().add(v(morphs[k], ia)), B2 = B.clone().add(v(morphs[k], ib)), C2 = C.clone().add(v(morphs[k], ic));
      return { to: A2, turn: frame(A2, B2, C2).multiply(rest) };
    });
    const nA = v(nor, ia), nB = v(nor, ib), nC = v(nor, ic), cA = v(combA, ia), cB = v(combA, ib), cC = v(combA, ic);
    const tA = v(toneA, ia), tB = v(toneA, ib), tC = v(toneA, ic);
    const plateX = (uvA.getX(ia) + uvA.getX(ib) + uvA.getX(ic)) / 3, pictured = plateX > 0.5 && plateX < 1.5 ? 1 : 0; // (the file's uv: the abdomen's plates)

    for (let s = 0; s < hairCount + tuftCount; s++) {
      const tuft = s >= hairCount, group = groupOf(tuft);
      let u = rand(), w = rand();
      if (u + w > 1) (u = 1 - u), (w = 1 - w);
      const P = mix3(A, B, C, u, w), N = mix3(nA, nB, nC, u, w).normalize();
      const softHere = softA.getX(ia) * (1 - u - w) + softA.getX(ib) * u + softA.getX(ic) * w;
      const furHere = furA.getX(ia) * (1 - u - w) + furA.getX(ib) * u + furA.getX(ic) * w;
      const aoHere = aoA.getX(ia) * (1 - u - w) + aoA.getX(ib) * u + aoA.getX(ic) * w; // the shade baked where it grows
      const comb = mix3(cA, cB, cC, u, w).multiplyScalar(THREE.MathUtils.lerp(1, 0.4, softHere));
      comb.addScaledVector(N, -comb.dot(N));
      const long = rand();
      // short hair is a pile, all of a length and standing tidy; only the long plush is ragged
      const even = Math.max(0.85, 1 - THREE.MathUtils.smoothstep(furHere, 0.5, 0.9)); // (a bee's coat is even all over: hair of a length lying one way, not ragged)
      // a painted tuft is the body of the coat: shorter than the longest hairs, and it keeps its line
      const length = HAIR.length * furHere * THREE.MathUtils.lerp(0.55, 1, softHere) * THREE.MathUtils.lerp(tuft ? 0.5 + 0.35 * long : 0.55 + 0.75 * long * long, 0.85 + 0.25 * long, even);
      // its own way, and the way of its tuft: the hairs of a tuft draw together towards their tips
      const wander = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar((0.5 + 1.1 * softHere) * (tuft ? 0.5 : 1) * (1 - 0.9 * even));
      const cx = Math.floor(P.x / 0.06), cy = Math.floor(P.y / 0.06), cz = Math.floor(P.z / 0.06);
      const mid = new THREE.Vector3(cx + 0.25 + 0.5 * cellRand(cx, cy, cz, 1), cy + 0.25 + 0.5 * cellRand(cx, cy, cz, 2), cz + 0.25 + 0.5 * cellRand(cx, cy, cz, 3))
        .multiplyScalar(0.06).sub(P);
      mid.addScaledVector(N, -mid.dot(N)).multiplyScalar(softHere * (0.4 + 0.45 * cellRand(cx, cy, cz, 4)) * 0.4);

      const pts = TS.map((t) => P.clone().addScaledVector(N, t * length - 0.004)
        .addScaledVector(comb, (0.35 * t + 0.6 * t * t) * length).addScaledVector(wander, t * t * length * 0.45)
        .addScaledVector(down, t * t * length * 0.1).addScaledVector(mid, t));
      // from rust to straw, one in eight nearly white, dark and red at the root, pale at the tip of plush
      const tone = mix3(tA, tB, tC, u, w), r = rand();
      tone.set(tone.x * (0.93 + 0.19 * r), tone.y * (0.74 + 0.38 * r), tone.z * (0.5 + 0.5 * r));
      if (rand() > 0.875) tone.lerp(new THREE.Vector3(1.2, 1.15, 1).multiplyScalar((tone.x + tone.y + tone.z) * 0.45), 0.65);
      const side = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5), spin = rand() * 6.28, twist = (rand() - 0.5) * (tuft ? 1.2 : 6);
      const half = tuft ? THREE.MathUtils.lerp(0.016, 0.026, rand()) : THREE.MathUtils.lerp(0.0016, 0.0028, rand()) * THREE.MathUtils.lerp(0.75, 1.3, softHere);
      const tile = Math.floor(rand() * TUFTS);
      // black round the bare middle of the back, where the fur starts to grow
      const ring = 1 - 0.9 * backRing(P);
      const base = group.pos.length / 3;
      const lit = N.clone().addScaledVector(wander, 0.4).normalize();
      TS.forEach((t, i) => {
        const along = pts[Math.min(i + 1, 3)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
        const U = along.clone().cross(side).normalize(), V = along.clone().cross(U);
        const out = U.multiplyScalar(Math.cos(spin + twist * t)).addScaledVector(V, Math.sin(spin + twist * t)).multiplyScalar(half * (tuft ? 1 : WIDTH[i]));
        // a hair carries the scale from root to tip in its own colours; a tuft's is in its picture
        const k = tuft ? 1 : THREE.MathUtils.smoothstep(t, 0, 0.8), pale = softHere * t * t;
        const cr = THREE.MathUtils.lerp(tone.x * 0.1, tone.x * (1 + 0.15 * pale) + 0.04 * pale, k);
        const cg = THREE.MathUtils.lerp(tone.y * 0.055, tone.y * (1 + 0.25 * pale) + 0.04 * pale, k);
        const cb = THREE.MathUtils.lerp(tone.z * 0.022, tone.z * (1 + 0.5 * pale) + 0.04 * pale, k);
        for (const sgn of [-1, 1]) {
          const p = pts[i].clone().addScaledVector(out, sgn);
          group.pos.push(p.x, p.y, p.z);
          group.out.push(out.x * sgn, out.y * sgn, out.z * sgn);
          group.pic.push(pictured);
          group.nor.push(lit.x, lit.y, lit.z);
          const sky = THREE.MathUtils.lerp(aoHere, 1, 0.6 * t) * THREE.MathUtils.lerp(ring, 1, t); // its tip sees more light than its root
          group.col.push(cr * sky, cg * sky, cb * sky);
          if (tuft) group.uv.push((tile + (sgn < 0 ? 0.04 : 0.96)) / TUFTS, t);
          turns.forEach(({ to, turn }, j) => {
            const q = p.clone().sub(A).applyMatrix3(turn).add(to).sub(p);
            group.morph[j].push(q.x, q.y, q.z);
          });
        }
        if (i < 3) group.idx.push(base + 2 * i, base + 2 * i + 1, base + 2 * i + 2, base + 2 * i + 1, base + 2 * i + 3, base + 2 * i + 2);
      });
    }
  }

  // a hair is lit the same from either side, and light gets in among them from all round
  // and it can be drawn wider than it was grown (uWide): from far there are fewer of them, each covering more
  // On the abdomen the coat is a picture (abdomenCoat, an impostor the chitin wears, a hero and the crowd alike), so
  // the strands there are only for the outline: one goes (drawn no wider than nothing) as the skin it grows from turns
  // to face the camera. From above a hero's abdomen is then the crowd's, and a bee taken out of the crowd or put back
  // does not change there but at its edge. (Not the thorax: its plush is seen at a slant all round the bare back, and
  // hiding what faces the camera leaves only a flat patch behind it. A crowd only: the one bee on its bench is seen
  // close, and keeps them.)
  const bothSides = (wide: { value: number }) => (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uWide = wide;
    shader.uniforms.uPicture = { value: crowd ? 1 : 0 }; // (the one bee on its bench keeps them all: it is seen close)
    shader.uniforms.uGrade = grade;
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aOut;\nattribute float aPic;\nuniform float uWide, uPicture;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float picShown = 1.0;
        if (aPic > 0.5 && uPicture > 0.5) {
          vec3 toEye = normalize(-(modelViewMatrix * vec4(position, 1.0)).xyz);
          picShown = 1.0 - smoothstep(${PIC_FACE[0]}, ${PIC_FACE[1]}, abs(dot(normalize(transformedNormal), toEye)));
        }
        transformed += aOut * (uWide * picShown - 1.0);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${GRADE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = beeGrade(diffuseColor.rgb);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition);')
      .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 2.0;' : '#include <dithering_fragment>');
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const tuftMat = new THREE.MeshStandardMaterial({
    map: tuftSheet(), vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.3, alphaToCoverage: FLUFF <= 0,
  });
  mat.onBeforeCompile = bothSides(wide.hair);
  tuftMat.onBeforeCompile = bothSides(wide.tuft);
  let total = 0;
  for (const group of groups.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(group.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(group.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(group.col, 3));
    geo.setAttribute('aOut', new THREE.Float32BufferAttribute(group.out, 3));
    geo.setAttribute('aPic', new THREE.Float32BufferAttribute(group.pic, 1));
    if (group.tuft) geo.setAttribute('uv', new THREE.Float32BufferAttribute(group.uv, 2));
    // in no order: then drawing only the first so many of them thins the coat evenly (the level of detail does)
    const idx = new Uint32Array(group.idx), strands = idx.length / PER, one = new Uint32Array(PER);
    for (let i = strands - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      one.set(idx.subarray(i * PER, i * PER + PER));
      idx.copyWithin(i * PER, j * PER, j * PER + PER);
      idx.set(one, j * PER);
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    if (group.targets.length) {
      geo.morphAttributes.position = group.morph.map((m) => new THREE.Float32BufferAttribute(m, 3));
      geo.morphTargetsRelative = true;
    }
    const mesh = new THREE.Mesh(geo, group.tuft ? tuftMat : mat);
    mesh.frustumCulled = false;
    mesh.userData.tuft = group.tuft;
    skin.add(mesh);
    hairs.push({ mesh, names: group.targets.map((k) => targetNames[k]), strands });
    total += group.pos.length / 24;
  }
  if (import.meta.env.DEV) console.info(`${total} hairs in ${groups.size} groups`);
}

/** the sparser bees, for when this one is seen small: geometry only, the plush lot first in each for the shells */
async function sparser() {
  await Promise.all(FILES.map(async (file, i) => {
    const hero = crowd && i === 0; // a crowd is the low bee: the whole one is for the heroes
    if (i <= first && !hero) return;
    const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${file}`);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as THREE.Material).name;
      levels[i][name] = mesh.geometry;
      if (hero) heroSource[name] = mesh;
    });
    if (!hero) plushFirst(levels[i].body);
  }));
  drawn.px = 0;
}

// The materials are made on the first file: the whole bee, or for a crowd the low one (?full for the whole one all
// the same). The sparser files are only geometry for the same meshes.
const first = crowd && !query.has('full') ? 1 : 0;
new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${FILES[first]}`).then(async (gltf) => {
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const was = mesh.material as THREE.MeshStandardMaterial;
    part[was.name] = mesh;
    levels[first][was.name] = mesh.geometry;
    if (was.name === 'wing') {
      // A film, from the three pictures model/bee.py paints: its colour and its veins, their relief, and in the
      // third how clear it is (a vein lets nothing through), how rough, and how thick where it shimmers like a
      // soap bubble. What is behind it shows through.
      const paint = (name: string, colour = false) => {
        const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}${name}`);
        t.flipY = false; // as the glb's own textures would be
        t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return t;
      };
      const mix = paint('bee-wing-m.png');
      mesh.material = new THREE.MeshPhysicalMaterial({
        map: paint('bee-wing.png', true), normalMap: paint('bee-wing-n.png'), side: THREE.DoubleSide,
        transmission: 1, transmissionMap: mix, roughness: 0.55, roughnessMap: mix, thickness: 0, ior: 1.3,
        iridescence: 0.7, iridescenceMap: mix, iridescenceIOR: 1.35, iridescenceThicknessRange: [100, 1300], iridescenceThicknessMap: mix,
      });
      // and from far (the level of detail) the same picture as plain see-through film: clear where the third
      // picture says, the veins solid. Very clear: folded, four blades lie over each other and each is drawn back
      // and front, and what is clear enough for one is a white lid for eight.
      const film = new THREE.MeshStandardMaterial({
        map: (mesh.material as THREE.MeshPhysicalMaterial).map, side: THREE.DoubleSide, roughness: 0.6, transparent: true, depthWrite: false,
      });
      film.onBeforeCompile = (shader) => {
        shader.uniforms.uMix = { value: mix };
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uMix;')
          .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= mix(1.0, 0.13, texture2D(uMix, vMapUv).r);');
      };
      wing.mesh = mesh;
      wing.near = mesh.material as THREE.Material;
      wing.far = film;
    } else if (was.name === 'eye') {
      eyes = mesh;
      mesh.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
      cheapEye = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18 });
    } else {
      // chitin: dark, and polished where the hair leaves it bare (the legs, the rear of each plate)
      // (not glass: a soft shine, and finely pitted, see the grain below)
      const chitin = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.55, clearcoatRoughness: 0.32 });
      chitin.onBeforeCompile = (shader) => {
        // under plush it is matt: a highlight shining up through thick fur looks like a wet patch. Under the
        // fine hair of the back and the abdomen it keeps its polish, and that is what shows.
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float _fur, _soft, _ao;\nattribute vec3 _furcol;\nvarying float vHairy, vAo;\nvarying vec2 vPlate, vCoat;\nvarying vec3 vRest0, vTone;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHairy = _soft * smoothstep(0.15, 0.55, _fur); vAo = _ao; vPlate = uv; vRest0 = position; vCoat = vec2(_fur, _soft); vTone = _furcol;');
        // And where the camera looks straight at it, the detail is drawn, not grown: no hair standing on end
        // reads from above. The abdomen wears a picture of its coat (abdomenCoat), laid on by where on which
        // plate a point is (the file says, in uv), with the hairs' relief. The back of the thorax gets its
        // dusting of glints.
        // The thorax and the head wear the plush's ground the same way, in the tone of the hair that grows there.
        coatPicture ??= abdomenCoat();
        plushPicture ??= plushGround();
        shader.uniforms.uCoat = { value: coatPicture.paint };
        shader.uniforms.uCoatHair = { value: coatPicture.relief };
        shader.uniforms.uPlush = { value: plushPicture.paint };
        shader.uniforms.uPlushHair = { value: plushPicture.relief };
        shader.uniforms.uBare = bare;
        shader.uniforms.uNoise = { value: noiseTexture() };
        shader.uniforms.uGrade = grade;
        shader.uniforms.uGlow = glow;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying float vHairy, vAo;
            varying vec2 vPlate, vCoat;
            varying vec3 vRest0, vTone;
            uniform sampler2D uCoat, uPlush, uCoatHair, uPlushHair;${GRADE}
            uniform float uBare;
            float beeRelief = 0.0, beeHair = 0.0, beeDust = 0.0, beeGlow = 0.0, beeGrain = 0.5, beeScutum = 0.0;
            float bh1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
            float bh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float bn1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(bh1(i), bh1(i + 1.0), f); }
            uniform highp sampler3D uNoise;
            float bn3(vec3 p) { return texture(uNoise, p * 0.015625).r; }`)
          .replace('#include <color_fragment>', `#include <color_fragment>
            if (vPlate.x > 0.5 && vPlate.x < 1.5) {
              float plate = 1.0 - vPlate.y;          // a glb's v runs the other way
              float plateK = floor(plate), plateU = clamp((fract(plate) - 0.01) / 0.98, 0.0, 1.0);
              float ang = atan(vRest0.x, vRest0.y + 0.06), alongS = -vRest0.z;      // round it from the top, and along it
              float belly = clamp(-cos(ang), 0.0, 1.0);
              // the coat is a picture (abdomenCoat): round the abdomen from the belly, and plate after plate down it.
              // Round it the coordinate jumps at the belly, so the picture is told how fast it is going by
              // whichever of two ways of counting does not jump here.
              float girth = ang / 6.2831853 + 0.5, other = fract(girth + 0.5);
              vec2 spotUv = vec2(girth, (plateK + plateU) / 6.0);
              vec2 gx = vec2(abs(dFdx(girth)) < abs(dFdx(other)) ? dFdx(girth) : dFdx(other), dFdx(spotUv.y));
              vec2 gy = vec2(abs(dFdy(girth)) < abs(dFdy(other)) ? dFdy(girth) : dFdy(other), dFdy(spotUv.y));
              vec4 coat = vec4(textureGrad(uCoat, spotUv, gx, gy).rgb, textureGrad(uCoatHair, spotUv, gx, gy).r);
              beeHair = coat.a;
              beeRelief = coat.a * 0.0012;
              // (the bands' hair is the most amber on a bee: the picture is painted paler than that)
              diffuseColor.rgb = beeGrade(coat.rgb) * mix(vec3(1.0), vec3(1.12, 0.86, 0.56), coat.a * 0.8) * (1.0 - 0.45 * belly);
            } else if (vPlate.x > 1.5) {
              // the plush's ground: round the thorax from the belly and back along it, or round the head from the
              // back of it and down the face (the head is first set upright, as it was made)
              vec3 q = vRest0 - vec3(0.0, 0.01, 0.0);
              float girth = atan(q.x, q.y), lower = (0.30 - q.z) / 0.62;
              if (vPlate.x > 2.5) {
                vec3 d = vRest0 - vec3(0.0, -0.03, 0.325);
                q = vec3(d.x, 0.951 * d.y + 0.309 * d.z, 0.951 * d.z - 0.309 * d.y) / 1.1;
                girth = atan(q.x, q.z);
                lower = (0.18 - q.y) / 0.375;
              }
              girth = girth / 6.2831853 + 0.5;
              float other = fract(girth + 0.5);
              vec2 gx = vec2(abs(dFdx(girth)) < abs(dFdx(other)) ? dFdx(girth) : dFdx(other), dFdx(lower));
              vec2 gy = vec2(abs(dFdy(girth)) < abs(dFdy(other)) ? dFdy(girth) : dFdy(other), dFdy(lower));
              vec2 groundUv = vec2(girth, clamp(lower, 0.0, 1.0));
              vec4 ground = vec4(textureGrad(uPlush, groundUv, gx, gy).rgb, textureGrad(uPlushHair, groundUv, gx, gy).r);
              // all of it where the fur is plush; on the polished back only a thin showing of its hairs
              float coated = max(smoothstep(0.1, 0.6, vCoat.y), ground.a * 0.25) * step(0.05, vCoat.x);
              // from far the tufts and hairs over it are gone (uBare), and their colour with them: then the ground
              // is not only what shows between them but the pale of their tips as well
              vec3 lit = mix(ground.rgb, vec3(1.1, 1.04, 0.95), 0.75 * uBare);
              diffuseColor.rgb = mix(diffuseColor.rgb, beeGrade(vTone * lit), coated);
              // round the bare middle of the back the fur is black at its root: a dark ring the fur grows out of
              if (vPlate.x < 2.5) diffuseColor.rgb *= 1.0 - 0.9 * beeRing(vRest0);
              beeHair = coated * mix(0.6, 1.0, ground.a);
              beeRelief = ground.a * coated * 0.0012;
              beeGlow = coated;
              if (vPlate.x < 2.5 && vRest0.y > 0.1 && abs(vRest0.z) < 0.28) {
                // the bare middle of the back (the scutum): polished shell the colour of a dark bottle, green in it
                beeScutum = beeCore(vRest0);
                #ifdef BEE_CHEAP
                // (a small bee: no grain to see, the average of what it would be)
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.012), 0.9 * beeScutum);
                #else
                vec3 grain = floor(vRest0 * 330.0);
                float speck = bh2(grain.xy + grain.z * 17.0);
                // dark bottle green, with patches of dark ochre in it, finely grained
                float ochre = smoothstep(0.38, 0.72, bn3(vRest0 * 38.0) * 0.65 + bn3(vRest0 * 150.0) * 0.35);
                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.006, 0.02, 0.013), vec3(0.15, 0.095, 0.02), 0.75 * ochre), 0.9 * beeScutum);
                beeDust = step(0.94, speck) * (1.0 - coated) * (1.0 - beeScutum);   // (none on the bare middle: polished, no specks)
                diffuseColor.rgb += beeDust * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(speck * 91.0)) * 0.6;
                #endif
              }
              // the skull, bare between the eyes: black polished shell
              if (vPlate.x > 2.5) {
                beeScutum = (1.0 - smoothstep(0.12, 0.4, vCoat.x)) * (1.0 - 0.8 * coated);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004, 0.006, 0.005), 0.95 * beeScutum);
              }
            }
            diffuseColor.rgb *= vAo;      // the baked shade
            // Chitin is not glass. It is finely pitted, and that breaks its shine into a rough glitter: a grain in
            // the relief and in how rough it is, wherever hair does not cover it (and gone where a pit would be
            // smaller than a pixel).
            #ifndef BEE_CHEAP
            beeGrain = bn3(vRest0 * 85.0) * 0.6 + bn3(vRest0 * 210.0) * 0.4;
            beeRelief += (1.0 - beeHair) * (beeGrain - 0.5) * 0.0011 * (1.0 + 2.5 * beeScutum) * (1.0 - clamp(length(fwidth(vRest0)) * 85.0, 0.0, 1.0));
            // and here and there a pit catches the light, green or gold, on the plates and the head as on the back
            if (vPlate.x > 0.5) {
              vec3 pitAt = floor(vRest0 * 300.0);
              float glint = bh2(pitAt.xy + pitAt.z * 23.0);
              float lit = step(0.965, glint) * (1.0 - beeHair) * (1.0 - clamp(length(fwidth(vRest0)) * 200.0, 0.0, 1.0));
              diffuseColor.rgb += lit * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(glint * 57.0)) * 0.4;
              beeDust = max(beeDust, lit * 0.8);
            }
            #endif`)
          // light gets in among hair from all round: the ground glows as the hairs over it do
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += (diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition)) * beeGlow;')
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            #ifndef BEE_CHEAP
            {
              vec3 spot = -vViewPosition, dpx = dFdx(spot), dpy = dFdy(spot);
              vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
              float det = dot(dpx, r1);
              normal = normalize(abs(det) * normal - sign(det) * (dFdx(beeRelief) * r1 + dFdy(beeRelief) * r2));
            }
            #endif`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            material.roughness = mix(mix(material.roughness + (beeGrain - 0.45) * 0.4, 1.0, max(vHairy, beeHair * 0.8)), 0.15, beeDust);
            material.roughness = mix(material.roughness, 0.22, beeScutum);
            #ifdef USE_CLEARCOAT
            material.clearcoat *= 1.0 - max(vHairy, beeHair);
            material.clearcoat = mix(material.clearcoat, 1.0, beeScutum);
            #endif`)
          // for the fluff pass: the painted plush is fur as well, most of the way
          .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 1.0 + 0.7 * beeGlow;' : '#include <dithering_fragment>');
      };
      mesh.material = chitin;
      // the same, without the grain, the glints and the bump, for the sparser bodies: small bees are most of a crowd
      cheapBody = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4 }); // (and no clear coat: a second shine for every light)
      cheapBody.defines = { BEE_CHEAP: '' };
      cheapBody.onBeforeCompile = chitin.onBeforeCompile;
      body = mesh;
    }
    parts.push(mesh);
  });
  names = Object.keys(parts[0].morphTargetDictionary!);
  for (const n of names) now[n] = goal[n] = 0;
  root = gltf.scene;
  if (crowd) {
    // the hive: every bee small, so the painted ground alone, and film for wings
    // and for a coat a few shells each, over the painted ground (?nofur: the ground alone)
    const coat = body && !query.has('nofur') ? { material: shellMaterial(body, names.length + 1), layers: HIVE_SHELLS, halo: query.has('nohalo') ? undefined : haloMaterial(body.geometry), haloAt: HALO.at } : undefined;
    shellU.uShells.value = HIVE_SHELLS;
    shellU.uShow.value = 1;
    bare.value = coat ? 0.75 : 1; // (most of the crowd has no shells over its ground: the ground is its coat)
    hive = makeHive(Object.entries(part).map(([name, mesh]) => ({
      name, geometry: mesh.geometry, material: mesh === wing.mesh ? wing.far! : (mesh.material as THREE.Material), names,
      sparse: mesh === body ? cheapBody : mesh === eyes ? cheapEye : undefined,
    })), crowd, coat, balls, Number(query.get('radius')) || (crowd === 1 ? 14.27 : query.has('hive') ? undefined : 10)); // (one bee: on the ball a crowd of 2000 has; the default crowd: a ball of 10 cm, half of them in the air)
    scene.add(hive.group);
    if (crowd && !query.has('clean')) startNotes(hive);
    // the meadow: flowers growing inwards from a sphere round the hive, its tallest reaching in near the bees (?noflowers:
    // none, the bees on their rounds as before)
    if (!query.has('noflowers')) {
      if (import.meta.env.DEV) try { meadowSaved = JSON.parse(localStorage.getItem(SAVED) ?? 'null') ?? undefined; } catch { /* none */ }
      if (meadowSaved?.v !== SAVED_V) meadowSaved = undefined; // (kept with other species: not these)
      plantMeadow(meadowRadii);
      // petals and clover leaves loose in the air round it (?nofloat for none)
      if (!query.has('nofloat') && !query.has('clean')) {
        floaters = makeFloaters(hive.radius, meadow?.colours ?? []);
        hive.group.add(floaters.group);
      }
    }
    // From outside the ball, a little above it, so near that it fills the viewport: its edge is a little past the top and
    // the bottom of the picture (the sides, the picture being wider, are left for the bees in the air). With the 90
    // degrees a crowd opens through that is 1.3 radii (a wide lens close), with 30 four (that is scale 1).
    camera.fov = THREE.MathUtils.clamp(Number(query.get('fov')) || 30, FOV[0], FOV[1]);
    camera.updateProjectionMatrix();
    // (far enough that the ball is some three quarters of the picture's height, the bees in the air round it)
    const away = THREE.MathUtils.clamp(hive.radius / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.72), hive.radius * 1.15, hive.radius * 6);
    controls.target.set(0, 0, 0);
    camera.position.set(0.3, 0.5, 4.2).normalize().multiplyScalar(away);
    home = camera.position.distanceTo(controls.target);
    controls.maxDistance = home / SCALES[SCALES.length - 1] + 1;
    // (the wheel no nearer than seen four times as large: closer the bees only fill the picture; nothing ever under a
    // bee's height and a little over the bees' backs: frame())
    nearest = home / 4;
    if (query.has('scale')) seen(Number(query.get('scale')) || 1);
    if (OPENING && !query.has('field')) openFirst = hive.fillHole(2, 12, 0.6, 1.4)[0] ?? -1; // (the page opens over the hole at the top: a dozen down it, to come up one after another)
    camera.far = Math.max(controls.maxDistance * 1.5, home + hive.radius * 7); // (and past the bees out on their rounds)
    camera.updateProjectionMatrix();
    if (query.has('field')) setField(true);
    await refsReady;
    if (bench && query.has('debug')) hiveBench(); // (the whole panel is for ?debug)
    sparser().then(() => {
      // the sparser bodies, to the crowd that has the low one: each bee wears its own
      for (const lv of [2, 3]) hive!.setGeometry(lv, levels[lv] as Record<string, THREE.BufferGeometry | undefined>);
      buildHeroes();
    });
    return;
  }
  if (body && !query.has('nofur')) {
    hairOn(body);
    shellsOn(body);
  }
  await sparser();
  scene.add(root);
  await refsReady;
  if (bench) build(names);
  pose(query.get('pose') ?? 'rest');
  if (refNames.includes(stored('bee-ref'))) showRef(stored('bee-ref'));
});

// ---- the bench: a slider per target, in dev or with ?settings ----------------------------------------------------------------
const bench = import.meta.env.DEV || query.has('settings');
const sliders: Record<string, HTMLInputElement> = {};

function build(all: string[]) {
  const el = document.createElement('div');
  el.className = 'bench';
  // the whole panel folds away to its one button, and stays that way over a reload
  const fold = document.createElement('button');
  fold.className = 'fold';
  const shut = (on: boolean) => {
    el.classList.toggle('shut', on);
    fold.textContent = on ? 'bench +' : '–';
    store('bee-bench', on ? 'shut' : '');
  };
  fold.onclick = () => shut(!el.classList.contains('shut'));
  el.append(fold);
  shut(stored('bee-bench') === 'shut');
  readout = document.createElement('div');
  readout.className = 'lod';
  el.append(scaleSlider(), lensSlider(), qualityButtons(), readout);
  drawn.px = 0;
  const poses = document.createElement('div');
  poses.className = 'poses';
  for (const name of Object.keys(POSES)) {
    const b = document.createElement('button');
    b.textContent = b.dataset.pose = name;
    b.onclick = () => pose(name);
    poses.append(b);
  }
  const many = document.createElement('button');
  many.textContent = 'hive →';
  many.onclick = () => (location.search = '');
  poses.append(many, pauseButton());
  el.append(poses);
  const refRow = refButtons(false);
  if (refRow) el.append(refRow);
  const groups: [string, (n: string) => boolean][] = [
    ['Wings', (n) => n.startsWith('wing')],
    ['Legs', (n) => /^(leg|pollen)/.test(n)],
    ['Body', (n) => n.startsWith('abdomen')],
    ['Head', (n) => !/^(wing|leg|pollen|abdomen)/.test(n)],
  ];
  for (const [title, mine] of groups) {
    const box = document.createElement('details');
    box.open = title !== 'Legs';
    box.innerHTML = `<summary>${title}</summary>`;
    for (const n of all.filter(mine)) {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'range';
      input.min = n.endsWith('twist') ? '-1' : '0';
      input.max = '1';
      input.step = '0.01';
      input.value = '0';
      input.oninput = () => {
        manual();
        now[n] = goal[n] = Number(input.value);
      };
      row.append(n.replace(/^(wing|leg|abdomen|head)s?_/, '').replace(/_/g, ' '), input);
      box.append(row);
      sliders[n] = input;
    }
    el.append(box);
  }
  document.body.append(el);
}

/** how large it is seen, in steps (and it follows the camera when something else moves it: scaleFollows) */
/** The lens. The field of view, in degrees, the way a camera is spoken of: wide (a big angle, near, edges bent, depth
 * exaggerated) or long (a small one, far, flat, things in a row of a size). By default the camera is moved as the
 * lens changes (a dolly zoom), so that what it looks at stays as large and only the perspective changes: how far
 * it is from the camera, and how far everything else, is what is then the difference. `?fov=` opens at one, and
 * `?nodolly` leaves the camera where it is, so that the lens zooms. */
const FOV = [8, 90];
const dolly = !query.has('nodolly');
let lensSlide: HTMLInputElement | undefined, lensSays: HTMLElement | undefined;
function lens35(fov: number) {
  return Math.round(12 / Math.tan(THREE.MathUtils.degToRad(fov / 2))); // mm of a 35 mm camera with this field of view tall
}
function setLens(wanted: number) {
  const fov = THREE.MathUtils.clamp(Math.round(wanted), FOV[0], FOV[1]);
  if (fov === camera.fov) return;
  if (dolly) {
    const k = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
    home *= k;
    HOME *= k;
    controls.maxDistance *= k;
    nearest *= k;
    camera.far = Math.max(camera.far, controls.maxDistance * 1.5);
  }
  camera.fov = fov;
  camera.updateProjectionMatrix();
  drawn.px = 0; // (what is drawn is by how large it is: the next frame says again)
  if (lensSlide && lensSays) {
    lensSlide.value = String(fov);
    lensSays.textContent = `${fov}° · ${lens35(fov)} mm`;
  }
}
if (!crowd && query.has('fov')) setLens(Number(query.get('fov')) || camera.fov); // (a crowd's camera is placed after)
function lensSlider() {
  const row = document.createElement('label');
  row.className = 'size lens';
  const slide = document.createElement('input'), says = document.createElement('span');
  slide.type = 'range';
  slide.min = String(FOV[0]);
  slide.max = String(FOV[1]);
  slide.step = '1';
  slide.value = String(camera.fov);
  says.textContent = `${Math.round(camera.fov)}° · ${lens35(camera.fov)} mm`;
  slide.oninput = () => setLens(Number(slide.value));
  lensSlide = slide;
  lensSays = says;
  row.append('lens', slide, says);
  return row;
}

/** the post chain, live: a folded section of sliders and the debug views */
function postSettings() {
  const box = document.createElement('details');
  box.className = 'size post';
  const title = document.createElement('summary');
  title.textContent = 'post';
  box.append(title);
  const row = (name: string, key: 'dof' | 'ssao' | 'look' | 'focus' | 'dim', min: number, max: number, step: number) => {
    const label = document.createElement('label');
    label.className = 'size lens';
    const slide = document.createElement('input'), says = document.createElement('span');
    slide.type = 'range';
    slide.min = String(min);
    slide.max = String(max);
    slide.step = String(step);
    slide.value = String(tune[key]);
    const show = () => (says.textContent = Number(slide.value).toFixed(step < 1 ? 2 : 0));
    slide.oninput = () => {
      tune[key] = Number(slide.value);
      show();
    };
    show();
    label.append(name, slide, says);
    box.append(label);
  };
  row('dof', 'dof', 0, 4, 0.05);
  row('ssao', 'ssao', 0, 3, 0.05);
  row('grade', 'look', 0, 1, 0.05);
  row('focus', 'focus', -10, 10, 0.1);
  row('dark', 'dim', 0, 1, 0.05);
  const views = document.createElement('div');
  views.className = 'poses';
  ['picture', 'blur', 'depth'].forEach((name, i) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.classList.toggle('on', i === tune.debug);
    b.onclick = () => {
      tune.debug = i;
      views.querySelectorAll('button').forEach((o, j) => o.classList.toggle('on', j === i));
    };
    views.append(b);
  });
  box.append(views);
  return box;
}

/** the meadow, live: how far out it grows, and whether the flowers behind the camera are hidden */
function meadowSettings() {
  const box = document.createElement('details');
  box.className = 'size post';
  const title = document.createElement('summary');
  title.textContent = 'meadow';
  const label = document.createElement('label');
  label.className = 'size lens';
  const slide = document.createElement('input'), says = document.createElement('span');
  Object.assign(slide, { type: 'range', min: '1.5', max: '8', step: '0.1', value: String(meadowRadii) });
  const show = () => (says.textContent = `${Number(slide.value).toFixed(1)} r`);
  let later = 0;
  slide.oninput = () => { show(); clearTimeout(later); later = window.setTimeout(() => plantMeadow(Number(slide.value)), 120); }; // (made again once it rests)
  show();
  label.append('radius', slide, says);
  const cull = document.createElement('button'), buttons = document.createElement('div');
  const say = () => { cull.textContent = `hide behind camera: ${flowerCull.value ? 'on' : 'off'}`; cull.classList.toggle('on', !!flowerCull.value); };
  cull.onclick = () => { flowerCull.value = flowerCull.value ? 0 : 1; say(); };
  say();
  buttons.className = 'poses';
  buttons.append(cull);
  box.append(title, label, buttons);
  return box;
}

/** a line a species: solo, mute, its json; its stem, its flowers and how many of it, times as set (the meadow made
 * again once a slider rests); and every species' json at once, or all back as set */
function speciesSettings() {
  const box = document.createElement('details');
  box.className = 'size post species';
  const title = document.createElement('summary');
  title.textContent = 'species';
  const list = document.createElement('div');
  let later = 0;
  const replant = () => { clearTimeout(later); later = window.setTimeout(() => plantMeadow(meadowRadii), 250); };
  const button = (text: string, act: (b: HTMLButtonElement) => void, on = false) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.classList.toggle('on', on);
    b.onclick = () => act(b);
    return b;
  };
  const copy = (b: HTMLButtonElement, what: unknown) => {
    void navigator.clipboard?.writeText(JSON.stringify(what, null, 2));
    const was = b.textContent;
    b.textContent = 'copied';
    setTimeout(() => (b.textContent = was), 900);
  };
  const render = () => {
    list.replaceChildren();
    const base = meadowBase();
    base.forEach((sp, i) => {
      const t = tweaks[i] ?? (tweaks[i] = untweaked());
      const head = document.createElement('div'), name = document.createElement('span');
      head.className = 'poses kind';
      name.className = 'name';
      name.textContent = `${i + 1} ${sp.name ?? ''}`;
      const solo = button('solo', (b) => { t.solo = !t.solo; b.classList.toggle('on', t.solo); showSpecies(); }, t.solo);
      const mute = button('mute', (b) => { t.mute = !t.mute; b.classList.toggle('on', t.mute); showSpecies(); }, t.mute);
      head.append(name, solo, mute, button('json', (b) => copy(b, tuned(sp, t))));
      list.append(head);
      const slider = (label: string, key: 'stem' | 'size' | 'amount', min: number, max: number) => {
        const row = document.createElement('label'), slide = document.createElement('input'), says = document.createElement('span');
        row.className = 'size lens';
        Object.assign(slide, { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(t[key]) });
        const show = () => (says.textContent = `×${Number(slide.value).toFixed(2)}`);
        slide.oninput = () => { t[key] = Number(slide.value); show(); replant(); };
        show();
        row.append(label, slide, says);
        list.append(row);
      };
      slider('stem', 'stem', 0.3, 2.5);
      slider('size', 'size', 0.3, 3);
      slider('amount', 'amount', 0, 3);
    });
  };
  const top = document.createElement('div');
  top.className = 'poses';
  top.append(
    button('copy all json', (b) => copy(b, { seed: meadowSeed(), species: meadowBase().map((sp, i) => tuned(sp, tweaks[i])), layout: meadowSaved?.layout ?? LAYOUT })),
    button('reset all', () => { tweaks = meadowBase().map(untweaked); render(); plantMeadow(meadowRadii); }),
  );
  render();
  box.append(title, top, list);
  return box;
}

function scaleSlider() {
  const size = document.createElement('label');
  size.className = 'size';
  const slide = document.createElement('input'), says = document.createElement('span');
  slide.type = 'range';
  slide.min = '0';
  slide.max = String(SCALES.length - 1);
  slide.step = '1';
  slide.oninput = () => seen(SCALES[Number(slide.value)]);
  scaleSlide = slide;
  scaleSays = says;
  size.append('scale', slide, says);
  return size;
}

/** a button a photograph in process/ref: the bee's (named 1, 2, top, ...) or the hive's (named hive-...) */
function refButtons(forHive: boolean) {
  const mine = refNames.filter((n) => n.startsWith('hive') === forHive);
  if (!mine.length) return undefined;
  const row = document.createElement('div');
  row.className = 'poses refs';
  for (const name of mine) {
    const b = document.createElement('button');
    b.textContent = `ref ${name.replace(/^hive-/, '')}`;
    b.dataset.ref = name;
    b.onclick = () => showRef(shown === name ? '' : name);
    row.append(b);
  }
  return row;
}

/** how much is spent on a bee: 1x, 2x, 4x */
function qualityButtons() {
  const grades = document.createElement('div');
  grades.className = 'poses quality';
  for (const q of [1, 2, 4]) {
    const b = document.createElement('button');
    b.textContent = `${q}×`;
    b.classList.toggle('on', q === quality);
    b.onclick = () => {
      quality = q;
      store('bee-q', String(q));
      drawn.px = 0;
      grades.querySelectorAll('button').forEach((other) => other.classList.toggle('on', other === b));
    };
    grades.append(b);
  }
  return grades;
}

/** in the hive the bench is only the way back, and what a frame costs */
function hiveBench() {
  const el = document.createElement('div');
  el.className = 'bench shut';
  const back = document.createElement('button');
  back.className = 'fold';
  back.textContent = '← one bee';
  back.onclick = () => (location.search = '?detail');
  readout = document.createElement('div');
  readout.className = 'lod';
  const hold = pauseButton();
  hold.className = 'fold';
  const refs = refButtons(true);
  el.append(back, hold, lightButton(), scaleSlider(), lensSlider(), qualityButtons(), ...(post ? [postSettings()] : []), ...(meadow ? [meadowSettings(), speciesSettings()] : []), ...(refs ? [refs] : []), readout);
  document.body.append(el);
}

// ---- the references (dev): photographs beside the bee ------------------------------------------------------------------------
// Whatever images lie in process/ref, which is not in the repo and never in a build: the dev server lists them
// (vite.config.ts). A `ref` button puts one in the left half of the window and the scene in the right, and for
// the ones it knows (by file name) poses the bee and stands the camera where the photographer stood. Orbit from there.
const refUrl: Record<string, string> = {};
let refNames: string[] = [];
const refsReady: Promise<void> = import.meta.env.DEV && !query.has('clean')
  ? fetch('/__refs')
      .then((r) => r.json())
      .then((files: string[]) => {
        for (const f of files) refUrl[f.replace(/\.\w+$/, '')] = `/process/ref/${f}`;
        refNames = Object.keys(refUrl).sort();
        if (refNames.length) document.body.append(refPane);
      })
      .catch(() => {})
  : Promise.resolve();
const REF_VIEWS: Record<string, { pose: string; eye: number[]; at: number[]; pitch: number }> = {
  '1': { pose: 'hover', eye: [-2.8, -0.1, 2.0], at: [0, -0.2, -0.2], pitch: 0.32 }, // from ahead on its right, nose a little up
  '2': { pose: 'hover', eye: [3.0, 0.3, 1.7], at: [0, -0.15, -0.3], pitch: 0.12 }, // from its left
  '3': { pose: 'fold', eye: [1.9, 0.55, 1.75], at: [0, -0.05, -0.1], pitch: 0 }, // standing, from ahead on its left
  top: { pose: 'rest', eye: [-0.85, 3.1, -0.6], at: [0, 0, -0.45], pitch: 0 }, // from above, wings out, its head to the right
};
let shown = '';
const refPane = document.createElement('div');
refPane.className = 'refpane';
const refImage = document.createElement('img');
refPane.append(refImage);

/** what the bench remembers over a reload (which reference, folded or not) */
function stored(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private window: it just will not be remembered
  }
}

function showRef(name: string) {
  shown = name;
  store('bee-ref', name);
  document.body.classList.toggle('ref', !!name);
  document.querySelectorAll<HTMLButtonElement>('.bench .refs button').forEach((b) => b.classList.toggle('on', b.dataset.ref === name));
  if (name) {
    refImage.src = refUrl[name];
    // half a window is not much: fold the sliders away so the bench does not stand in front of the bee
    document.querySelectorAll<HTMLDetailsElement>('.bench details').forEach((d) => (d.open = false));
  }
  const view = REF_VIEWS[name];
  if (root) root.rotation.x = view ? -view.pitch : 0;
  resize();
  if (view) {
    pose(view.pose);
    // half a window is narrow: stand further back until the whole bee is in it
    const back = Math.max(1, 1.15 / camera.aspect);
    controls.target.fromArray(view.at);
    camera.position.fromArray(view.eye).sub(controls.target).multiplyScalar(back).add(controls.target);
  }
  // Where the camera now stands is scale 1 for this reference: the slider goes from here, and the photograph
  // shrinks and grows with the bee (refZoom), so the two are always the same size to hold against each other.
  if (!crowd) home = view ? camera.position.distanceTo(controls.target) : HOME;
}

/** the slider and its number say how large the bee is seen, whoever moved the camera: the slider itself (in its
 * steps), the wheel or two fingers (anywhere between: the slider then stands at the nearest step) */
let scaleSlide: HTMLInputElement | undefined, scaleSays: HTMLElement | undefined, saidScale = 0;
function scaleFollows() {
  if (!scaleSlide || !scaleSays) return;
  const scale = home / camera.position.distanceTo(controls.target);
  if (Math.abs(scale - saidScale) < 0.004 * scale) return;
  saidScale = scale;
  const near = SCALES.reduce((best, v, i) => (Math.abs(Math.log(v / scale)) < Math.abs(Math.log(SCALES[best] / scale)) ? i : best), 0);
  scaleSlide.value = String(near);
  scaleSays.textContent = `×${Math.abs(scale - SCALES[near]) < 0.006 ? SCALES[near] : scale.toFixed(2)}`;
}

/** the photograph beside the bee, as much smaller or larger as the bee is seen */
let refScale = 1;
function refZoom() {
  if (!shown) return;
  const scale = home / camera.position.distanceTo(controls.target);
  if (Math.abs(scale - refScale) < 0.002) return;
  refScale = scale;
  refImage.style.transform = `scale(${scale})`;
}

// ---- the anatomy -----------------------------------------------------------------------------------------------------------
// Seen large (the scale at 0.75 or more), the one bee names its parts: the pointer over one, or a finger on it,
// and a card says what it is and what it is for. The file says which part each vertex is of (_PART, in the order
// of model/bee.py's PARTS); the eyes are a mesh of their own, compound at the sides, simple on the crown.
const ANATOMY: [string, string][] = [
  ['Thorax', 'The engine. It is packed with the flight muscle that beats the wings some 230 times a second, and all six legs and four wings are joined to it.'],
  ['Abdomen', 'Holds the honey stomach, the wax glands underneath and the heart along the back. Its plates slide over one another, so it can stretch, curl and pump air.'],
  ['Sting', 'Hidden in the last segment: a barbed lance that was once an egg-laying tube, so only females have one. A worker that stings a mammal leaves it behind and dies.'],
  ['Head', 'Carries the senses and the mouth: two compound eyes, three simple eyes, the antennae, and a brain of about a million nerve cells.'],
  ['Antenna', 'Nose, fingertips and ears in one. It smells, tastes, feels, and picks up vibration and moving air. Twelve segments on a worker, with an elbow after the first.'],
  ['Mandible', 'Jaws that close sideways, smooth and spoon-shaped. They knead wax, carry out rubbish, feed the brood and bite; they do not chew food.'],
  ['Fore leg', 'Has a notch with a comb in it, the antenna cleaner: the bee draws an antenna through it to wipe it clean.'],
  ['Middle leg', 'Brushes pollen off the thorax and hands it back to the hind leg. A spur on it helps pry the pollen loads off in the hive.'],
  ['Hind leg', 'The pollen carrier. Combs on its inner side rake the pollen together, and a press at the joint pushes it up into the basket.'],
  ['Pollen basket', 'The corbicula: a smooth hollow on the outside of the hind shin, fenced with curved hairs, where pollen wetted with nectar is packed into a ball.'],
  ['Fore wing', 'The larger pair. A thin film on a net of veins; in flight it is hooked to the hind wing, so the two beat as one.'],
  ['Hind wing', 'Its front edge carries a row of some twenty hooks, the hamuli, that catch a fold on the fore wing.'],
  ['Tongue', 'The proboscis: a hairy tongue in a sheath made of other mouthparts, unfolded to lap nectar and folded back under the head.'],
  ['Compound eye', 'About 6 900 facets on a worker, each with its own lens. It sees ultraviolet, blue and green but not red, and the polarised light of the sky. Hairs grow between the facets.'],
  ['Simple eyes', 'Three ocelli on the crown. They form no picture; they measure light, and help the bee hold itself level in flight.'],
];
const card = document.createElement('div');
card.className = 'anatomy';
card.hidden = true;
document.body.append(card);
const pointer = new THREE.Vector2(), caster = new THREE.Raycaster();
let asked = false, named = -1;

function nameAt(x: number, y: number) {
  const box = canvas.getBoundingClientRect();
  pointer.set(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2);
  card.style.left = `${Math.min(x + 18, innerWidth - 276)}px`;
  card.style.top = `${Math.min(y + 18, innerHeight - 150)}px`;
  asked = true;
}

/** once a frame at most, and only when the pointer has moved: a ray against a posed bee is not cheap */
function anatomy() {
  if (!asked) return;
  asked = false;
  let part = -1;
  const large = camera.position.distanceTo(controls.target) <= home / 0.74;
  if (large && !hive && !query.has('clean')) {
    caster.setFromCamera(pointer, camera);
    const hit = caster.intersectObjects(parts, false)[0];
    if (hit?.face) {
      const mesh = hit.object as THREE.Mesh, where = mesh.geometry.getAttribute('_part');
      if ((mesh.material as THREE.Material).name === 'eye' || mesh === eyes) {
        part = Math.abs(mesh.geometry.getAttribute('position').getX(hit.face.a)) < 0.08 ? 14 : 13;
      } else if (where) part = Math.round(where.getX(hit.face.a));
    }
  }
  if (part === named) return;
  named = part;
  card.hidden = part < 0;
  if (part >= 0) card.innerHTML = `<b>${ANATOMY[part][0]}</b>${ANATOMY[part][1]}`;
}
canvas.addEventListener('pointermove', (e) => nameAt(e.clientX, e.clientY));
canvas.addEventListener('pointerdown', (e) => nameAt(e.clientX, e.clientY));
canvas.addEventListener('pointerleave', () => nameAt(-1e4, -1e4));

// ---- the heroes ------------------------------------------------------------------------------------------------------------
// The crowd is instanced, and wears one level of body and a few shells of coat, which close up is dots. The
// nearest bees, as many as the quality allows (so many a size), are taken out of the crowd (their instance is
// scaled to nothing) and drawn as the one bee is: the whole body, and its strands and tufts. A hero is a group of
// the whole bee's three meshes and its hairs, put where the bee is and given its pose each frame; there are as many
// as are needed, and one that is not any more goes back in the pool. It does not change at once: its hairs come in
// (so many of them drawn) as its shells in the crowd go, over HERO_FADE seconds, and the other way round as it goes back.
type Hero = { group: THREE.Group; meshes: THREE.Mesh[]; hair: { mesh: THREE.Mesh; names: string[] }[]; fade: number; going: boolean };
const HERO_FADE = 0.4;
let heroBase: { body: THREE.Mesh; wing: THREE.Mesh; eye: THREE.Mesh; names: string[][] } | undefined;
const heroPool: Hero[] = [];
const heroes = new Map<number, Hero>();
let heroTick = 0;

function buildHeroes() {
  const { body, wing: blades, eye } = heroSource;
  if (!hive || !body || !blades || !eye || query.has('nofur')) return;
  body.material = part.body.material;
  blades.material = wing.far!;
  eye.material = part.eye.material;
  const start = hairs.length;
  hairOn(body); // the strands and tufts are children of the body, one mesh a set of targets
  heroBase = { body, wing: blades, eye, names: hairs.slice(start).map((h) => h.names) };
}

function newHero(): Hero {
  const base = heroBase!, group = new THREE.Group();
  const body = base.body.clone(), blades = base.wing.clone(), eye = base.eye.clone();
  group.add(body, blades, eye);
  for (const mesh of [body, blades, eye]) mesh.frustumCulled = false; // (a bee at the edge of the picture is posed by morphs: its rest-pose bounds are not where it is)
  group.matrixAutoUpdate = false;
  scene.add(group);
  const hero: Hero = { group, meshes: [body, blades, eye], hair: body.children.map((c, j) => ({ mesh: c as THREE.Mesh, names: base.names[j] })), fade: 0, going: false };
  // (the heroes share their hairs' geometry: each draws its share of them, and puts the range back)
  for (const { mesh } of hero.hair) {
    const g = mesh.geometry, all = g.index ? g.index.count : g.getAttribute('position').count;
    let was = 0;
    mesh.onBeforeRender = () => {
      was = g.drawRange.count;
      g.drawRange.count = Math.round((Math.min(was, all) / PER) * hero.fade) * PER;
    };
    mesh.onAfterRender = () => void (g.drawRange.count = was);
  }
  return hero;
}

const heroAt: Record<string, number> = {}; // (a name's column in a row of weights; filled when the names are known)
function poseHero(h: Hero, row: Float32Array) {
  if (!heroAt[names[0]]) names.forEach((n, i) => (heroAt[n] = i + 1));
  const at = heroAt;
  for (const mesh of h.meshes) for (const [n, j] of Object.entries(mesh.morphTargetDictionary!)) mesh.morphTargetInfluences![j] = row[at[n]];
  for (const { mesh, names: ns } of h.hair) ns.forEach((n, j) => (mesh.morphTargetInfluences![j] = row[at[n]]));
}

const heroPoint = new THREE.Vector3(), heroMatrix = new THREE.Matrix4();
function chooseHeroes() {
  if (!hive || !heroBase) return;
  // as many as the quality says; a bee is one when it is at least 600 / quality pixels to a cm (a little less, to keep it)
  const cap = quality === 4 ? 20 : quality === 2 ? 10 : 3, need = 600 / quality;
  const size = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const near: [number, number][] = [];
  for (let i = 0; i < hive.count; i++) {
    if (hive.lofi(i)) continue; // (the inner ball's bees stay the sparsest)
    hive.where(i, heroPoint).applyMatrix4(hive.group.matrixWorld); // (the ball turns: where it is in the world)
    const d = camera.position.distanceTo(heroPoint);
    if (canvas.height / (size * d) >= need * (heroes.has(i) ? 0.9 : 1)) near.push([heroes.has(i) ? d * 0.85 : d, i]); // (a hero keeps its place against one a little nearer: at the cap two would trade every few frames)
  }
  near.sort((a, b) => a[0] - b[0]);
  const want = new Set(near.slice(0, cap).map((n) => n[1]));
  for (const [i, h] of heroes) h.going = !want.has(i); // (it fades back into the crowd, see placeHeroes)
  for (const i of want) {
    if (heroes.has(i)) continue;
    const h = heroPool.pop() ?? newHero();
    h.group.visible = true;
    h.fade = 0;
    h.going = false;
    heroes.set(i, h);
    hive.hide(i, true);
    hive.coat(i, 1);
  }
}

function placeHeroes(dt: number) {
  if (!hive || !heroBase) return;
  for (const [i, h] of heroes) {
    h.fade = THREE.MathUtils.clamp(h.fade + (h.going ? -dt : dt) / HERO_FADE, 0, 1);
    hive.coat(i, 1 - h.fade);
    if (h.going && h.fade <= 0) {
      hive.hide(i, false);
      h.group.visible = false;
      heroPool.push(h);
      heroes.delete(i);
      continue;
    }
    hive.matrix(i, heroMatrix);
    h.group.matrix.copy(heroMatrix); // (hive.matrix is already in the world: on the turning ball)
    h.group.matrixWorldNeedsUpdate = true;
    poseHero(h, hive.row(i));
  }
}

let floaters: ReturnType<typeof makeFloaters> | null = null;
const hiveCam = new THREE.Vector3(), hiveInv = new THREE.Matrix4();
let sceneT = 0; // (s of the hive's own time: the dance's bullet time slows it, a pause holds it)

// ---- a bee on the lens -------------------------------------------------------------------------------------------------------
// Now and then (every 25 to 70 s; ?lens one every few seconds, ?nolens never) a bee walks across the camera, on its
// glass: seen from under, its belly and its feet to us, a third of the picture long. It comes in at an edge, wanders
// across (stopping once, some of them, to wipe its face), and goes out at another. In picture heights (x across, y
// up, from the middle). The focus stays on the hive: the bee, so near the lens, is a blur going over the picture.
const LENS = { every: query.has('lens') ? [2, 5] : [25, 70], tall: 0.36, pace: 0.24 };
const LENS_ON = !!crowd && !query.has('nolens') && !query.has('clean');
type LensBee = { hero: Hero; x: number; y: number; a: number; phase: number; gait: number; groom: number; stopAt: number; stopFor: number; t: number; seed: number; inside: boolean };
let lensBee: LensBee | null = null, lensHero: Hero | null = null, lensNext = 8 + Math.random() * 10, lensClock = 0, lensRow: Float32Array | null = null;
const lensCol: Record<string, number> = {};
const lensAhead = new THREE.Vector3(), lensUp = new THREE.Vector3(), lensLeft = new THREE.Vector3(), lensAt = new THREE.Vector3();
const lensSize = new THREE.Vector3(1.05, 1.05, 1.05), camRight = new THREE.Vector3(), camUpV = new THREE.Vector3(), camFwd = new THREE.Vector3();
/** how far in front of the camera a bee of its own size is LENS.tall of the picture, cm */
const lensDistance = () => (1.85 * 1.05) / (LENS.tall * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
function lens(dt: number) {
  if (!LENS_ON || !hive || !heroBase) return;
  if (!paused) lensClock += dt;
  if (!lensBee && lensClock > lensNext && !riding && !openOn) {
    // in at an edge, a bee's length outside it, heading in towards somewhere near the middle
    const w = camera.aspect / 2 + LENS.tall * 0.7, h = 0.5 + LENS.tall * 0.7, side = Math.floor(Math.random() * 4);
    const x = side < 2 ? (side ? w : -w) : (Math.random() - 0.5) * camera.aspect, y = side < 2 ? (Math.random() - 0.5) * 0.8 : side === 2 ? h : -h;
    const tx = (Math.random() - 0.5) * camera.aspect * 0.5, ty = (Math.random() - 0.5) * 0.4;
    lensHero ??= newHero();
    lensHero.fade = 1;
    lensHero.group.visible = true;
    lensBee = { hero: lensHero, x, y, a: Math.atan2(ty - y, tx - x), phase: 0, gait: 0, groom: 0, stopAt: Math.random() < 0.6 ? 1.5 + Math.random() * 2 : 1e9, stopFor: 1.5 + Math.random() * 2, t: 0, seed: Math.random() * 100, inside: false };
  }
  const b = lensBee;
  if (!b) return;
  // walking: a wander on its heading; stopped, a while, wiping its face with one front foot and the other
  if (!paused) {
    b.t += dt;
    const stopped = b.t > b.stopAt && b.t < b.stopAt + b.stopFor;
    b.gait += ((stopped ? 0 : 1) - b.gait) * (1 - Math.exp(-dt * 6));
    b.groom += ((stopped ? 1 : 0) - b.groom) * (1 - Math.exp(-dt * 4));
    b.a += (Math.sin(b.t * 0.9 + b.seed) * 0.5 + Math.sin(b.t * 2.1 + b.seed * 2) * 0.3) * dt * b.gait;
    const step = LENS.pace * b.gait * dt;
    b.x += Math.cos(b.a) * step;
    b.y += Math.sin(b.a) * step;
    b.phase += (LENS.pace * b.gait / (LENS.tall * 0.28)) * dt * 6.2832;
  }
  const w = camera.aspect / 2 + LENS.tall * 0.75, h = 0.5 + LENS.tall * 0.75;
  const inFrame = Math.abs(b.x) < camera.aspect / 2 && Math.abs(b.y) < 0.5;
  if (inFrame) b.inside = true;
  const out = Math.abs(b.x) > w || Math.abs(b.y) > h;
  if ((b.inside && out) || b.t > 30 || (out && b.t > 4)) { // (and one that wandered off without coming in, or for too long)
    // out: gone, till the next
    b.hero.group.visible = false;
    lensBee = null;
    notes?.lens(null);
    lensClock = 0;
    lensNext = LENS.every[0] + Math.random() * (LENS.every[1] - LENS.every[0]);
    return;
  }
  // on the glass: its up into the picture (its back away from us), its heading across it
  camera.updateMatrixWorld();
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUpV.setFromMatrixColumn(camera.matrixWorld, 1);
  camFwd.setFromMatrixColumn(camera.matrixWorld, 2).negate();
  const d = lensDistance(), H = 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  lensUp.copy(camFwd);
  lensAhead.copy(camRight).multiplyScalar(Math.cos(b.a)).addScaledVector(camUpV, Math.sin(b.a));
  lensLeft.crossVectors(lensUp, lensAhead);
  lensAt.copy(camera.position).addScaledVector(camFwd, d).addScaledVector(camRight, b.x * H).addScaledVector(camUpV, b.y * H);
  b.hero.group.matrix.makeBasis(lensLeft, lensUp, lensAhead).scale(lensSize).setPosition(lensAt);
  // (and in the field notes: a louse on the lens)
  if (notes) {
    const ph = canvas.clientHeight;
    notes.lens({ x: canvas.clientWidth / 2 + b.x * ph, y: ph / 2 - b.y * ph, size: LENS.tall * ph, seed: b.seed });
  }
  b.hero.group.matrixWorldNeedsUpdate = true;
  // its pose: a walk on its two tripods, its antennae feeling about, grooming when stopped
  if (!lensRow) {
    lensRow = new Float32Array(names.length + 1);
    names.forEach((n, i) => (lensCol[n] = i + 1));
  }
  const row = lensRow, set = (n: string, v: number) => lensCol[n] && (row[lensCol[n]] = v);
  row.fill(0);
  row[0] = 1;
  const c = Math.cos(b.phase), sw = Math.sin(b.phase), g = b.gait, tt = lensClock;
  for (const leg of LEGS) {
    const tri = TRIPOD.has(leg), cs = tri ? c : -c, sn = tri ? sw : -sw;
    set(`leg_${leg}_fwd`, Math.max(0, cs) * 0.8 * g);
    set(`leg_${leg}_back`, Math.max(0, -cs) * 0.8 * g);
    set(`leg_${leg}_lift`, Math.max(0, -sn) * 0.8 * g);
  }
  const wipe = Math.sin(tt * 6 + b.seed);
  if (b.groom > 0.01) {
    set('leg_fl_lift', Math.max(0, wipe) * 0.9 * b.groom);
    set('leg_fr_lift', Math.max(0, -wipe) * 0.9 * b.groom);
    set('head_down', 0.35 * b.groom);
  }
  set('abdomen_left', Math.max(0, sw) * 0.25 * g);
  set('abdomen_right', Math.max(0, -sw) * 0.25 * g);
  set('abdomen_stretch', 0.12 + 0.1 * Math.sin(tt * 3.1 + b.seed));
  set('abdomen_down', 0.12);
  set('antenna_l_up', 0.35 + 0.35 * Math.sin(tt * 6 + b.seed));
  set('antenna_r_up', 0.35 + 0.35 * Math.sin(tt * 6 + b.seed + 2));
  set('antenna_l_out', 0.3 + 0.3 * Math.sin(tt * 2.3 + b.seed * 2));
  set('antenna_r_out', 0.3 + 0.3 * Math.sin(tt * 2.3 + b.seed * 2 + 1.4));
  set('wing_l_fold', 0.9);
  set('wing_r_fold', 0.9);
  poseHero(b.hero, row);
}

// ---- the room ----------------------------------------------------------------------------------------------------------------
// A hive's comb is lit from beneath in a dark room: a warm lamp under it (and the comb's own cells glowing, see
// hive.ts), the room near black and brown. Light off (the bench's button, ?light=0) it is dim and cold: blue
// grey where the room's glow was, the bees only a rim of cold light and a glint. The light eases on and off.
const under = new THREE.DirectionalLight(0xffb347, 0);
under.position.set(0, -6, 4);
under.visible = false;
scene.add(under);
let lightGoal = query.get('light') === '0' ? 0 : 1;
// The room: white (the default), ?black, or ?dark for the warm dark room with what is far from the hive dimmed
const ROOM = !crowd ? 'paper' : query.has('black') ? 'black' : query.has('dark') ? 'dark' : 'white';
const WHITE = ROOM === 'white';
if (WHITE) document.body.classList.add('white');
const warm = { sun: new THREE.Color(0xffb870), fill: new THREE.Color(0xffa050), room: new THREE.Color(0x0e0703) };
const cold = { sun: new THREE.Color(0x6f8cc8), fill: new THREE.Color(0x3c5a9a), room: new THREE.Color(0x05070c) };
// In a crowd the lights go round with the camera: the lamp, the sun and the fill stand where they stood for a camera
// in front of the ball, turned to wherever the camera is about it (its way out from the ball's middle, so from the
// flowers' sphere, not a lamp on the camera; the picture's up and right about that way), eased (LIGHT_FOLLOW a
// second) so a camera close in, turning fast, does not swing them. Lit the same from any side.
const LIGHT_FOLLOW = 1.5;
const RIG = { under: new THREE.Vector3(0, -1.5, 4), sun: sun.position.clone(), fill: fill.position.clone() }; // (right, up, towards the camera)
const rigOut = new THREE.Vector3(0, 0, 1), rigUp = new THREE.Vector3(0, 1, 0), rigRight = new THREE.Vector3(), rigWant = new THREE.Vector3(), rigBall = new THREE.Vector3();
const rigPlace = (light: THREE.DirectionalLight, at: THREE.Vector3) =>
  light.position.copy(rigBall).addScaledVector(rigRight, at.x).addScaledVector(rigUp, at.y).addScaledVector(rigOut, at.z);
function aimLights(dt: number) {
  rigBall.setFromMatrixPosition(hive!.group.matrixWorld);
  const k = 1 - Math.exp(-dt * LIGHT_FOLLOW);
  rigWant.subVectors(camera.position, rigBall).normalize();
  if (rigWant.lengthSq() > 0.5) rigOut.lerp(rigWant, k).normalize();
  rigWant.set(0, 1, 0).applyQuaternion(camera.quaternion); // (the picture's up)
  rigUp.lerp(rigWant, k);
  rigUp.addScaledVector(rigOut, -rigUp.dot(rigOut));
  if (rigUp.lengthSq() < 1e-4) rigUp.set(0, 1, 0).addScaledVector(rigOut, -rigOut.y);
  rigUp.normalize();
  rigRight.crossVectors(rigUp, rigOut);
  rigPlace(under, RIG.under);
  rigPlace(sun, RIG.sun);
  rigPlace(fill, RIG.fill);
  under.target.position.copy(rigBall), sun.target.position.copy(rigBall), fill.target.position.copy(rigBall);
  under.target.updateMatrixWorld(), sun.target.updateMatrixWorld(), fill.target.updateMatrixWorld();
}
function lighting(dt: number) {
  under.visible = true;
  if (hive) aimLights(dt);
  lightOn.value += (lightGoal - lightOn.value) * (1 - Math.exp(-dt * 4));
  const l = lightOn.value;
  under.intensity = 3.2 * l;
  sun.color.copy(cold.sun).lerp(warm.sun, l);
  sun.intensity = THREE.MathUtils.lerp(0.6, 0.3, l);
  fill.color.copy(cold.fill).lerp(warm.fill, l);
  fill.intensity = THREE.MathUtils.lerp(0.45, 0.12, l);
  scene.environmentIntensity = THREE.MathUtils.lerp(0.2, 0.1, l);
  glow.value = THREE.MathUtils.lerp(0.15, 0.8, l);
  grade.value.set(THREE.MathUtils.lerp(0.45, 0.85, l), THREE.MathUtils.lerp(0.5, 0.62, l), THREE.MathUtils.lerp(0, 0.2, l)); // how much colour, how bright, how amber
  if (WHITE) paper.value.set(0xffffff);
  else if (ROOM === 'black') paper.value.set(0x000000);
  else paper.value.copy(cold.room).lerp(warm.room, l);
  renderer.setClearColor(paper.value);
}
function lightButton() {
  const b = document.createElement('button');
  b.className = 'fold';
  const say = () => (b.textContent = lightGoal ? 'light: on' : 'light: off');
  say();
  b.onclick = () => {
    lightGoal = lightGoal ? 0 : 1;
    say();
  };
  return b;
}

// ---- the picture after the scene ---------------------------------------------------------------------------------------------
// One chain of passes over what was drawn (post.ts): fur let to spread at its edge, the occlusion in creases (SSAO),
// depth of field, a little bloom and a colour grade. In a crowd, in its dark room, all of them: the photographs it
// is held against are macro, and shallow, and graded. The one bee on its paper keeps only the fur: the paper is the
// page's and may not be graded. ?fluff=0 draws straight to the window; ?dof=, ?ssao= and ?look= are how much (0 off,
// 1 as it is in a crowd) of the others, for either.
const FLUFF = Number(query.get('fluff') ?? 1);
const post = FLUFF > 0 ? makePost(renderer, LITE) : undefined;
const paper = post?.paper ?? { value: new THREE.Color(0xe8e3d6) };
flowerPaper.value = paper.value; // (a stem fades into the paper at its root: by alpha through the post chain, else into its colour)
flowerPaperDrawn.value = post ? 0 : 1;
const spread = post?.spread ?? { value: 3 };
const drew = { tris: 0, calls: 0 };

/** cm from the camera that is sharp: on a ball the bees' backs on its near side (the ball's radius, and a bee's height, from the middle) */
const hiveFocus = () => choreFocus ?? Math.max(0.15, camera.position.distanceTo(controls.target) - (hive ? hive.radius + 0.8 : 0) + tune.focus);
function draw() {
  if (post) {
    // sharp where the camera looks: on a ball the bees' backs on its near side (the ball's radius, and a bee's height, from the middle)
    if (field?.on.value) {
      field.flowers.lod(camera, renderer.domElement.height, performance.now() / 1000);
      const done = post.render(field.scene, camera, { focus: fieldFocus, dof: tune.dof * 0.6, ssao: 0, look: tune.look, light: 1, fov: camera.fov, time: performance.now() / 1000, debug: tune.debug, vignette: 0, blur: FIELD_BLUR });
      (drew.tris = done.tris), (drew.calls = done.calls);
      return;
    }
    const focus = hiveFocus();
    if (meadow?.group.visible) meadow.lod(camera, renderer.domElement.height, performance.now() / 1000); // (far plants in fewer triangles)
    const done = post.render(scene, camera, { focus, dof: tune.dof * lensOpen, ssao: tune.ssao, look: tune.look, light: lightOn.value, fov: camera.fov, time: performance.now() / 1000, debug: tune.debug, vignette: WHITE ? 0 : 1, dim: hive && tune.dim > 0 ? { centre: hive.group.position, from: hive.radius + 1.8, to: hive.radius * 2.6, amount: tune.dim } : undefined });
    drew.tris = done.tris;
    drew.calls = done.calls;
  } else {
    renderer.render(field?.on.value ? field.scene : scene, camera);
    drew.tris = renderer.info.render.triangles;
    drew.calls = renderer.info.render.calls;
  }
}

// ---- the frame -------------------------------------------------------------------------------------------------------------
// The hive is drawn at 1 pixel to a pixel unless picked otherwise: every pass of the post chain is paid for per pixel. The settings
// wheel top right (or =, the key whatever the layout puts it on) picks 1, 1.5 or 2, kept for the next visit; ?dpr= sets
// it for the one; never over 2, nor over what the screen has
const DPRS = [1, 1.5, 2];
const dprKept = (() => { try { return Number(localStorage.getItem('hive-dpr')); } catch { return 0; } })();
let dprCap = Math.min(Number(query.get('dpr')) || (DPRS.includes(dprKept) ? dprKept : crowd ? 1 : 2), 2);
let sayDpr = () => {};
function setDpr(to: number) {
  dprCap = to;
  try { localStorage.setItem('hive-dpr', String(to)); } catch { /* (a private window: for this visit only) */ }
  resize();
  sayDpr();
}
window.addEventListener('keydown', (e) => {
  if (e.key !== '=' || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
  setDpr(DPRS[(DPRS.indexOf(dprCap) + 1) % DPRS.length]);
});
{
  // the wheel, left of the notes' button; its panel drops under it
  const wheel = document.createElement('button');
  wheel.type = 'button';
  wheel.className = 'gear';
  wheel.title = 'Settings';
  wheel.setAttribute('aria-expanded', 'false');
  wheel.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const panel = document.createElement('div');
  panel.className = 'settings';
  panel.hidden = true;
  panel.innerHTML = `<span>Resolution</span><div class="pick">${DPRS.map((d) => `<button type="button" data-dpr="${d}">${d}x</button>`).join('')}</div>`;
  sayDpr = () => panel.querySelectorAll<HTMLButtonElement>('[data-dpr]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.dpr) === dprCap)));
  sayDpr();
  const open = (on: boolean) => ((panel.hidden = !on), wheel.setAttribute('aria-expanded', String(on)), wheel.classList.toggle('on', on));
  wheel.onclick = () => open(panel.hidden);
  panel.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('[data-dpr]');
    if (b) setDpr(Number(b.dataset.dpr));
  };
  // (a press anywhere else closes it)
  window.addEventListener('pointerdown', (e) => !panel.hidden && !panel.contains(e.target as Node) && !wheel.contains(e.target as Node) && open(false));
  document.body.append(wheel, panel);
}
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; // the canvas is half the window beside a reference
  if (!w || !h) return; // a window not shown yet has no size, and a camera with no aspect is lost for good
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap));
  renderer.setSize(w, h, false);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  post?.resize(size.x, size.y);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/** the hive's readout: how many bees, and frames a second over the last second */
let frames = 0, since = 0;
function cost(t: number) {
  // a hair in the shells is never finer than a few pixels, however far the crowd is
  // (from the camera to the bees nearest it, on the ball's face: not to the middle of the ball, 14 cm further, or the
  // coat of a bee close up was cut for a crowd far away: dots a bee's width, flat on it like scales)
  const near = Math.max(camera.position.distanceTo(controls.target) - hive!.radius, 0.5);
  const px = canvas.height / (2 * near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  shellU.uCell.value = Math.max(0.011, LOD.shell.cell / px);
  spread.value = FLUFF * THREE.MathUtils.clamp(0.016 * px, 1.5, 5);
  // Shells further apart than a few pixels are not fur but balloons round the body. So the coat is as long as its
  // shells can cover at the spacing the one bee uses (LOD.shell.step pixels), for the bees near the camera (about
  // one and a half times as large as the middle of the picture): short close up, up to its full length far off.
  shellU.uLong.value = THREE.MathUtils.clamp((HIVE_SHELLS * LOD.shell.step * 0.8) / (px * 1.5), 0.05, HAIR.length); // (half the spacing the one bee has, never under 0.03 cm: shorter than that and the coat is under a pixel from the usual distance)
  frames++;
  if (t - since < 1000) return;
  const [low, tiny, speck, hair] = hive!.counts;
  drawn.text = `${Math.round(px)} px/cm · ${hive!.count} bees${hive!.away() ? ` (${hive!.away()} away)` : ''}${hive!.layers > 1 ? ' on two balls' : ' on a ball'} · ${hair} hair, ${low} low, ${tiny} tiny, ${speck} speck · ${Math.round((frames * 1000) / (t - since))} fps`;
  frames = 0;
  since = t;
}

// ?fps: a meter in the corner, frames a second and the slowest frame of the last half second; under it what a
// frame's script took (much less than the frame: the chip is what is slow), the buffer drawn, its pixel ratio, lite or
// full, and the chip by name where the browser tells it (a phone's reading says what to cut)
let meter: HTMLElement | undefined, meterFrames = 0, meterSince = 0, meterWorst = 0, meterJs = 0, jsFrom = 0;
let meterChip = '';
if (query.has('fps') || query.has('gpu')) {
  meter = document.createElement('div');
  meter.className = 'fps';
  document.body.append(meter);
}
function fpsMeter(t: number, ms: number) {
  meterFrames++;
  meterWorst = Math.max(meterWorst, ms);
  if (t - meterSince < 500) return;
  const chip = Object.entries(gpuMs).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ');
  if (!meterChip) {
    const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
    meterChip = String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER)).replace(/^ANGLE \(|\)$/g, '').slice(0, 48);
  }
  const fps = Math.round((meterFrames * 1000) / (t - meterSince)), size = renderer.getDrawingBufferSize(new THREE.Vector2());
  meter!.textContent = `${fps} fps · worst ${Math.round(meterWorst)} ms · js ${(meterJs / meterFrames).toFixed(1)} ms${chip ? ` · gpu ms: ${chip}` : ''}\n`
    + `${size.x}×${size.y} @${renderer.getPixelRatio()} · ${LITE ? 'lite' : 'full'} · ${hive?.count ?? 0} bees · ${meterChip}`;
  meterFrames = 0;
  meterWorst = 0;
  meterJs = 0;
  meterSince = t;
}

let last = performance.now(), liteDt = 0;
/** the notes, their button (top right, by the sound's), i, and the pointer over the picture for the one it is on */
function startNotes(h: Hive) {
  notes = makeLabels(h, !query.has('black') && !query.has('dark'), notesOn);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'notes';
  button.title = 'Field notes on or off (i)';
  button.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><path d="M10.5 12h3M12 10.5v3"/></svg>';
  const say = () => (button.classList.toggle('off', !notesOn), button.setAttribute('aria-pressed', String(notesOn)));
  const flip = () => ((notesOn = !notesOn), say());
  say();
  button.onclick = flip;
  document.body.append(button);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyI' && !(e.target instanceof HTMLInputElement) && !e.metaKey && !e.ctrlKey) flip();
  });
  canvas.addEventListener('pointermove', (e) => notes!.hover(e.pointerType === 'mouse' && !e.buttons ? e.clientX : null, e.clientY));
  canvas.addEventListener('pointerleave', () => notes!.hover(null));
}
function frame(t: number) {
  if (meter) fpsMeter(t, t - last), (jsFrom = performance.now());
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  const fielding = !!field?.on.value;
  if (fielding) (sceneT += paused ? 0 : dt), lighting(dt), paper.value.copy(FIELD_SKY), renderer.setClearColor(paper.value), buzz?.update(0, lightOn.value, paused); // (the hive held, its hum far off; the paper the sky)
  else if (hive) {
    // what each bee wears is by where the camera is, which has moved even if they have not
    hive.view.camera = camera;
    hive.view.thin = LITE;
    // (what a 2x screen shows: the levels do not change with the pixel ratio the hive is drawn at; lite, a phone, by
    // the pixels it is drawn in: a 3x phone drawn at 1x gave 650 bees the finer body where 106 had it)
    hive.view.height = LITE ? renderer.domElement.height : canvas.clientHeight * Math.min(window.devicePixelRatio, 2);
    hive.view.quality = 4; // (the crowd's bodies and coats are by size alone: at 2 the bees near the camera lost their fur. The quality is for the heroes)
    hive.view.force = held;
    // who is a hero is settled before the crowd is filled: a bee let go after it was filled would be in neither for a frame
    if (heroTick++ % 6 === 0) chooseHeroes();
    snapTick();
    if (paused) hive.refresh();
    else if (LITE) {
      // (lite: the bees moved thirty times a second, not sixty; a phone's script is what is slow)
      liteDt += dt * slowNow;
      sceneT += dt * slowNow;
      if (liteDt >= 1 / 40) hive.step(liteDt), (liteDt = 0);
    } else hive.step(dt * slowNow), (sceneT += dt * slowNow); // (slowed, or held, in the dance's bullet time)
    lighting(dt);
    buzz?.update(THREE.MathUtils.clamp(1 - (camera.position.distanceTo(controls.target) / hive.radius - 1.06) / 1.4, 0, 1), lightOn.value, paused);
    placeHeroes(dt);
  }
  else if (parts.length) step(paused ? 0 : dt); // held still, a slider still moves its target
  // the ball turns, not the camera (at 1, six degrees a second, as OrbitControls' turntable was)
  if (hive && !fielding && !paused && TURN !== 0) hive.group.rotation.y += THREE.MathUtils.degToRad(6) * TURN * dt * slowNow * ballTurn;
  slowNow += (choreSlow - slowNow) * (1 - Math.exp(-dt * 10)); // (into and out of it in a tenth of a second or so)
  if (notes) {
    notes.enabled = notesOn && !demo && !fielding;
    notes.update(dt, camera, riding ? rider : -1, t / 1000);
  }
  if (fielding) {
    fieldFocus = field!.fly(camera, dt, paused);
    flowerTime.value = sceneT;
    draw();
    if (meter) meterJs += performance.now() - jsFrom;
    return requestAnimationFrame(frame);
  }
  choreograph();
  if (hive) controls.minDistance = Math.max(hive.radius + 0.9, Math.min(nearest, camera.position.distanceTo(controls.target))); // (in no further, never pushed out)
  controls.update();
  choreLookAt();
  if (hive) cost(t);
  else detail();
  lens(dt);
  if (hive) {
    // the camera in the hive's frame (the meadow's too: it is in it as it is): the plants lean out of its way, the
    // floaters shrink from it; and the wind and the floaters on the hive's clock (slowed, held, with the bees)
    hiveCam.copy(camera.position).applyMatrix4(hiveInv.copy(hive.group.matrixWorld).invert());
    flowerCam.value.copy(hiveCam);
    flowerTime.value = sceneT;
    if (floaters?.group.visible) floaters.update(sceneT, hiveCam);
  }
  anatomy();
  refZoom();
  scaleFollows();
  draw();
  tally();
  if (meter) meterJs += performance.now() - jsFrom;
  requestAnimationFrame(frame);
}

// The camera's dance, to the beat (?bpm, 120). A step is a bar, four beats (?step=), a round four steps, on one bee on the ground;
// the next round goes over to a bee near it. Its first two steps are a place each round the bee (above it, in front of its face, at its side, behind
// it; nearer or further), reached quick (a third of a step). Its last two are one of:
//   shots  two more places
//   scan   on, steadily, low over the ball, looking a little ahead (the next round on the bee under the camera)
//   orbit  round the bee, low, a third of a turn
//   push   down onto it from high above, in close
//   pull   up and away from it until the whole ball is seen
//   chase  close behind a bee in the air as it flies
//   crane  from low at its side up over it
//   bullet time: the bees all but still (and, now and then, quite still), the camera half way round the bee, low
//   globe  out and round the whole ball, a third of a turn, the bees slowed
// By the sound's clock once it plays, so it is on the beat heard; before, by the page's. A hand on the scene (a drag, a
// wheel) takes over, and it starts again after a while left alone. ?still for none.
const CHORE = !!crowd && !query.has('still');
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'KeyB', 'KeyA'];
let konami = 0;
window.addEventListener('keydown', (e) => {
  if (!crowd || demo) return;
  konami = e.code === KONAMI[konami] ? konami + 1 : e.code === KONAMI[0] ? 1 : 0;
  if (konami < KONAMI.length) return;
  // the demo: the song from the top (a key is a touch: it may make sound), the dance keeping time with it
  demo = true;
  choreLeft = 0;
  if (hive) hive.view.forage = null; // (the dance: the bees on their rounds, no meadow)
  if (meadow) meadow.group.visible = false;
  document.body.append(fade);
  if (buzz) (buzz.muted = false), buzz.song(), buzz.start(), saySound();
});
const AT = Number(query.get('at')) || 0; // (?at=N: without the music, start N beats into the song: to look at a part of it)
const GLIDE = Number(query.get('glide')) || 1; // (how much of a step the camera takes to get to its next place)
const STEP = Number(query.get('step')) || 4; // beats to a step of the dance (a bar: half as many moves as at two)
/** the places round a bee: from where (0 above, 1 in front, 2 its left, 3 behind, 4 its right) and how near (a size) */
const SHOTS = [
  { view: 0, size: 4 }, { view: 1, size: 6 }, { view: 2, size: 5 }, { view: 0, size: 10 },
  { view: 3, size: 6 }, { view: 4, size: 5 }, { view: 1, size: 10 }, { view: 0, size: 2.5 },
];
const MOVES = ['shots', 'scan', 'orbit', 'push', 'pull', 'chase', 'crane', 'orbit', 'push', 'shots', 'bullet', 'bullet', 'globe', 'globe'] as const;
let choreSlow = 1, slowNow = 1; // (how fast the hive's time runs: the dance slows it, for bullet time)
const hash = (n: number, k: number) => (((Math.sin(n * k + 4.1) * 43758.5453) % 1) + 1) % 1;
// The dance begins with a long close up (the first 80 beats of the song): the one bee, circling just above its shoulders.
const shotOf = (beat: number) => SHOTS[Math.floor(hash(beat, 12.9898) * SHOTS.length)];
const moveOf = (round: number) => MOVES[Math.floor(hash(round, 39.346) * MOVES.length)];
let choreLeft = 0;
// (a drag, not a click, takes the camera)
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons && Math.hypot(e.clientX - clickFrom.x, e.clientY - clickFrom.y) > 6) choreLeft = performance.now() + 8000;
});
canvas.addEventListener('wheel', () => (choreLeft = performance.now() + 8000), { passive: true });
let choreHeard = false, ended = false;
let choreFirst: number | undefined; // (the round the dance began on: the intro counts from it)
let choreRound = -1, choreBee = -1, choreBeat = -1, choreOn = false, choreMoving = false, choreUnder = false, choreFlyer = -1;
let choreFocus: number | undefined; // (cm: where the lens is sharp: on the bee)
// what the last frame drew, for whatever takes the camera next to ease out of: whether the dance had it (else the
// hand), and its focus then
let choreHad = false, choreHadFocus: number | undefined;
/** the camera as the last frame drew it: where it is, where it looked (the dance's look, else the hand's target), the
 * picture's up (the camera's own: its up is put back to the world's after each look) and the focus */
function catchCamera(out: { pos: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3; focus: number }) {
  out.pos.copy(camera.position);
  out.look.copy(choreHad ? choreLook : controls.target);
  out.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  out.focus = choreHad ? (choreHadFocus ?? camera.position.distanceTo(out.look)) : hiveFocus();
}
const choreFrom = new THREE.Vector3(), choreLookFrom = new THREE.Vector3(), choreLook = new THREE.Vector3();
const choreDir = new THREE.Vector3(), choreAt = new THREE.Vector3(), choreTo = new THREE.Vector3(), choreToLook = new THREE.Vector3(), choreWay = new THREE.Vector3();
const moveFrom = new THREE.Vector3(), moveAxis = new THREE.Vector3(), flyerWas = new THREE.Vector3(), flyerWay = new THREE.Vector3(0, 0, 1);
const smooth = (t: number) => t * t * (3 - 2 * t);
const choreHead = new THREE.Vector3(0, 0, 1), shake = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0), choreUp = new THREE.Vector3(0, 1, 0), choreUpFrom = new THREE.Vector3(0, 1, 0);
function choreograph() {
  choreHad = choreOn;
  choreHadFocus = choreFocus;
  choreOn = false;
  choreFocus = undefined;
  choreSlow = 1;
  if (hive) (hive.view.hideAir = false), (hive.view.letter = null);
  if (openOn && hive && !paused && !demo) {
    if (performance.now() < choreLeft) endOpening(false); // (a hand on it: the opening is over)
    else return opening();
  }
  if (riding && rideUntil >= 0 && performance.now() / 1000 > rideUntil) {
    // (the tap's while is up: let go, the drift eases out from there)
    riding = false;
    rider = -1;
    rideUntil = -1;
    idleOn = false;
    idleHandoff = true;
  }
  if (riding && hive && !paused && !demo) return ride();
  if (!CHORE || !hive || paused || performance.now() < choreLeft) return (idleOn = false), (scanFrom = -1), undefined;
  if (!demo) return scanning ? closeScan() : drift();
  const bpm = Number(query.get('bpm') ?? 120) || 120;
  // (a step of the dance is a bar, four beats: ?step=2 for twice as many moves)
  const heard = buzz?.beats();
  if (buzz?.songOn && buzz.started && !buzz.muted && heard === undefined) return; // (the song is coming: the dance waits for its first beat)
  if ((heard !== undefined) !== choreHeard) (choreHeard = heard !== undefined), (choreFirst = undefined); // (the song began: the dance starts over with it)
  const beats = (heard ?? ((performance.now() / 1000) * (bpm / 60) + AT) % 360) / STEP;
  const beat = Math.floor(beats), round = Math.floor(beat / 4);
  const song = beats * STEP;
  choreFirst ??= round;
  const intro = song < 64;
  if (scripted(song)) return; // (the parts of the script built so far)
  // Calm, with bursts: mostly the camera takes a new place every other step, slowly, all the way there; now and then (a
  // round in five, after the close up and not while the letters are made) a burst, a new place on every beat, quick.
  const lettering0 = song >= 280 && song < 340;
  const burst = !intro && !lettering0 && hash(round, 3.31) < 0.2;
  const key = burst ? Math.floor(song) : Math.floor(beat / 2) * 2; // (the unit the camera's places change at: a beat, or two steps)
  const into = burst ? song - key : (beats - key) / 2, glide = burst ? 0.35 : GLIDE;
  hive.view.hideAir = intro; // (the long close up begins with the ground alone: no bees in the air until it is over)
  // The song, in beats (360 of them, three minutes): the close up (to 80), chaos that turns out to have an order in it (the
  // bees in the air come into a kaleidoscope from 80 to 160, those on the ground from 120 to 200), the kaleidoscope
  // (a new motif every 32 beats), CODEVEMBER 2026 a letter at a time in the air (280 to 340), and the end.
  hive.view.order = THREE.MathUtils.clamp((song - 80) / 80, 0, 1) ** 2;
  hive.view.groundOrder = THREE.MathUtils.clamp((song - 120) / 80, 0, 1) ** 2;
  hive.view.motif = Math.floor(Math.max(0, song - 200) / 32);
  const letterAt = Math.floor((song - 280) / 4), lettering = letterAt >= 0 && letterAt < WORDS.length;
  if (lettering) placeLetter(WORDS[letterAt]);
  if (song >= 360 && buzz?.beats() !== undefined && !ended) {
    ended = true;
    pause(true); // (the song is over: the hive holds still)
  }
  // no cuts: from one place to the next the camera moves, all the step long, easing in and out (?glide=0.35 for snaps)
  const k = Math.min(1, into / glide);
  let ease = smooth(k);
  const R = hive.radius;
  // a new round: over to a bee near the one it was on (the first time, one on the side it sees; after a scan, a chase or
  // a pull, the one most under the camera); it stays put while the camera is on it
  if (round !== choreRound || choreBee < 0 || !onGround(choreBee)) {
    choreRound = round;
    if (intro && choreBee >= 0 && onGround(choreBee)) {} // (the intro: the same bee)
    else choreBee = choreUnder ? pickBee(true) : choreBee >= 0 && onGround(choreBee) ? pickNear(choreBee) : pickBee();
    choreUnder = false;
    hive.hold(choreBee);
  }
  const move = moveOf(round), moving = !intro && !burst && move !== 'shots' && beat - round * 4 >= 2;
  const t = (beats - (round * 4 + 2)) / 2; // (0 to 1 through a move)
  // where the camera was, and what it looked at, as the beat began: it goes from there to this beat's place
  if (key !== choreBeat) {
    choreBeat = key;
    choreFrom.copy(camera.position);
    choreLookFrom.copy(choreLook);
    choreUpFrom.copy(choreUp);
  }
  if (moving && !choreMoving) {
    // as a move begins: what it needs to know of where it starts
    moveFrom.copy(camera.position).normalize();
    moveAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).cross(moveFrom).normalize();
    if (move === 'chase') choreFlyer = pickFlyer();
    if (move === 'scan' || move === 'chase' || move === 'pull') choreUnder = true;
  }
  choreMoving = moving;
  let bee = choreBee >= 0;
  if (bee) {
    hive.where(choreBee, choreAt).applyMatrix4(hive.group.matrixWorld);
    choreWay.copy(hive.info(choreBee).f).transformDirection(hive.group.matrixWorld); // (its heading, in the world)
    choreHead.copy(choreWay);
  }
  const up = choreDir.copy(choreAt).normalize();
  if (lettering) {
    // wide, square on to the ball, the letters between
    choreTo.copy(camera.position).normalize().multiplyScalar(home * 1.05);
    choreToLook.set(0, 0, 0);
    choreFocus = home * 1.05 - R * 1.75;
    bee = false;
  } else if (intro && bee) {
    // The long close up it begins with: round and round the bee, just above its shoulders, a turn every eight steps,
    // looking down at its back and head. Steady: after the first step it is not re-aimed on each beat, it is on its way.
    const a = (beats - choreFirst * 4) * ((Math.PI * 2) / 8), d = 1.7, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, 1.1);
    if (beat > choreFirst * 4) ease = 1;
  } else if (moving && move === 'scan') {
    const SCAN = 9, HIGH = 3; // (cm along the ball, cm over it)
    choreTo.copy(moveFrom).applyAxisAngle(moveAxis, (t * SCAN) / R).multiplyScalar(R + HIGH);
    choreToLook.copy(moveFrom).applyAxisAngle(moveAxis, (t * SCAN + 2.5) / R).multiplyScalar(R);
    bee = false;
  } else if (moving && move === 'chase' && choreFlyer >= 0) {
    hive.where(choreFlyer, choreToLook).applyMatrix4(hive.group.matrixWorld);
    if (choreToLook.distanceToSquared(flyerWas) > 1e-6) flyerWay.subVectors(choreToLook, flyerWas).normalize();
    flyerWas.copy(choreToLook);
    choreTo.copy(choreToLook).addScaledVector(flyerWay, -3.5).addScaledVector(moveFrom.copy(choreToLook).normalize(), 1.2);
    choreFocus = choreTo.distanceTo(choreToLook);
    bee = false;
  } else if (bee && moving && move === 'orbit') {
    // round it a third of a turn, low (from in front, round by its left)
    const a = t * 2.1, d = 3.2, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, d * 0.35);
  } else if (bee && moving && move === 'push') {
    choreTo.copy(up).multiplyScalar(R + 12 + (1.6 - 12) * smooth(t)); // (from 12 cm over it to just over it)
  } else if (bee && moving && move === 'pull') {
    choreTo.copy(up).multiplyScalar(R + 1.8 + (home - R - 1.8) * t * t); // (up and away, faster as it goes)
  } else if (moving && move === 'globe') {
    // out to where the whole ball is seen, and round it a third of a turn about an axis across the picture, slowed
    choreSlow = 0.25;
    const out = home * 0.9;
    choreTo.copy(moveFrom).applyAxisAngle(moveAxis, smooth(t) * 2.1).multiplyScalar(out);
    choreToLook.set(0, 0, 0);
    choreFocus = out - (R + 0.8);
    choreUnder = true;
    bee = false;
  } else if (bee && moving && move === 'bullet') {
    // the hive held (a round in three quite still, the rest at a twentieth), the camera half way round the bee, low, as
    // in the films
    choreSlow = hash(round, 7.31) < 0.33 ? 0 : 0.05;
    const a = -Math.PI / 2 + smooth(t) * Math.PI, d = 2.8, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, d * 0.25);
  } else if (bee && moving && move === 'crane') {
    // from low at its side, up and over it
    const a = smooth(t) * 1.45, d = 3, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(left, Math.cos(a) * d).addScaledVector(up, 0.3 + Math.sin(a) * d);
  } else if (bee) {
    const shot = shotOf(key), d = Math.max(1.5, (home - R) / shot.size);
    if (shot.view === 0) choreTo.copy(up).multiplyScalar(R + d);
    else {
      if (shot.view === 2 || shot.view === 4) choreWay.crossVectors(up, choreWay).normalize(); // (its left)
      if (shot.view === 3 || shot.view === 4) choreWay.negate(); // (behind it, its right)
      choreTo.copy(choreAt).addScaledVector(choreWay, d * 0.95).addScaledVector(up, d * 0.35);
    }
  } else {
    choreTo.copy(camera.position).normalize().multiplyScalar(home);
    choreToLook.set(0, 0, 0);
  }
  if (bee) {
    choreToLook.copy(choreAt);
    if (intro) choreToLook.addScaledVector(up, 0.3); // (its shoulders)
    choreFocus = choreTo.distanceTo(choreToLook);
  } else if (move === 'scan' && moving) choreFocus = choreTo.distanceTo(choreToLook);
  camera.position.lerpVectors(choreFrom, choreTo, ease);
  choreLook.lerpVectors(choreLookFrom, choreToLook, ease);
  // the picture's up: on a bee, the ball's up where it is (the ground level in the picture, wherever on the ball it is)
  // (looking straight down on it, the ball's up is the way the camera looks: then its heading is up, the bee pointing up the picture)
  const looking = choreAt.copy(choreToLook).sub(choreTo).normalize();
  const pictureUp = bee ? (Math.abs(looking.dot(up)) > 0.9 ? choreHead : up) : WORLD_UP;
  choreUp.lerpVectors(choreUpFrom, pictureUp, ease).normalize();
  if (choreUp.lengthSq() < 0.5) choreUp.copy(pictureUp);
  // close on a bee, the camera is held in a hand: a little shake, more the nearer (none from five centimetres out)
  const near = bee && choreFocus !== undefined ? THREE.MathUtils.clamp((5 - choreFocus) / 3.5, 0, 1) : 0;
  if (near > 0) {
    const tt = performance.now() / 1000, amp = 0.035 * near;
    shake.set(Math.sin(tt * 7.3) + 0.5 * Math.sin(tt * 13.1 + 1), Math.sin(tt * 6.1 + 2) + 0.5 * Math.sin(tt * 11.7), Math.sin(tt * 8.9 + 4) + 0.5 * Math.sin(tt * 15.3 + 3));
    camera.position.addScaledVector(shake, amp);
    choreLook.addScaledVector(shake.set(Math.sin(tt * 5.3 + 1), Math.sin(tt * 4.7 + 3), Math.sin(tt * 6.7)), amp * 0.6);
  }
  choreOn = true;
}
/** after the controls: the camera looks where the dance has it look (the bee) */
// ---- without the demo: a slow drift ------------------------------------------------------------------------------------
// The camera over the ball, looking straight down at its middle, turning slowly about its own axis; it glides (by the
// ball's polar coordinates, a great circle) to another place on the ball, and another, as far out as scale 0.72: the
// ball, the bees in the air and the meadow round them in the picture. (The page opens closer: see the opening, after
// which it eases out into this.) ?out=N starts a bee's length over the backs and rises out there in N s (the clip). A
// hand on it takes over; let go, it eases back into the drift from where it was left.
const DRIFT = { scale: 0.72, from: 2.2, out: Number(query.get('out')) || 0, glide: 12, roll: 0.05 }; // (how far out, as a scale; with ?out=, cm over the backs at first and s to get out; s a glide; radians a second)
/** how far over the bees' backs the drift has the camera now, cm */
const driftHeight = () => {
  const far = home / DRIFT.scale - hive!.radius;
  return DRIFT.out ? THREE.MathUtils.lerp(DRIFT.from, far, smooth(Math.min(1, idleT / DRIFT.out))) : far;
};
let idleHandoff = false, idleBlendFor = 2; // (the opening hands the camera over: eased out to the drift, slowly)
let idleOn = false, idleT = 0, idleLast = 0, idleGlide = 0, idleBlend = 1, idleBias = 0; // (idleBias: cm nearer or further than the drift, where a hand left it)
const idleA = new THREE.Vector3(), idleB = new THREE.Vector3(0, 0, 1), idleDir = new THREE.Vector3(), idleUp = new THREE.Vector3(0, 1, 0);
const idleCaught = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(), focus: 0 };
function drift() {
  const R = hive!.radius, now = performance.now() / 1000;
  if (!idleOn) {
    // (re)starting: from where the camera is; the first time at once, after a hand on it over two seconds
    idleOn = true;
    idleBlend = idleLast || idleHandoff ? 0 : 1;
    idleBlendFor = idleHandoff ? 6 : 2;
    idleA.copy(camera.position).normalize();
    idleB.copy(idleA);
    idleGlide = 0;
    if (!idleLast) idleUp.copy(camera.up); // (after a hand on it, the roll it had)
    // (and as far out as the hand left it: the drift never pulls it in or out to where the rise had got to)
    else idleBias = idleHandoff ? 0 : camera.position.length() - hive!.radius - driftHeight();
    idleHandoff = false;
    catchCamera(idleCaught); // (where it was looking, its up, its focus: eased out of, no cut)
    idleLast = now;
  }
  const dt = Math.min(0.1, now - idleLast);
  idleLast = now;
  idleT += dt;
  idleBlend = Math.min(1, idleBlend + dt / idleBlendFor);
  // the glide: from one place to the next, easing in and out, then on to another, 35 to 70 degrees off
  idleGlide += dt / DRIFT.glide;
  if (idleGlide >= 1) {
    idleGlide = 0;
    idleA.copy(idleB);
    const ang = THREE.MathUtils.degToRad(35 + 35 * Math.random()), turn = Math.random() * Math.PI * 2;
    idleDir.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).cross(idleA).normalize(); // (any way across)
    idleB.copy(idleA).applyAxisAngle(idleDir.applyAxisAngle(idleA, turn).normalize(), ang);
    if (Math.abs(idleB.y) > 0.85) idleB.y *= 0.85 / Math.abs(idleB.y), idleB.normalize(); // (not over the poles: the holes are there)
  }
  const k = smooth(idleGlide), cosA = THREE.MathUtils.clamp(idleA.dot(idleB), -1, 1), arc = Math.acos(cosA);
  if (arc < 1e-4) idleDir.copy(idleA);
  else idleDir.copy(idleA).multiplyScalar(Math.sin((1 - k) * arc) / Math.sin(arc)).addScaledVector(idleB, Math.sin(k * arc) / Math.sin(arc));
  idleDir.normalize();
  // the rise, and the roll (up carried along with the camera, and turned about its view)
  const h = Math.max(0.9, driftHeight() + idleBias);
  idleUp.addScaledVector(idleDir, -idleUp.dot(idleDir));
  if (idleUp.lengthSq() < 1e-6) idleUp.set(1, 0, 0).addScaledVector(idleDir, -idleDir.x);
  idleUp.normalize().applyAxisAngle(idleDir, DRIFT.roll * dt);
  // a hand holding it: a little shake, and the distance breathing in and out a tiny bit, never twice the same
  // (sums of sines at frequencies that do not meet), each by how far out it is
  const n = (f: number, k: number) => wobble(idleT, f, k);
  const zoom = 1 + 0.05 * n(0.21, 1.3);
  sB.crossVectors(idleDir, idleUp); // (its right)
  sPos.copy(idleDir).multiplyScalar(R + h * zoom).addScaledVector(sB, h * 0.012 * n(1.1, 4.2)).addScaledVector(idleUp, h * 0.012 * n(0.93, 7.7));
  sLook.set(0, 0, 0).addScaledVector(sB, h * 0.015 * n(1.37, 2.9)).addScaledVector(idleUp, h * 0.015 * n(1.21, 5.6));
  const w = smooth(idleBlend);
  camera.position.lerpVectors(idleCaught.pos, sPos, w);
  choreLook.lerpVectors(idleCaught.look, sLook, w);
  choreUp.lerpVectors(idleCaught.up, idleUp, w).normalize();
  choreHead.copy(idleUp);
  choreFocus = THREE.MathUtils.lerp(idleCaught.focus, camera.position.length() - R - 0.5, w); // (sharp on the backs of the bees under it)
  choreOn = true;
}

// ---- riding a bee: f, or ?ride (=N: cm behind it) ---------------------------------------------------------------------
// The camera a little way off one bee in the air and always over it (over as the ball has it: out from the ball), going
// where it goes: out to a flower, back to the comb, round again, and as it lands its back is what is seen. Its way is
// where it has been moving (its heading when it hovers or walks), eased; where the camera is about it, every few
// seconds a new place at random (straight behind, off to a side, higher, lower, nearer, further, but over it), eased
// into over a few seconds; it hangs after that on a loose spring (it falls behind when the bee speeds off, swings past a
// little when it stops), banks a little into a turn, and sways a touch, as a hand holding it would. Its up is the way
// out of the ball, so it is never upside down. A bee that goes into a hole, or under the outer ball, is left for another
// in the air. f again lets go: the drift takes it.
let riding = query.has('ride'), rider = -1, rideLast = 0, rideT = 0, rideRoll = 0, rideNext = 0;
// (cm off it; looked ahead of it; how fast its way eases, a second; the spring: how stiff, how damped (under 2·stiff it
// swings past); the look's ease; radians of bank to a radian a second of turn, and at most; cm of sway. Where it is
// about it: radians round from straight behind, at most either way; radians over the level, least and most; times
// the distance, least and most; seconds to the next place, least and most; how fast it eases there, a second. Handed
// a bee from where the camera is: s it takes to get onto it, the spring at first, and the look's ease; cm a second the
// camera goes at most, ever, and at first)
const RIDE = { back: Number(query.get('ride')) || 6, ahead: 1.2, way: 1.6, stiff: 6.5, damp: 9, look: 6, bank: 0.5, most: 0.3, sway: 0.25,
  round: 0.95, over: [0.45, 1.1], far: [0.8, 1.35], every: [3.5, 7.5], ease: 0.7, into: 2.5, gentle: 1.5, lookInto: 1, fastest: 12, fastInto: 3 };
let rideInto = -1, rideFocus = 0; // (when it was handed the bee, rideT; -1 straight onto it; the focus it had then)
const rideAim = { round: 0, over: 0.6, far: 1 }, rideNow = { round: 0, over: 0.6, far: 1 };
const rideFlat = new THREE.Vector3(0, 0, 1), rideRight = new THREE.Vector3();
const rideAt = new THREE.Vector3(), rideWas = new THREE.Vector3(), rideWay = new THREE.Vector3(0, 0, 1), rideGo = new THREE.Vector3(), rideM = new THREE.Matrix4();
const rideCam = new THREE.Vector3(), rideVel = new THREE.Vector3(), rideLook = new THREE.Vector3(), rideUp = new THREE.Vector3(0, 1, 0), rideTurn = new THREE.Vector3();
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyF' || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || !crowd || demo) return;
  riding = !riding;
  rider = -1;
  rideUntil = -1;
  scanning = false;
  if (openOn) endOpening(false);
});
const nearLocal = new THREE.Vector3(), nearAt = new THREE.Vector3();
/** the bee nearest `to` (in the world) of those `ok` says, or -1 (compared in the hive's frame: one matrix, not one a bee) */
function nearestBee(to: THREE.Vector3, ok: (i: number) => boolean) {
  nearLocal.copy(to).applyMatrix4(hiveInv.copy(hive!.group.matrixWorld).invert());
  let best = -1, near = Infinity;
  for (let i = 0; i < hive!.count; i++) {
    if (!ok(i)) continue;
    const d = hive!.where(i, nearAt).distanceToSquared(nearLocal);
    if (d < near) (near = d), (best = i);
  }
  return best;
}
/** in the air, on its way somewhere (not one lifted for a figure) */
const inFlight = (i: number) => hive!.info(i).air === 1 && !hive!.lofi(i);
/** onto bee i: from behind its heading, straight away; or (`fromCamera`, handed a bee) from where the camera is, sprung to it */
function startRide(i: number, fromCamera: boolean) {
  rider = i;
  toWorld(hive!.where(rider, rideAt));
  hive!.matrix(rider, rideM);
  rideWay.setFromMatrixColumn(rideM, 2).normalize();
  rideUp.copy(rideAt).normalize();
  rideFlat.copy(rideWay).addScaledVector(rideUp, -rideWay.dot(rideUp));
  if (rideFlat.lengthSq() < 1e-4) rideFlat.set(1, 0, 0).addScaledVector(rideUp, -rideUp.x); // (flying straight out: any way)
  rideFlat.normalize();
  rideWas.copy(rideAt);
  Object.assign(rideAim, { round: 0, over: 0.6, far: 1 });
  Object.assign(rideNow, rideAim);
  rideNext = rideT + RIDE.every[0];
  rideCam.copy(rideAt).add(ridePlace(sPos));
  rideVel.set(0, 0, 0);
  rideLook.copy(rideAt);
  rideRoll = 0;
  rideInto = -1;
  if (fromCamera) rideCam.copy(camera.position), rideLook.copy(choreLook), (rideInto = rideT), (rideFocus = choreFocus ?? camera.position.distanceTo(rideAt));
}
function ride() {
  const now = performance.now() / 1000, dt = Math.min(0.1, now - rideLast || 0);
  rideLast = now;
  idleOn = false; // (let go, the drift eases out of wherever this left it)
  if (rider < 0 || hive!.lofi(rider)) {
    const i = nearestBee(camera.position, inFlight);
    if (i < 0) return drift();
    startRide(i, false);
  }
  toWorld(hive!.where(rider, rideAt));
  rideT += dt;
  // its way: where it moved, if it moved (a bee's length a second or more), else where it faces
  const speed = dt > 0 ? rideGo.subVectors(rideAt, rideWas).length() / dt : 0;
  rideWas.copy(rideAt);
  if (speed > 1.5) rideGo.normalize();
  else hive!.matrix(rider, rideM), rideGo.setFromMatrixColumn(rideM, 2).normalize();
  rideTurn.copy(rideWay);
  rideWay.lerp(rideGo, 1 - Math.exp(-dt * RIDE.way)).normalize();
  // the bank: by how fast its way turns, and which way about its up (into the turn)
  const turn = dt > 0 ? rideTurn.cross(rideWay).dot(rideUp) / dt : 0;
  rideRoll += (THREE.MathUtils.clamp(-turn * RIDE.bank, -RIDE.most, RIDE.most) - rideRoll) * (1 - Math.exp(-dt * 2));
  // up: out of the ball, where it is; its way along the ball (flying straight in or out it keeps the last)
  rideUp.copy(rideAt).normalize();
  sN.copy(rideWay).addScaledVector(rideUp, -rideWay.dot(rideUp));
  if (sN.lengthSq() > 0.09) rideFlat.lerp(sN.normalize(), 1 - Math.exp(-dt * 3));
  rideFlat.addScaledVector(rideUp, -rideFlat.dot(rideUp)).normalize();
  // now and then a new place about it, eased into
  if (rideT > rideNext) {
    const r = (a: number[]) => a[0] + Math.random() * (a[1] - a[0]);
    rideAim.round = (Math.random() * 2 - 1) * RIDE.round;
    rideAim.over = r(RIDE.over);
    rideAim.far = r(RIDE.far);
    rideNext = rideT + r(RIDE.every);
  }
  const k = 1 - Math.exp(-dt * RIDE.ease);
  rideNow.round += (rideAim.round - rideNow.round) * k;
  rideNow.over += (rideAim.over - rideNow.over) * k;
  rideNow.far += (rideAim.far - rideNow.far) * k;
  // the camera on its spring to that place (stepped in halves: a long frame does not fling it); handed the bee, a soft
  // spring and a slow look at first, firming up; never faster than RIDE.fastest
  const w = rideInto < 0 ? 1 : smooth(THREE.MathUtils.clamp((rideT - rideInto) / RIDE.into, 0, 1));
  const stiff = THREE.MathUtils.lerp(RIDE.gentle, RIDE.stiff, w), damp = THREE.MathUtils.lerp(2 * RIDE.gentle, RIDE.damp, w);
  const fastest = THREE.MathUtils.lerp(RIDE.fastInto, RIDE.fastest, w);
  sPos.copy(rideAt).add(ridePlace(sF));
  for (let h = 0; h < 2; h++) {
    rideVel.addScaledVector(sN.subVectors(sPos, rideCam), stiff * stiff * dt * 0.5).multiplyScalar(Math.exp(-damp * dt * 0.5));
    if (rideVel.length() > fastest) rideVel.setLength(fastest);
    rideCam.addScaledVector(rideVel, dt * 0.5);
  }
  if (rideCam.length() < hive!.radius + 0.8) rideCam.setLength(hive!.radius + 0.8); // (never into the ball)
  rideLook.lerp(sLook.copy(rideAt).addScaledVector(rideFlat, RIDE.ahead), 1 - Math.exp(-dt * THREE.MathUtils.lerp(RIDE.lookInto, RIDE.look, w)));
  // the sway: sums of sines at frequencies that do not meet, never twice the same
  const n = (f: number, k: number) => wobble(rideT, f, k);
  sB.crossVectors(rideFlat, rideUp); // (its right)
  camera.position.copy(rideCam).addScaledVector(sB, RIDE.sway * n(0.7, 1.3)).addScaledVector(rideUp, RIDE.sway * n(0.55, 4.2));
  choreLook.copy(rideLook);
  sL.subVectors(rideLook, camera.position).normalize();
  choreUp.copy(rideUp).applyAxisAngle(sL, rideRoll + 0.03 * n(0.4, 2.7));
  choreHead.copy(choreUp);
  choreFocus = THREE.MathUtils.lerp(rideFocus, camera.position.distanceTo(rideAt), w); // (sharp on it)
  choreOn = true;
}
/** where the camera is to be from the bee, by rideNow: round from straight behind, up over the level, so far */
function ridePlace(out: THREE.Vector3) {
  rideRight.crossVectors(rideFlat, rideUp);
  const flat = Math.cos(rideNow.over), up = Math.sin(rideNow.over);
  out.copy(rideFlat).multiplyScalar(-Math.cos(rideNow.round) * flat).addScaledVector(rideRight, Math.sin(rideNow.round) * flat).addScaledVector(rideUp, up);
  return out.multiplyScalar(RIDE.back * rideNow.far);
}

// ---- the opening ----------------------------------------------------------------------------------------------------------
// The page opens close over the backs a little short of the hole at the top of the ball (the one that stays where it
// is as the ball turns), looking straight down, and scans slowly over: the hole comes up the picture and passes under
// it (OPEN.before s in), a dozen bees down it coming up one by one, each off the mouth before the next. On past it the
// scan quickens: along over the backs, from straight above a good while, its way wandering left and right and its
// height breathing, then down to a couple of cm over them, looking ahead over them; then the bee
// nearest where it looks takes off and the camera goes with it (riding it, as f does), into slow motion as it gets out
// to its round, and after a while lets it go and eases out to the drift. A hand on it, or f, ends it. ?far (or ?out=,
// ?scale=) opens out there instead.
const OPENING = !DRIFT.out && !query.has('far') && !query.has('scale') && !!crowd;
// (s till it is over the hole, and radians a second it crawls till then; s it quickens over after; s from the start
// it scans, the first of them from straight above; radians a second along the ball, at most; radians a second it
// turns, at most; radians looked ahead; cm over the backs, from above and skimming, and cm the height breathes from
// above; how slow the slow motion, for how long, s; s after it till it lets go)
const OPEN = { before: 4, crawl: 0.05, quicken: 4, scan: 20, above: 13, speed: 0.12, turn: 0.35, ahead: 0.3, high: 4.5, low: 2.1, breathe: 1, slow: 0.25, slowFor: 3.5, after: 5 };
let openOn = OPENING, openFirst = -1, openFrom = -1, openLast = 0, openBee = -1, openSlowAt = -1;
// (where over the ball it is, the way it goes, and their cross: it goes along the ball, turning about where it is)
const openDir = new THREE.Vector3(0, 1, 0), openFwd = new THREE.Vector3(0.3, 0, 1).normalize(), openSide = new THREE.Vector3();
function endOpening(handoff: boolean) {
  openOn = false;
  riding = false;
  rider = -1;
  idleOn = false;
  idleHandoff = handoff;
}
const backsPos = new THREE.Vector3(), backsLook = new THREE.Vector3(), backsUp = new THREE.Vector3();
/** the scan over the backs, a step on: openDir along the ball towards openFwd by `a` radians, openFwd turned `turn`
 * about it; the camera `h` cm over the backs, looking `ahead` radians on, the way it goes up the picture (by `k` the
 * ball's up), shaking a little as a hand holds it (by `t`): into backsPos, backsLook, backsUp */
function overBacks(a: number, turn: number, h: number, ahead: number, k: number, t: number) {
  const R = hive!.radius;
  openSide.crossVectors(openDir, openFwd).normalize();
  openDir.applyAxisAngle(openSide, a);
  openFwd.applyAxisAngle(openSide, a);
  openFwd.applyAxisAngle(openDir, turn);
  openFwd.addScaledVector(openDir.normalize(), -openFwd.dot(openDir)).normalize();
  // (a hand holding it: a little shake, never twice the same)
  const n = (f: number, q: number) => wobble(t, f, q);
  sB.crossVectors(openFwd, openDir);
  backsPos.copy(openDir).multiplyScalar(R + h).addScaledVector(sB, 0.06 * n(0.9, 1.1)).addScaledVector(openFwd, 0.06 * n(0.7, 2.3));
  backsLook.copy(openDir).multiplyScalar(Math.cos(ahead)).addScaledVector(openFwd, Math.sin(ahead)).multiplyScalar(R);
  backsUp.copy(openFwd).multiplyScalar(1 - k).addScaledVector(openDir, k).normalize(); // (the way it goes up the picture, then the ball's up)
}

// ---- a tap: on a bee, the camera rides it a while (TAP.follow s, then the drift); on the ball, it goes in close over
// the backs from where it was tapped and scans on over them as the opening does (from straight above, its way
// wandering, eased into over TAP.into s), till the ball is tapped again: then the drift eases out from there. A bee
// is hit within TAP.px css pixels of where it is drawn (or as large as it is drawn, close up), the nearest; none
// behind the ball (nor in it); from out there only one in the air (the ones on it are the ball), close in any. A drag
// is the camera's, not a tap.
const TAP = { px: 16, bee: 0.8, follow: 20, into: 3, high: 4.5 }; // (css px; cm round a bee that hit it; s riding; s into the scan; cm over the backs)
let scanning = false, scanFrom = -1, scanLast = 0, rideUntil = -1;
const scanCaught = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(), focus: 0 };
const tapRay = new THREE.Raycaster(), tapNdc = new THREE.Vector2(), tapAt = new THREE.Vector3(), tapScreen = new THREE.Vector3(), tapBall = new THREE.Sphere();
/** the bee drawn nearest the point (css px in the canvas) and close enough to it, -1 none */
function tapBee(x: number, y: number, w: number, h: number) {
  const R = hive!.radius;
  tapBall.set(tapAt.setFromMatrixPosition(hive!.group.matrixWorld), R * 0.97);
  const perCm = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))); // (css px a cm at a cm out)
  let best = -1, bestD = Infinity;
  for (let i = 0; i < hive!.count; i++) {
    if (hive!.lofi(i) || (!scanning && hive!.info(i).air !== 1)) continue; // (from out there the ones on the ball are the ball)
    toWorld(hive!.where(i, tapAt));
    const far = tapAt.distanceTo(camera.position);
    tapScreen.copy(tapAt).project(camera);
    if (tapScreen.z < -1 || tapScreen.z > 1) continue;
    const d = Math.hypot((tapScreen.x * 0.5 + 0.5) * w - x, (0.5 - tapScreen.y * 0.5) * h - y);
    if (!(d <= Math.max(TAP.px, (TAP.bee * perCm) / far)) || d >= bestD) continue; // (not a number: a bee not out, none)
    // (not behind the ball, nor in it: the ray to it meets the ball first)
    tapRay.ray.origin.copy(camera.position);
    tapRay.ray.direction.subVectors(tapAt, camera.position).normalize();
    const into = tapRay.ray.intersectSphere(tapBall, tapScreen);
    if (into && into.distanceTo(camera.position) < far) continue;
    (best = i), (bestD = d);
  }
  return best;
}
/** where the ray through the point meets the ball and the bees on it (a little out from it), or null */
function tapGlobe(x: number, y: number, w: number, h: number) {
  tapNdc.set((x / w) * 2 - 1, 1 - (y / h) * 2);
  tapRay.setFromCamera(tapNdc, camera);
  tapBall.set(tapAt.setFromMatrixPosition(hive!.group.matrixWorld), hive!.radius * 1.15);
  return tapRay.ray.intersectSphere(tapBall, tapAt);
}
function tap(e: PointerEvent) {
  if (!hive || !crowd || demo || e.button !== 0) return;
  if (Math.hypot(e.clientX - clickFrom.x, e.clientY - clickFrom.y) > 6) return; // (a drag)
  const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  const bee = tapBee(x, y, box.width, box.height);
  if (bee >= 0) {
    if (openOn) endOpening(false);
    scanning = false;
    choreLeft = 0;
    startRide(bee, true);
    riding = true;
    rideUntil = performance.now() / 1000 + TAP.follow;
    return;
  }
  const at = tapGlobe(x, y, box.width, box.height);
  if (!at) return;
  if (openOn) endOpening(false);
  choreLeft = 0;
  if (scanning || riding) {
    // out again: the drift, from here
    scanning = riding = false;
    rider = -1;
    rideUntil = -1;
    idleOn = false;
    idleHandoff = true;
    return;
  }
  // in close where it was tapped, going up the picture
  scanning = true;
  scanFrom = -1;
  openDir.copy(at).sub(tapBall.center).normalize();
  openFwd.set(0, 1, 0).applyQuaternion(camera.quaternion); // (the picture's up)
  openFwd.addScaledVector(openDir, -openFwd.dot(openDir));
  if (openFwd.lengthSq() < 1e-4) openFwd.set(1, 0, 0).addScaledVector(openDir, -openDir.x);
  openFwd.normalize();
}
canvas.addEventListener('pointerup', tap);
/** the scan the tap asked for: eased into from where the camera was, then on over the backs */
function closeScan() {
  const now = performance.now() / 1000;
  if (scanFrom < 0) {
    (scanFrom = now), (scanLast = now);
    catchCamera(scanCaught);
  }
  const dt = Math.min(0.1, now - scanLast), t = now - scanFrom;
  scanLast = now;
  idleOn = false;
  idleHandoff = true; // (after it, the drift eases out slowly from where it was)
  const go = smooth(THREE.MathUtils.clamp((t - TAP.into * 0.5) / 3, 0, 1)); // (it sets off as it gets there)
  const a = OPEN.speed * go * (1 + 0.3 * wobble(t, 0.31, 0.4)) * dt;
  overBacks(a, OPEN.turn * go * wobble(t, 0.5, 1.9) * dt, TAP.high + OPEN.breathe * wobble(t, 0.4, 0.7) * go, 0, 0, t);
  const w = smooth(THREE.MathUtils.clamp(t / TAP.into, 0, 1));
  camera.position.lerpVectors(scanCaught.pos, backsPos, w);
  choreLook.lerpVectors(scanCaught.look, backsLook, w);
  choreUp.lerpVectors(scanCaught.up, backsUp, w).normalize();
  if (choreUp.lengthSq() < 0.5) choreUp.copy(backsUp);
  choreHead.copy(openFwd);
  choreFocus = THREE.MathUtils.lerp(scanCaught.focus, backsPos.distanceTo(backsLook), w);
  choreOn = true;
}
function opening() {
  const now = performance.now() / 1000, R = hive!.radius;
  if (openFrom < 0) {
    (openFrom = now), (openLast = now);
    // (from short of the hole, back along the way it goes, as far as the crawl takes it till it is over it)
    openSide.crossVectors(openDir, openFwd).normalize();
    openDir.applyAxisAngle(openSide, -OPEN.crawl * OPEN.before);
    openFwd.applyAxisAngle(openSide, -OPEN.crawl * OPEN.before);
  }
  const dt = Math.min(0.1, now - openLast), s = now - openFrom;
  openLast = now;
  idleOn = false;
  if (openBee < 0) {
    // over the hole slowly and straight, and on: quicker, its way wandering left and right, along over the backs,
    // from straight above first; then lower, looking ahead more and more
    const scan = s, k = smooth(THREE.MathUtils.clamp((scan - OPEN.above) / 3, 0, 1));
    // along the ball (turning dir towards fwd about their cross)
    const go = smooth(THREE.MathUtils.clamp((scan - OPEN.before) / OPEN.quicken, 0, 1));
    const a = THREE.MathUtils.lerp(OPEN.crawl, OPEN.speed * (1 + 0.3 * wobble(scan, 0.31, 0.4)), go) * dt;
    const above = OPEN.high + OPEN.breathe * wobble(scan, 0.4, 0.7) * go;
    overBacks(a, OPEN.turn * go * (1 - k) * wobble(scan, 0.5, 1.9) * dt, THREE.MathUtils.lerp(above, OPEN.low, k), OPEN.ahead * k, k, s);
    camera.position.copy(backsPos);
    choreLook.copy(backsLook);
    choreUp.copy(backsUp);
    choreHead.copy(openFwd);
    choreFocus = camera.position.distanceTo(choreLook);
    choreOn = true;
    if (scan < OPEN.scan) return;
    // the bee on the ground nearest where it looks takes off, and the camera goes with it
    const best = nearestBee(choreLook, onGround); // (onGround: not in a hole, nor on an inner ball)
    if (best < 0) return endOpening(true);
    hive!.lift(best);
    startRide(best, true);
    openBee = best;
    riding = true;
    return;
  }
  // with it; slow as it gets out to its round, a while (eased into and out of), then let go
  ride();
  if (rider !== openBee || s > 120) return endOpening(true); // (lost: into a hole, or gone)
  const high = toWorld(hive!.where(openBee, sPos)).length() - R;
  if (openSlowAt < 0 && hive!.info(openBee).air === 1 && high > R * 0.45) openSlowAt = now;
  if (openSlowAt < 0) return;
  const into = now - openSlowAt, env = smooth(THREE.MathUtils.clamp(into / 0.6, 0, 1)) * (1 - smooth(THREE.MathUtils.clamp((into - OPEN.slowFor) / 0.8, 0, 1)));
  choreSlow = 1 - (1 - OPEN.slow) * env;
  if (into > OPEN.slowFor + OPEN.after) endOpening(true);
}

// ---- a moment of order (window.bee.order(), in dev) ------------------------------------------------------------------------------
// The swarm goes on buzzing and, as if by chance, exactly SNAP_AT seconds after it is asked for it is a figure, for SNAP_HOLD,
// and goes on. Each bee walks or flies to its place as it would anywhere (the script's hands: groundAt, airAt), setting
// off only when it must to be there on time; what is left of the way in the last SNAP_TRUE is made up in how it is
// drawn (snapWeight), so that for the hold the figure is exact; then they are let go from where they are, and the
// drawing eases back onto them.
// ?snap=N: N times slower, for a look. Seen from close up it is easy to miss. The ones on the ball stand on the walls
// of a comb, alveoli, a bee to a wall, along it; the ones in the air on the edges of a prism round the ball (six-sided,
// three, four: one each time, in turn). Each takes the free place nearest to it, so the order comes out of the swarm.
const SNAP_SLOW = Number(query.get('snap')) || 1, SNAP_AT = 5 * SNAP_SLOW, SNAP_HOLD = 0.2 * SNAP_SLOW, SNAP_OUT = 0.5 * SNAP_SLOW, SNAP_TRUE = 0.35 * SNAP_SLOW;
// (each sets off when it must to be there on time, by how far it has to go: a walker at a centimetre a second, a flyer at
// ten; until then it goes about as before, so the order does not show before it is due. It does not turn at once but is
// drawn to it more and more over SNAP_EASE, so it bends off its way, each at its own time)
const WALK = 1, FLIGHT = 10, SNAP_EASE = 1.6 * SNAP_SLOW;
const snapStart = new Float32Array(4096);
let snapFrom = -1e9, snapKind = 0;
const snapCell = new Int32Array(4096).fill(-1), snapEdge = new Int32Array(4096).fill(-1);
const combWalls: { p: THREE.Vector3; h: THREE.Vector3 }[] = [], prismPlaces: { p: THREE.Vector3; h: THREE.Vector3 }[] = [];
/** the walls of a comb of cells the size of a bee and a half round the ball (the dual of an icosahedron cut in 4) */
function buildWalls() {
  const ico = new THREE.IcosahedronGeometry(1, 0), pos = ico.getAttribute('position'), n = 4, centres: THREE.Vector3[] = [], seen = new Set<string>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let f = 0; f < pos.count; f += 3) {
    a.fromBufferAttribute(pos, f);
    b.fromBufferAttribute(pos, f + 1).sub(a);
    c.fromBufferAttribute(pos, f + 2).sub(a);
    for (let i = 0; i <= n; i++)
      for (let j = 0; i + j <= n; j++) {
        const p = a.clone().addScaledVector(b, i / n).addScaledVector(c, j / n).normalize(), key = p.toArray().map((x) => x.toFixed(4)).join();
        if (!seen.has(key)) seen.add(key), centres.push(p);
      }
  }
  let step = Infinity;
  for (let i = 1; i < centres.length; i++) step = Math.min(step, centres[0].distanceTo(centres[i]));
  for (let i = 0; i < centres.length; i++)
    for (let j = i + 1; j < centres.length; j++) {
      if (centres[i].distanceTo(centres[j]) > step * 1.25) continue;
      const p = centres[i].clone().add(centres[j]).normalize();
      combWalls.push({ p, h: new THREE.Vector3().crossVectors(p, centres[j].clone().sub(centres[i])).normalize() });
    }
}
/** the edges of a prism round the ball, in the world, a place on them for each of `count` bees (in the ball's frame) */
function buildPrism(kind: number, count: number) {
  const sides = [6, 3, 4][kind % 3], r = [19, 23, 20][kind % 3], high = [13, 15, 14][kind % 3], spin = Math.random() * Math.PI * 2;
  const corner = (k: number, y: number) => new THREE.Vector3(Math.cos(spin + (k / sides) * Math.PI * 2) * r, y, Math.sin(spin + (k / sides) * Math.PI * 2) * r);
  const edges: [THREE.Vector3, THREE.Vector3][] = [];
  for (let k = 0; k < sides; k++) edges.push([corner(k, high), corner(k + 1, high)], [corner(k, -high), corner(k + 1, -high)], [corner(k, -high), corner(k, high)]);
  const total = edges.reduce((t, [p, q]) => t + p.distanceTo(q), 0);
  cInv.copy(hive!.group.matrixWorld).invert();
  prismPlaces.length = 0;
  let e = 0, from = 0;
  for (let k = 0; k < count; k++) {
    const at = ((k + 0.5) / count) * total;
    while (from + edges[e][0].distanceTo(edges[e][1]) < at && e < edges.length - 1) from += edges[e][0].distanceTo(edges[e][1]), e++;
    const [p, q] = edges[e], len = p.distanceTo(q);
    prismPlaces.push({ p: p.clone().lerp(q, (at - from) / len).applyMatrix4(cInv), h: q.clone().sub(p).normalize().transformDirection(cInv) });
  }
}
/** each bee to the free place nearest to it */
function nearestFree(bees: number[], places: { p: THREE.Vector3 }[], out: Int32Array, unit: boolean) {
  const taken = new Uint8Array(places.length), at = new THREE.Vector3();
  out.fill(-1);
  for (const i of bees.sort(() => Math.random() - 0.5)) {
    hive!.where(i, at);
    if (unit) at.normalize();
    let best = -1, bestD = Infinity;
    for (let k = 0; k < places.length; k++) {
      if (taken[k]) continue;
      const d = at.distanceToSquared(places[k].p);
      if (d < bestD) (bestD = d), (best = k);
    }
    if (best < 0) continue;
    taken[best] = 1;
    out[i] = best;
    const cm = Math.sqrt(bestD) * (unit ? hive!.radius : 1);
    snapStart[i] = Math.max(0, SNAP_AT - cm / (unit ? WALK : FLIGHT) - SNAP_EASE * 0.6 - 0.3 - Math.random() * 0.6);
  }
}
function flashOrder() {
  const h = hive!;
  if (!combWalls.length) buildWalls();
  const ground: number[] = [], air: number[] = [];
  for (let i = 0; i < h.count; i++) {
    const o = h.info(i);
    if (o.layer > 0) continue;
    if (o.air === 1) air.push(i); // (out on its round: one coming home goes home)
    else if (onGround(i)) ground.push(i);
  }
  buildPrism(snapKind++, air.length);
  nearestFree(ground, combWalls, snapCell, true);
  nearestFree(air, prismPlaces, snapEdge, false);
  snapFrom = performance.now() / 1000;
}
// They do not stop there but go through it: each place moves, along its wall or edge (one way or the other, by the
// bee), at a walk or a flight, and is where the figure has it at SNAP_AT; so the figure, for its blink, is made by
// bees passing through it.
const snapWay = (i: number) => (i % 2 ? 1 : -1); // (a way along it, by the bee)
const snapLate = () => performance.now() / 1000 - snapFrom - SNAP_AT; // (s from the moment)
const snapOnGround = (i: number, place: THREE.Vector3, heading: THREE.Vector3) => {
  const k = snapCell[i];
  if (k < 0) return false;
  heading.copy(combWalls[k].h).multiplyScalar(snapWay(i));
  place.copy(combWalls[k].p).addScaledVector(heading, (WALK * snapLate()) / hive!.radius).normalize();
  return true;
};
/** how much it is drawn to its place: nothing until it must set off, then more and more */
const snapPull = (i: number) => smooth(THREE.MathUtils.clamp((performance.now() / 1000 - snapFrom - snapStart[i]) / SNAP_EASE, 0, 1));
const snapWalkTo = (i: number, place: THREE.Vector3, heading: THREE.Vector3) => (snapOnGround(i, place, heading) ? snapPull(i) : 0);
const snapInAir = (i: number, place: THREE.Vector3, heading: THREE.Vector3) => {
  const k = snapEdge[i];
  if (k < 0) return false;
  heading.copy(prismPlaces[k].h).multiplyScalar(snapWay(i));
  place.copy(prismPlaces[k].p).addScaledVector(heading, FLIGHT * snapLate());
  return true;
};
const snapHeading = new THREE.Vector3();
const snapFlyTo = (i: number, place: THREE.Vector3) => (snapInAir(i, place, snapHeading) ? snapPull(i) : 0);
let snapSteering = false;
/** the moment of order, each frame: steering them there, then letting go; how much of the rest of the way is drawn */
function snapTick() {
  const v = hive!.view, since = performance.now() / 1000 - snapFrom;
  const on = since < SNAP_AT + SNAP_HOLD + SNAP_OUT, steer = !demo && since < SNAP_AT + SNAP_HOLD;
  v.snapGround = on ? snapOnGround : null;
  v.snapAir = on ? snapInAir : null;
  v.snapWeight = !on ? 0 : since < SNAP_AT ? smooth(THREE.MathUtils.clamp((since - SNAP_AT + SNAP_TRUE) / SNAP_TRUE, 0, 1)) : since < SNAP_AT + SNAP_HOLD ? 1 : 1 - smooth((since - SNAP_AT - SNAP_HOLD) / SNAP_OUT);
  if (demo || steer === snapSteering) return;
  // (the hands on, or off, once)
  snapSteering = steer;
  v.groundAt = steer ? snapWalkTo : null;
  v.groundWeight = steer ? 0.95 : 0; // (under 1: walked to, never pinned)
  v.airAt = steer ? snapFlyTo : null;
  v.airWeight = steer ? 1 : 0;
  v.airLock = steer; // (no one lands or leaves while it is made)
}
// where a press began (a drag is the camera's, a click a tap: see tap)
const clickFrom = { x: 0, y: 0 };
canvas.addEventListener('pointerdown', (e) => Object.assign(clickFrom, { x: e.clientX, y: e.clientY }));

function choreLookAt() {
  if (!choreOn) return;
  camera.up.copy(choreUp);
  if (Math.abs(choreAt.copy(choreLook).sub(camera.position).normalize().dot(choreUp)) > 0.995) camera.up.copy(choreHead); // (never up along the look)
  camera.lookAt(choreLook);
  camera.up.copy(WORLD_UP); // (the controls keep to the world's)
}
function onGround(i: number) {
  const o = hive!.info(i);
  return o.air === 0 && !hive!.lofi(i);
}
/** a bee on the ground on the side of the ball the camera sees, at random; or (under) the one most under the camera */
function pickBee(under = false) {
  choreDir.copy(camera.position).normalize();
  const near: number[] = [];
  let best = -1, bestDot = -1;
  for (let i = 0; i < hive!.count; i++) {
    if (!onGround(i)) continue;
    const dot = hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld).normalize().dot(choreDir);
    if (dot > 0.85) near.push(i);
    if (dot > bestDot) (bestDot = dot), (best = i);
  }
  if (under) return best;
  return near.length ? near[Math.floor(Math.random() * near.length)] : -1;
}
/** a bee on the ground near this one (a bee's length to a few away), at random; or, none near, one anywhere it sees */
function pickNear(from: number) {
  hive!.where(from, choreDir).applyMatrix4(hive!.group.matrixWorld);
  const near: number[] = [];
  for (let i = 0; i < hive!.count; i++) {
    if (i === from || !onGround(i)) continue;
    const d = hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld).distanceTo(choreDir);
    if (d > 1.2 && d < 5) near.push(i);
  }
  return near.length ? near[Math.floor(Math.random() * near.length)] : pickBee();
}

/** a bee out on its round, on the camera's side of the ball and not far out, at random */
function pickFlyer() {
  choreDir.copy(camera.position).normalize();
  const near: number[] = [];
  for (let i = 0; i < hive!.count; i++) {
    if (hive!.info(i).air !== 1) continue;
    hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld);
    if (choreAt.length() < hive!.radius * 2.2 && choreAt.normalize().dot(choreDir) > 0.6) near.push(i);
  }
  const i = near.length ? near[Math.floor(Math.random() * near.length)] : -1;
  if (i >= 0) hive!.where(i, flyerWas).applyMatrix4(hive!.group.matrixWorld);
  return i;
}

// CODEVEMBER 2026, a letter at a time, made by the bees in the air: each letter a set of points (where a picture of it,
// in the title's face, is inked), on a plane between the camera and the ball, square on to the camera
const WORDS = 'CODEVEMBER 2026'.split('');
const glyphs = new Map<string, Float32Array<ArrayBufferLike>>();
function glyph(c: string) {
  let pts = glyphs.get(c);
  if (pts) return pts;
  const S = 96, ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  ctx.canvas.width = ctx.canvas.height = S;
  ctx.fillStyle = '#fff';
  ctx.font = '700 84px "IBM Plex Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(c, S / 2, S / 2 + 4);
  const data = ctx.getImageData(0, 0, S, S).data, list: number[] = [];
  for (let y = 0; y < S; y += 3) for (let x = 0; x < S; x += 3) if (data[(y * S + x) * 4 + 3] > 128) list.push(x / S - 0.5, 0.5 - y / S);
  pts = new Float32Array(list);
  glyphs.set(c, pts);
  return pts;
}
const letterPlane = { points: new Float32Array() as Float32Array<ArrayBufferLike>, centre: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), size: 1 };
const toBall = new THREE.Matrix4();
function placeLetter(c: string) {
  if (!hive) return;
  hive.group.updateMatrixWorld();
  toBall.copy(hive.group.matrixWorld).invert();
  letterPlane.points = glyph(c);
  letterPlane.size = hive.radius * 1.6;
  letterPlane.centre.copy(camera.position).normalize().multiplyScalar(hive.radius * 1.75).applyMatrix4(toBall);
  letterPlane.right.setFromMatrixColumn(camera.matrixWorld, 0).transformDirection(toBall);
  letterPlane.up.setFromMatrixColumn(camera.matrixWorld, 1).transformDirection(toBall);
  hive.view.letter = letterPlane;
}

// ---- the script (about/script.md), part by part as they are built --------------------------------------------------------
// Each part's camera is a set of segments over the song's beats; on entering one the camera's place is caught and it is
// eased from there into the segment's own path over its first beat, so there is never a cut.
const fade = document.createElement('div');
fade.className = 'fade';
if (crowd > 1 && CHORE && demo) document.body.append(fade);
const showA = { bee: -1 }, showB = { bee: -1 }, showC = { bee: -1 };
const segFrom = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3() };
let segAt = -1;
const sPos = new THREE.Vector3(), sLook = new THREE.Vector3(), sUp = new THREE.Vector3(), sB = new THREE.Vector3(), sF = new THREE.Vector3(), sN = new THREE.Vector3(), sL = new THREE.Vector3();
const segLocal = { dir: new THREE.Vector3(), axis: new THREE.Vector3() }; // (a path in the ball's own frame, caught as its segment began)
/** a bee in the world: where it is, its heading, its up and its left */
function beeFrame(i: number) {
  hive!.where(i, sB).applyMatrix4(hive!.group.matrixWorld);
  sF.copy(hive!.info(i).f).transformDirection(hive!.group.matrixWorld);
  sN.copy(sB).normalize();
  sL.crossVectors(sN, sF).normalize();
}
const toWorld = (v: THREE.Vector3) => v.applyMatrix4(hive!.group.matrixWorld);
const BASE_EXPOSURE = renderer.toneMappingExposure;

// ---- 9. The whole machine, then landing ---------------------------------------------------------------------------------
// Everything at once, quietly, as the song thins: the comb marching all over the ball with the copper bar sweeping;
// in the air the gyroscope's rings inside (half of them) and a sunflower shell outside at 26 cm (the other half), the air
// at half speed. 304 to 312 they come down, sixty-odd a beat, in order from one pole to the other; then everyone on the
// ground is held, only breathing.
let landed = false;
const landOrder: number[] = [];
function wholeMachine(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  cInv.copy(h.group.matrixWorld).invert();
  ballTurn = 1;
  lensOpen = 1;
  v.bar = song < 304 ? 1 - 2 * ((song % 4) / 4) : null;
  // the ground: the comb, all of it, marching till 312
  v.groundSpare = false;
  v.groundWeight = 0.95;
  const s = song - 288, into = s - Math.floor(s);
  if (song < 312) march = (Math.floor(song - 72) + smooth(Math.min(1, into / 0.3))) * 0.5;
  v.groundSpeed = song < 312 && into < 0.3 ? 6.5 : 0;
  v.groundAt = song < 304 ? (i, place, heading) => {
    const slot = beeSlot[i];
    return slot >= 0 && ringPlace(slotCell[slot], slotIndex[slot], place, heading);
  } : null;
  // the air: rings inside, a shell outside; then landing
  const N = Math.max(1, beeLid.reduce((m, k) => Math.max(m, k + 1), 0)), pulse = 1 + 0.08 * Math.exp(-(song - Math.floor(song)) * 6);
  v.airTime = 0.5;
  v.airWeight = 1;
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    if (k % 2) {
      const y = 1 - (2 * (k + 0.5)) / N, r = Math.sqrt(1 - y * y), phi = k * 2.39996 + song * 0.04;
      place.set(Math.cos(phi) * r, y, Math.sin(phi) * r).multiplyScalar(26 * pulse);
    } else {
      const ring = (k >> 1) % 3, m = Math.floor(k / 6), ang = (m / Math.ceil(N / 6)) * Math.PI * 2 + song * [0.4, 0.8, 1.6][ring], rad = [14, 17, 20][ring] * pulse;
      place.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
      if (ring === 1) place.set(0, place.x, place.z);
      if (ring === 2) place.set(place.x, place.z, 0);
    }
    return !!place.applyMatrix4(cInv);
  };
  v.noLaunch = true;
  v.airLock = song < 304;
  if (song >= 304 && !landed) {
    // the order they come down in: from one pole to the other
    landed = true;
    landOrder.length = 0;
    const at = new THREE.Vector3();
    for (let i = 0; i < h.count; i++) if (h.info(i).air === 1 && i !== showA.bee) landOrder.push(i);
    landOrder.sort((a, b) => h.where(b, at).y - h.where(a, at).y);
  }
  if (song >= 304) {
    const upTo = Math.min(landOrder.length, Math.floor((song - 304 + 1) * 62));
    for (let n = 0; n < upTo; n++) h.recall(landOrder[n]);
  }
  void R;
}

// ---- 10. CODEVEMBER 2026 ------------------------------------------------------------------------------------------------
// From station S3 (85 cm out in the middle plane, square on to the print), dead still: fourteen glyphs, one every two
// beats from 324, each a puff of some seventy bees lifting off the ball under where its letter stands and settling into
// it in two beats; CODEVEMBER in an arc over the ball, 2026 under it. Each bee up to 15 cm nearer or further along its
// ray from S3 (anamorphic, quietly). The standing letters swell on each beat; on 352 a bar of open wings runs through them
// left to right. 352 to 360 everything slows to nothing, still on 360.
const S3 = new THREE.Vector3();
function station3(out: THREE.Vector3) {
  S3.set(0, 0, 1).transformDirection(hive!.group.matrixWorld).setY(0).normalize().multiplyScalar(85);
  return out.copy(S3);
}
const TITLE = 'CODEVEMBER2026';
const titleBee = new Int32Array(4096).fill(-1), titleTaken = new Uint8Array(4096);
let titleLetter = -1;
const tAt = new THREE.Vector3(), tFoot = new THREE.Vector3();
/** where a letter stands, as S3 sees it (x right, y up, on the plane through the ball's middle) */
function letterSpot(L: number) {
  if (L < 10) {
    const a = ((L - 4.5) / 10) * 2.1;
    return [Math.sin(a) * 30, Math.cos(a) * 30 - 12];
  }
  return [(L - 11.5) * 7.5, -19];
}
function title(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  cInv.copy(h.group.matrixWorld).invert();
  station3(S3);
  ballTurn = song < 328 ? 1 - smooth((song - 320) / 8) : 0;
  lensOpen = song < 324 ? 1 : 0.12;
  v.noLaunch = true;
  v.airLock = song >= 324;
  v.airWeight = 1;
  v.groundAt = null;
  v.groundWeight = 0;
  v.bar = null;
  // the clocks slow to nothing over the last bar of eight beats
  const slow = song < 352 ? 1 : 1 - smooth((song - 352) / 8);
  choreSlow = slow;
  v.airTime = slow;
  // a letter every two beats: its bees, the nearest on the ground under its spot, sent up
  const upTo = Math.min(TITLE.length - 1, Math.floor((song - 324) / 2));
  while (titleLetter < upTo) {
    const L = ++titleLetter;
    const [x, y] = letterSpot(L);
    const right = tAt.crossVectors(tFoot.copy(S3).negate().normalize(), WORLD_UP).normalize();
    tFoot.set(0, y, 0).addScaledVector(right, x).normalize().applyMatrix4(cInv).normalize(); // (the ball under the letter)
    const near: [number, number][] = [];
    for (let i = 0; i < h.count; i++) if (onGround(i) && !titleTaken[i] && i !== showA.bee) near.push([h.where(i, tAt).normalize().dot(tFoot), i]);
    near.sort((a, b) => b[0] - a[0]);
    for (const [, i] of near.slice(0, 70)) (titleBee[i] = L), (titleTaken[i] = 1), h.lift(i);
  }
  const pulse = 1 + 0.06 * Math.exp(-(song - Math.floor(song)) * 6);
  const barX = song >= 352 && song < 356 ? -45 + ((song - 352) / 4) * 90 : 1e9;
  v.bar = null;
  v.airAt = (i, place) => {
    const L = titleBee[i];
    if (L < 0) return false;
    const g = glyph(TITLE[L]), n = g.length / 2, j = (i * 7) % n;
    const [x0, y0] = letterSpot(L), size = 9 * pulse;
    const x = x0 + g[j * 2] * size, y = y0 + g[j * 2 + 1] * size;
    const depth = 85 + (((i * 0.7548776) % 1) * 2 - 1) * 15;
    onRay(S3, x, y, depth, R, place);
    if (Math.abs(x - barX) < 3) place.addScaledVector(WORLD_UP, 0.6); // (the bar passing: a lift of the wings)
    return !!place.applyMatrix4(cInv);
  };
  // a lens zoom of 5 per cent across the hold
  camera.fov = THREE.MathUtils.clamp(Number(query.get('fov')) || 30, FOV[0], FOV[1]) * (1 - 0.05 * smooth(THREE.MathUtils.clamp((song - 328) / 32, 0, 1)));
  camera.updateProjectionMatrix();
}

// ---- 8. Two pictures: anamorphic 2 --------------------------------------------------------------------------------------
// One swarm, two pictures, from two stations a quarter turn apart in the ball's middle plane, 80 cm out: from S2a a
// giant honeybee, upright, 80 cm tall, the black ball her thorax (head, antennae, a striped abdomen, four wings, six
// legs); from S2b (square on to the print) "2 8", numerals 60 cm high either side of the ball. Built as the script's
// fallback: each picture its own anamorphic figure (every bee on the ray from its station through its point, at a depth
// of its own), the swarm going from one to the other in the quarter turn between (a wave through it). On 268 and 272 the
// giant's wings open 20 degrees and close. The walkers ring the ball's rim as seen from S2a: her fur. The ball stopped,
// the lens closed, the whole part.
const S2a = new THREE.Vector3(), S2b = new THREE.Vector3();
function stations() {
  S2b.set(0, 0, 1).transformDirection(hive!.group.matrixWorld).setY(0).normalize().multiplyScalar(80);
  S2a.copy(S2b).applyAxisAngle(WORLD_UP, -Math.PI / 2);
}
const BEE_PICTURE: number[] = [], WING_FROM = { start: 0, end: 0 };
{
  const add = (x: number, y: number) => BEE_PICTURE.push(x, y);
  const ring = (cx: number, cy: number, rx: number, ry: number, n: number, turn = 0) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, x = Math.cos(a) * rx, y = Math.sin(a) * ry;
      add(cx + x * Math.cos(turn) - y * Math.sin(turn), cy + x * Math.sin(turn) + y * Math.cos(turn));
    }
  };
  const line = (x0: number, y0: number, x1: number, y1: number, n: number) => {
    for (let i = 0; i < n; i++) add(x0 + ((x1 - x0) * (i + 0.5)) / n, y0 + ((y1 - y0) * (i + 0.5)) / n);
  };
  ring(0, 18, 6, 6, 40); // (head)
  for (const s of [-1, 1]) line(s * 2, 23, s * 9, 34, 12); // (antennae)
  ring(0, -27, 8, 15, 50); // (abdomen)
  for (const y of [-20, -26, -32, -38]) line(-7.5 * Math.sqrt(1 - ((y + 27) / 15) ** 2), y, 7.5 * Math.sqrt(1 - ((y + 27) / 15) ** 2), y, 8); // (its stripes)
  for (const s of [-1, 1]) for (const [y, n] of [[0, 6], [-4, 6], [-8, 6]]) line(s * 8, y, s * 22, y + (y === 0 ? 6 : y === -4 ? -8 : -18), n); // (legs)
  WING_FROM.start = BEE_PICTURE.length / 2;
  for (const s of [-1, 1]) ring(s * 16, 8, 13, 6, 30, s * 0.35), ring(s * 13, -2, 10, 4.5, 24, s * 0.2); // (wings)
  WING_FROM.end = BEE_PICTURE.length / 2;
}
let NUMERALS: number[] | null = null;
function numerals() {
  if (NUMERALS) return NUMERALS;
  NUMERALS = [];
  for (const [ch, cx] of [['2', -24], ['8', 24]] as const) {
    const g = glyph(ch);
    for (let i = 0; i < g.length; i += 2) NUMERALS.push(cx + g[i] * 60, g[i + 1] * 60);
  }
  return NUMERALS;
}
const p2a = new THREE.Vector3(), p2b = new THREE.Vector3(), pr = new THREE.Vector3(), pRight = new THREE.Vector3();
const rimToward = new THREE.Vector3(), rimU = new THREE.Vector3(), rimV = new THREE.Vector3(); // (the ring round the ball's rim, as S2a sees it)
/** a point of a picture seen from a station (x right, y up, on the plane through the ball's middle), put on its ray at a depth */
function onRay(station: THREE.Vector3, x: number, y: number, depth: number, R: number, out: THREE.Vector3) {
  pRight.crossVectors(pr.copy(station).negate().normalize(), WORLD_UP).normalize();
  pr.set(0, y, 0).addScaledVector(pRight, x).sub(station).normalize(); // (the ray's way)
  out.copy(station).addScaledVector(pr, depth);
  if (out.length() < R + 3) out.copy(station).addScaledVector(pr, Math.max(10, depth - (R + 3) * 2));
  return out;
}
function twoPictures(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  cInv.copy(h.group.matrixWorld).invert();
  stations();
  ballTurn = song < 262 ? 1 - smooth((song - 256) / 6) : song < 286 ? 0 : 1;
  lensOpen = song < 260 ? 1 : song < 286 ? 0.12 : 1;
  v.airTime = 1;
  v.airLock = true;
  v.airWeight = Math.min(1, (song - 256) / 3);
  v.bar = null;
  const nums = numerals(), nA = BEE_PICTURE.length / 2, nB = nums.length / 2;
  const flap = song >= 268 && song < 270 ? Math.sin(((song - 268) / 2) * Math.PI) : song >= 272 && song < 274 ? Math.sin(((song - 272) / 2) * Math.PI) : 0;
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    const depth = 25 + ((k * 0.7548776) % 1) * 95;
    // picture A: the giant bee (its wings opening on 268 and 272)
    const a = k % nA;
    let x = BEE_PICTURE[a * 2], y = BEE_PICTURE[a * 2 + 1];
    if (a >= WING_FROM.start && a < WING_FROM.end && flap > 0) {
      const root = x < 0 ? -6 : 6, turn = (x < 0 ? 1 : -1) * 0.35 * flap, dx = x - root, dy = y - 4;
      x = root + dx * Math.cos(turn) - dy * Math.sin(turn);
      y = 4 + dx * Math.sin(turn) + dy * Math.cos(turn);
    }
    onRay(S2a, x * 0.8, y * 0.8, depth, R, p2a); // (a little smaller than drawn, so all of her fits the picture)
    // picture B: "2 8"
    const b = k % nB;
    onRay(S2b, nums[b * 2], nums[b * 2 + 1], depth, R, p2b);
    // from A to B in the quarter turn, each bee a little after the last
    const late = ((k * 0.618034) % 1) * 2, w = smooth(THREE.MathUtils.clamp((song - 274 - late) / 4, 0, 1));
    return !!place.lerpVectors(p2a, p2b, w).applyMatrix4(cInv);
  };
  // the ground: a ring round the ball's rim as seen from S2a (her fur)
  v.groundSpare = false;
  v.groundWeight = 0.95;
  const toward = rimToward.copy(S2a).normalize().applyMatrix4(cInv).normalize(), rim = Math.acos(R / S2a.length());
  const ua = rimU.crossVectors(toward, WORLD_UP).normalize(), va = rimV.crossVectors(toward, ua);
  v.groundAt = (i, place, heading) => {
    const k = groundRank[i];
    if (k < 0) return false;
    const ang = ((k + 0.5) / Math.max(1, groundCount)) * Math.PI * 2;
    place.copy(ua).multiplyScalar(Math.cos(ang)).addScaledVector(va, Math.sin(ang)).multiplyScalar(Math.sin(rim)).addScaledVector(toward, Math.cos(rim)).normalize();
    heading.copy(ua).multiplyScalar(-Math.sin(ang)).addScaledVector(va, Math.cos(ang));
    return true;
  };
}

// ---- 7. Megaburst ------------------------------------------------------------------------------------------------------
// A figure a bar, in the air and on the ground together, the ball spinning four times as fast and turning back each bar,
// time gated on the last beat of each (eighth notes: still, going, still, going). In the air: the kaleidoscope, a trefoil
// knot round the ball, a shell breathing in a standing wave, a Lissajous curve filling a 30 cm box; on the ground the
// same kaleidoscope, the knot's shadow, the wave's still lines, the comb. On 240 the air stops dead, wings mid-stroke,
// and the camera flies in through it; 248 to 252 it comes back through the gate.
const fromC = new THREE.Vector3();
const mk = new THREE.Vector3();
/** a place in the cube's kaleidoscope (unit sphere): a motif of ten points, forty-eight copies */
function kaleidoMain(s: number, out: THREE.Vector3) {
  const slot = Math.floor(s * 480), g = slot % 48, k = Math.floor(slot / 48);
  const h1 = (x: number) => (((Math.sin(x) * 43758.5453) % 1) + 1) % 1;
  const v = [0.15 + h1(k * 12.9 + 7.1), 0.15 + h1(k * 78.2 + 3.7), 0.15 + h1(k * 39.4 + 5.3)].sort((a, b) => b - a);
  const p = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]][g % 6], sg = Math.floor(g / 6);
  out.set(v[p[0]] * (sg & 1 ? -1 : 1), v[p[1]] * (sg & 2 ? -1 : 1), v[p[2]] * (sg & 4 ? -1 : 1));
  return out.normalize();
}
function knotAt(t: number, out: THREE.Vector3) {
  const r = 15 + 5 * Math.cos(3 * t);
  return out.set(r * Math.cos(2 * t), 5 * Math.sin(3 * t), r * Math.sin(2 * t));
}
function megaburst(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  cInv.copy(h.group.matrixWorld).invert();
  const bar = Math.floor((song - 224) / 4), within = song - 224 - bar * 4, fig = Math.min(3, bar);
  const gate = Math.floor(song * 2) % 2 === 1 ? 0 : 1; // (still on the off eighth)
  ballTurn = song < 240 ? 4 * (bar % 2 ? -1 : 1) : 1;
  lensOpen = 1;
  v.airTime = song < 240 ? (within >= 3 ? gate : 1) : song < 248 ? 0 : song < 252 ? gate : 1;
  v.airLock = true;
  v.airWeight = 1;
  v.bar = null;
  const N = Math.max(1, beeLid.reduce((m, k) => Math.max(m, k + 1), 0)), pulse = 1 + (1.5 / 16) * Math.exp(-(song - Math.floor(song)) * 6);
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    const s = (k + 0.5) / N;
    if (fig === 0) kaleidoMain((k * 0.618034) % 1, place).multiplyScalar(17);
    else if (fig === 1) {
      knotAt(s * Math.PI * 2 + song * 0.15, place);
      knotAt(s * Math.PI * 2 + song * 0.15 + 0.01, mk);
      place.add(mk.subVectors(mk, place).normalize().cross(WORLD_UP).normalize().multiplyScalar(((k * 0.7548) % 1) * 2 - 1)); // (a tube 2 cm across)
    } else if (fig === 2) {
      const y = 1 - 2 * s, r = Math.sqrt(1 - y * y), phi = k * 2.39996, th = Math.acos(y);
      const breathe = 4 * Math.sin(4 * phi) * Math.sin(6 * th) * Math.cos(Math.PI * song);
      place.set(Math.cos(phi) * r, y, Math.sin(phi) * r).multiplyScalar(16 + breathe);
    } else {
      const t = s * Math.PI * 2 + song * 0.05;
      place.set(15 * Math.sin(3 * t + 0.5), 15 * Math.sin(4 * t), 15 * Math.sin(5 * t + 1.1));
      if (place.length() < R + 3) place.setLength(R + 3);
    }
    place.multiplyScalar(pulse);
    return !!place.applyMatrix4(cInv);
  };
  // the ground: the same figure (on the ball, in its frame)
  v.groundSpare = false;
  v.groundWeight = 0.9;
  v.groundAt = (i, place, heading) => {
    const k = groundRank[i];
    if (k < 0) return false;
    const s = (k + 0.5) / Math.max(1, groundCount);
    if (fig === 0) kaleidoMain((k * 0.618034) % 1, place);
    else if (fig === 1) knotAt(s * Math.PI * 2, place).normalize();
    else if (fig === 2) {
      const line = k % 10, u = s * Math.PI * 2; // (the still lines: four meridians, six parallels)
      if (line < 4) place.set(Math.cos((line * Math.PI) / 4) * Math.sin(u), Math.cos(u), Math.sin((line * Math.PI) / 4) * Math.sin(u));
      else {
        const th = ((line - 3) * Math.PI) / 7;
        place.set(Math.sin(th) * Math.cos(u), Math.cos(th), Math.sin(th) * Math.sin(u));
      }
    } else {
      const slot = k % Math.max(1, slotCell.length);
      return slotCell.length ? ringPlace(slotCell[slot], slotIndex[slot], place, heading) : false;
    }
    heading.copy(place).cross(WORLD_UP).normalize();
    if (heading.lengthSq() < 0.5) heading.set(1, 0, 0);
    return true;
  };
}

// ---- 6. Seven cells: anamorphic 1 ----------------------------------------------------------------------------------------
// A honeycomb flower of seven hexagons that is only one from station S1 (70 cm out in the ball's middle plane, square on to
// the print): each bee in the air on the ray from S1 through its point of the figure, at a depth of its own from 25 to
// 110 cm, in front of the ball or behind it (never in it). From anywhere else it is a cloud of spokes aimed at one point.
// The ball eases to a stop by 208 so that the print faces S1; the lens closes 204 to 208 (the figure is deep) and opens
// again 220 to 224. In the hold the bees walk round their hexagons, each at its own depth, and on 216 all slide 10 cm
// along their rays: the picture does not move, only how large the bees are in it. 300 on the ground draw an eighth
// hexagon on the ball, round the print; the rest go round to the far side.
let lensOpen = 1, ballTurn = 1;
const S1 = { at: new THREE.Vector3(), forward: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
/** where station S1 is now (the print's way out, 70 cm), and the camera's frame there */
function station(pos: THREE.Vector3, look: THREE.Vector3, up: THREE.Vector3, right: THREE.Vector3, forward: THREE.Vector3) {
  S1.at.set(0, 0, 1).transformDirection(hive!.group.matrixWorld).setY(0).normalize().multiplyScalar(70);
  S1.forward.copy(S1.at).negate().normalize();
  S1.right.crossVectors(S1.forward, WORLD_UP).normalize();
  S1.up.crossVectors(S1.right, S1.forward);
  pos.copy(S1.at);
  look.set(0, 0, 0);
  up.copy(WORLD_UP);
  right.copy(S1.right);
  forward.copy(S1.forward);
}
const HEX_EDGES: number[][] = (() => {
  const out: number[][] = [], r = 12, d = Math.sqrt(3) * r;
  const centres = [[0, 0], ...[0, 1, 2, 3, 4, 5].map((k) => [Math.cos((k * Math.PI) / 3 + Math.PI / 6) * d, Math.sin((k * Math.PI) / 3 + Math.PI / 6) * d])];
  for (const [cx, cy] of centres)
    for (let k = 0; k < 6; k++) {
      const a0 = (k * Math.PI) / 3, a1 = ((k + 1) * Math.PI) / 3;
      out.push([cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r]);
    }
  return out;
})();
const rayP = new THREE.Vector3(), rayD = new THREE.Vector3(), sevenTmp = new THREE.Vector3();
function sevenCells(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  cInv.copy(h.group.matrixWorld).invert();
  // the ball stops for the figure, and turns again after
  ballTurn = song < 208 ? 1 - smooth((song - 192) / 16) : song < 220 ? 0 : smooth((song - 220) / 4);
  lensOpen = song < 204 ? 1 : song < 208 ? 1 - 0.88 * smooth((song - 204) / 4) : song < 220 ? 0.12 : 0.12 + 0.88 * smooth((song - 220) / 4);
  station(sevenTmp, rayP, rayD, rayD, rayD); // (S1 now)
  v.airLock = true;
  v.airTime = 1;
  v.airWeight = Math.min(1, (song - 192) / 4);
  v.bar = null;
  const walk = song < 212 ? 0 : (song - 212) * 0.06, slide = song < 216 ? 0 : 10 * smooth(Math.min(1, song - 216));
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    const e = HEX_EDGES[k % HEX_EDGES.length], u = (((k * 0.618034) % 1) + walk) % 1;
    const x = e[0] + (e[2] - e[0]) * u, y = e[1] + (e[3] - e[1]) * u;
    // the ray from S1 through the figure's point (on the plane through the ball's middle), and a depth on it
    rayP.copy(S1.forward).multiplyScalar(70).addScaledVector(S1.right, x).addScaledVector(S1.up, y);
    rayD.copy(rayP).normalize();
    let depth = 25 + ((k * 0.7548776) % 1) * 85 + slide;
    place.copy(S1.at).addScaledVector(rayD, depth);
    if (place.length() < R + 3) depth = Math.max(10, depth - (R + 3) * 2), place.copy(S1.at).addScaledVector(rayD, depth); // (never in the ball: in front of it)
    return !!place.applyMatrix4(cInv);
  };
  // the ground: a hexagon round the print (6 cm round), the rest to the far side
  v.groundSpare = false;
  v.groundWeight = 0.95;
  v.groundAt = (i, place, heading) => {
    const k = groundRank[i];
    if (k < 0) return false;
    if (k < 300) {
      const e = k % 6, u = (Math.floor(k / 6) + 0.5) / 50, a0 = (e * Math.PI) / 3, a1 = ((e + 1) * Math.PI) / 3, rr = 6 / R;
      const x = (Math.cos(a0) + (Math.cos(a1) - Math.cos(a0)) * u) * rr, y = (Math.sin(a0) + (Math.sin(a1) - Math.sin(a0)) * u) * rr;
      place.set(x, y, 1).normalize();
      heading.set(Math.cos(a1) - Math.cos(a0), Math.sin(a1) - Math.sin(a0), 0).normalize();
      return true;
    }
    h.where(i, place).normalize();
    if (place.z < 0.2) return false;
    place.z = -Math.abs(place.z) - 0.3;
    place.normalize();
    heading.copy(place).cross(WORLD_UP).normalize();
    return true;
  };
}

// ---- 5. Sunflower and Gyroscope ----------------------------------------------------------------------------------------
// Seen from 60 cm over the top hole. The bees in the air on a sunflower shell 16 cm out (a Fibonacci sphere, turning),
// swelling on each beat (PULSE); then, each a little after the last (MORPH), on three great rings at right angles, 14,
// 17 and 20 cm, which from above are a circle crossed by two lines, and from 184 spin about their own axes, a turn in
// 16, 8 and 4 beats. On the ground the same sunflower lattice, turning the other way: two sets of spirals crawling
// through each other; then three lanes under the three rings, marching.
let flowerFace = 0, flowerSet = false;
const groundRank = new Int32Array(4096).fill(-1);
let groundCount = 0;
function flower(song: number) {
  const h = hive!, v = h.view;
  cInv.copy(h.group.matrixWorld).invert();
  if (!flowerSet) {
    flowerSet = true;
    flowerFace = Math.atan2(camera.position.x, camera.position.z);
    groundRank.fill(-1);
    groundCount = 0;
    for (let i = 0; i < h.count; i++) if (onGround(i)) groundRank[i] = groundCount++;
  }
  v.airLock = true;
  v.airTime = 1;
  v.airWeight = Math.min(1, (song - 160) / 4);
  v.bar = null;
  const into = song - Math.floor(song), pulse = 1.5 * Math.exp(-into * 6); // (PULSE: out on the beat, back within it)
  const N = Math.max(1, beeLid.reduce((m, k) => Math.max(m, k + 1), 0));
  const fa = new THREE.Vector3(), fb = new THREE.Vector3();
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    // the sunflower
    const y = 1 - (2 * (k + 0.5)) / N, r = Math.sqrt(1 - y * y), phi = k * 2.39996 + song * 0.05;
    fa.set(Math.cos(phi) * r, y, Math.sin(phi) * r).multiplyScalar(16 + pulse);
    // the gyroscope
    const ring = k % 3, m = Math.floor(k / 3), per = Math.ceil(N / 3), spin = song < 184 ? 0 : ((song - 184) / [16, 8, 4][ring]) * Math.PI * 2;
    const ang = (m / per) * Math.PI * 2 + spin, rad = [14, 17, 20][ring] + pulse;
    fb.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
    if (ring === 1) fb.set(0, fb.x, fb.z);
    if (ring === 2) fb.set(fb.x, fb.z, 0);
    const late = ((k * 0.618034) % 1) * 2, w = smooth(THREE.MathUtils.clamp((song - 176 - late) / 6, 0, 1)); // (MORPH: a wave through the swarm)
    return !!place.lerpVectors(fa, fb, w).applyMatrix4(cInv);
  };
  // the ground: the sunflower lattice turning against the shell, then three lanes marching
  v.groundSpare = false;
  v.groundWeight = 0.9;
  const s = Math.max(0, song - 176), step = Math.floor(s) + smooth(Math.min(1, (s - Math.floor(s)) / 0.3));
  v.groundAt = (i, place, heading) => {
    const k = groundRank[i];
    if (k < 0) return false;
    if (song < 176) {
      const y = 1 - (2 * (k + 0.5)) / groundCount, r = Math.sqrt(1 - y * y), phi = k * 2.39996 - song * 0.08;
      place.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
      heading.set(-Math.sin(phi), 0, Math.cos(phi));
    } else {
      const lane = k % 3, m = Math.floor(k / 3), per = Math.ceil(groundCount / 3), ang = ((m + step * 0.5) / per) * Math.PI * 2;
      place.set(Math.cos(ang), 0, Math.sin(ang));
      heading.set(-Math.sin(ang), 0, Math.cos(ang));
      if (lane === 1) place.set(0, place.x, place.z), heading.set(0, heading.x, heading.z);
      if (lane === 2) place.set(place.x, place.z, 0), heading.set(heading.x, heading.z, 0);
      place.applyMatrix4(cInv); // (the lanes under the rings: in the world)
      heading.transformDirection(cInv);
    }
    return true;
  };
  v.groundSpeed = song >= 176 && song - Math.floor(song) < 0.3 ? 6.5 : 0;
}

// ---- 4. Tunnel ---------------------------------------------------------------------------------------------------------
// The bees in the air make a tunnel round the ball: a torus in its middle plane, 20 cm round, its tube 5 cm across,
// the bees on its wall in sixteen spiralling stripes, the wall coming on toward the camera a ring of them each beat.
// Bee C flies down its middle, the camera behind her. On the ground, a plasma: the bees go up to the crests of three
// waves summed over the ball, the crests drifting a wavelength every two bars. 144 to 152 bullet time for the air only,
// the plasma going on.
let burstBeat = -1, burstBee = -1;
const burstFrom = new THREE.Vector3(), burstLookFrom = new THREE.Vector3(), burstAt = new THREE.Vector3(), burstTo = new THREE.Vector3();
const TUNNEL_R = 20, TUBE = 5;
const waveA = [new THREE.Vector3(1, 0.3, 0.2).normalize(), new THREE.Vector3(-0.2, 1, 0.4).normalize(), new THREE.Vector3(0.3, -0.4, 1).normalize()];
/** the middle of the tunnel where C is at this beat (the world), and the way along it */
function tunnelCentre(song: number, at: THREE.Vector3, way: THREE.Vector3) {
  const u = tunnelU0 + ((song - 128) * 4) / TUNNEL_R; // (4 cm a beat)
  at.set(Math.cos(u), 0, Math.sin(u)).multiplyScalar(TUNNEL_R);
  way.set(-Math.sin(u), 0, Math.cos(u));
}
let tunnelU0 = 0, tunnelSet = false;
function tunnel(song: number) {
  const h = hive!, v = h.view;
  cInv.copy(h.group.matrixWorld).invert();
  if (!tunnelSet) {
    // the tunnel's start: the camera's side, so C begins in front of it
    tunnelSet = true;
    tunnelU0 = Math.atan2(camera.position.z, camera.position.x) - 0.4;
  }
  // the air: on the tunnel's wall; C down its middle
  v.airLock = true;
  v.airWeight = Math.min(1, (song - 126) / 3);
  v.airTime = song < 144 || song >= 152 ? 1 : song < 150 ? 0.05 : 0.05 + 0.95 * smooth((song - 150) / 2); // (bullet time, easing back over 150 to 152)
  const scroll = Math.floor(song - 128) + smooth(Math.min(1, (song - Math.floor(song)) / 0.3));
  v.airAt = (i, place) => {
    if (i === showC.bee) {
      tunnelCentre(song + 0.4, place, burstAt);
      return !!place.applyMatrix4(cInv);
    }
    const k = beeLid[i];
    if (k < 0) return false;
    const stripe = k % 16, ring = Math.floor(k / 16), rings = 32;
    const u = ((ring - scroll) / rings) * Math.PI * 2, w = (stripe / 16) * Math.PI * 2 + u * 3; // (the stripes spiral: three turns round the tube a lap)
    const r = TUNNEL_R + TUBE * Math.cos(w);
    place.set(Math.cos(u) * r, TUBE * Math.sin(w), Math.sin(u) * r);
    return !!place.applyMatrix4(cInv); // (the tunnel stands in the world)
  };
  // the ground: plasma (up the waves to their crests, steered, not held)
  v.groundSpare = false;
  v.groundWeight = 0.8;
  const ph = (song / 8) * Math.PI * 2;
  v.groundAt = (i, place, heading) => {
    h.where(i, place).normalize();
    heading.set(0, 0, 0);
    for (let k = 0; k < 3; k++) heading.addScaledVector(waveA[k], 6 * Math.cos(waveA[k].dot(place) * 6 + ph + k * 2.1));
    heading.addScaledVector(place, -heading.dot(place));
    place.addScaledVector(heading, 0.05).normalize();
    heading.normalize();
    return true;
  };
  v.bar = null;
}

// ---- 3. Scroller and vectors -----------------------------------------------------------------------------------------
// A 5 by 7 dot-matrix scroller of walking bees round the ball's middle, a bee to each lit dot, 2 cm apart (a bee's
// length), fixed in the world (it holds still for the camera while the ball turns under it) and stepping one column on
// each beat. Only the columns on the camera's side are written: a bee takes a dot as it comes in on the right and lets
// it go as it leaves on the left. The comb keeps marching on the caps. In the air the bees draw the edges of a wire
// solid 30 cm across round the ball, tumbling: a cube, an octahedron, an icosahedron.
const SCROLL_TEXT = ' HIVE-28 * 1000 BEES * NO CUTS * 120 BPM * ';
const FONT: Record<string, string[]> = {
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'], I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'], E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'], '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], '*': ['00000', '10101', '01110', '11111', '01110', '10101', '00000'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'], '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'], S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'], O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'], U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'], P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'], ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};
const scrollCols: number[] = []; // (each column of the whole text: its seven dots as bits)
for (const ch of SCROLL_TEXT) {
  const g = FONT[ch] ?? FONT[' '];
  for (let x = 0; x < 6; x++) {
    let bits = 0;
    for (let y = 0; y < 7; y++) if (x < 5 && g[y][x] === '1') bits |= 1 << y;
    scrollCols.push(bits);
  }
}
const SCROLL_PITCH = 2.0, SCROLL_WINDOW = 15; // (cm between dots; how many columns are written, on the camera's side)
const scrollFront = new THREE.Vector3(0, 0, 1), dotBee = new Map<number, number>(), beeDot = new Int32Array(4096).fill(-1);
let scrollCol = 0, scrollStep = 0;
const SOLIDS: number[][][] = (() => {
  const cube: number[][] = [], octa: number[][] = [], ico: number[][] = [];
  const cv = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])));
  for (const a of cv) for (const b of cv) if (a < b && a.filter((v, i) => v !== b[i]).length === 1) cube.push([...a, ...b]);
  const ov = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (ov[i].some((v, k) => v !== 0 && ov[j][k] === 0)) if (!ov[i].every((v, k) => v === -ov[j][k])) octa.push([...ov[i], ...ov[j]]);
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.getAttribute('position'), vs: THREE.Vector3[] = [];
  for (let i = 0; i < p.count; i++) {
    const q = new THREE.Vector3().fromBufferAttribute(p, i);
    if (!vs.some((w) => w.distanceTo(q) < 1e-4)) vs.push(q);
  }
  const e = Math.min(...vs.slice(1).map((w) => w.distanceTo(vs[0])));
  for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) if (vs[i].distanceTo(vs[j]) < e * 1.01) ico.push([...vs[i].toArray(), ...vs[j].toArray()]);
  return [cube, octa, ico];
})();
const solidTurn = new THREE.Euler(), solidQ = new THREE.Quaternion();
function scroller(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  // the comb goes on on the caps; the middle band is the scroller's
  v.groundSpare = false;
  v.groundWeight = 1;
  const s = song - 96, into = s - Math.floor(s);
  march = (Math.floor(song - 72) + smooth(Math.min(1, (song - Math.floor(song)) / 0.3))) * 0.5;
  v.groundSpeed = into < 0.3 ? 6.5 : 0;
  v.bar = 1 - 2 * ((song % 4) / 4);
  cInv.copy(h.group.matrixWorld).invert();
  // the scroller's front: the camera's side as it begins (96), in the world
  if (s < 0.05 || scrollFront.lengthSq() < 0.5) scrollFront.copy(camera.position).setY(0).normalize();
  // a column on each beat (in its first 0.3, stepping)
  scrollStep = Math.floor(s);
  const col = scrollStep;
  if (col !== scrollCol || dotBee.size === 0) {
    scrollCol = col;
    const want = new Set<number>();
    for (let c = 0; c < SCROLL_WINDOW; c++) {
      const tc = (col + c) % scrollCols.length, bits = scrollCols[tc];
      for (let y = 0; y < 7; y++) if (bits & (1 << y)) want.add(((col + c) << 3) | y);
    }
    for (const [key, bee] of dotBee) if (!want.has(key)) dotBee.delete(key), (beeDot[bee] = -1);
    const at = new THREE.Vector3(), p = new THREE.Vector3(), hd = new THREE.Vector3();
    for (const key of want) {
      if (dotBee.has(key)) continue;
      dotPlace(key, p, hd, R, song);
      let best = -1, bestDot = -2;
      for (let i = 0; i < h.count; i++) {
        if (beeDot[i] >= 0 || !onGround(i) || i === showA.bee) continue;
        const d = h.where(i, at).normalize().dot(p);
        if (d > bestDot) (bestDot = d), (best = i);
      }
      if (best >= 0) dotBee.set(key, best), (beeDot[best] = key);
    }
  }
  v.groundAt = (i, place, heading) => {
    if (beeDot[i] >= 0) return dotPlace(beeDot[i], place, heading, R, song);
    if (beeSlot[i] >= 0 && Math.abs(cells[slotCell[beeSlot[i]]].c.y) > 0.6) return ringPlace(slotCell[beeSlot[i]], slotIndex[beeSlot[i]], place, heading);
    return false;
  };
  // the air: a wire solid, tumbling an eighth of a turn a beat on two axes, its bees spread along its edges
  const which = s < 8 ? 0 : s < 16 ? 1 : 2, edges = SOLIDS[which], size = which === 0 ? 15 / Math.sqrt(3) : 15;
  solidQ.setFromEuler(solidTurn.set(song * 0.39, song * 0.27, 0));
  v.airLock = true;
  v.airWeight = Math.min(1, (song - 96) / 3);
  v.airAt = (i, place) => {
    const k = beeLid[i];
    if (k < 0) return false;
    const e = edges[k % edges.length], u = ((Math.floor(k / edges.length) * 0.618034) % 1);
    place.set(e[0] + (e[3] - e[0]) * u, e[1] + (e[4] - e[1]) * u, e[2] + (e[5] - e[2]) * u).multiplyScalar(size).applyQuaternion(solidQ);
    return !!place.applyMatrix4(cInv); // (the solid stands in the world, the ball turning inside it)
  };
}
/** a dot of the scroller: its place (ball frame) and the way it faces (along the band, as the text goes) */
function dotPlace(key: number, place: THREE.Vector3, heading: THREE.Vector3, R: number, song: number) {
  const col = key >> 3, y = key & 7;
  const s = song - 96, slide = Math.floor(s) + smooth(Math.min(1, (s - Math.floor(s)) / 0.3)); // (TICK: the text steps)
  const lon = ((col - slide - SCROLL_WINDOW / 2) * SCROLL_PITCH) / R, lat = ((3 - y) * SCROLL_PITCH * 0.85) / R;
  place.copy(scrollFront).applyAxisAngle(WORLD_UP, -lon);
  place.multiplyScalar(Math.cos(lat)).setY(Math.sin(lat)).normalize().applyMatrix4(cInv).normalize();
  heading.copy(scrollFront).applyAxisAngle(WORLD_UP, -lon + Math.PI / 2).transformDirection(cInv);
  return true;
}

// ---- 2. Comb: a honeycomb wrapped on the ball -------------------------------------------------------------------------
// Its cells at the 42 points of an icosphere (12 with five neighbours, 30 with six; six of these are on the axes, the
// holes in their middles). Each cell ringed by bees nose to tail, as many as fit; neighbours going round opposite ways,
// the five-sided ones twice as fast; from beat 72 they march (TICK: half a place in the first 0.3 of each beat, then
// standing). The bees on the ground are given their places from beat 48 (the nearest to each place), bending toward
// them, there by 78; the rest go into the holes. Over each cell, 6 cm out, a lid of 12 bees in the air that stays where
// it was as the ball turns: the lids slide over the cells.
type Cell = { c: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; n: number; way: number };
const cells: Cell[] = [];
let ringAngle = 0;
{
  const g = new THREE.IcosahedronGeometry(1, 1), pos = g.getAttribute('position'), seen = new Map<string, THREE.Vector3>();
  for (let i = 0; i < pos.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(pos, i).normalize();
    seen.set(p.toArray().map((x) => x.toFixed(4)).join(), p);
  }
  const pts = [...seen.values()];
  let a = 9;
  for (const p of pts) for (const q of pts) if (p !== q) a = Math.min(a, p.angleTo(q));
  ringAngle = a * 0.4;
  pts.forEach((c, i) => {
    const sides = pts.filter((q) => q !== c && c.angleTo(q) < a * 1.25).length;
    const u = new THREE.Vector3().crossVectors(c, Math.abs(c.y) < 0.9 ? WORLD_UP : new THREE.Vector3(1, 0, 0)).normalize();
    cells.push({ c, u, v: new THREE.Vector3().crossVectors(c, u), n: sides, way: (i % 2 ? 1 : -1) * (sides === 5 ? 2 : 1) });
  });
}
const slotCell: number[] = [], slotIndex: number[] = [], slotsOf: number[] = [];
let combReady = false, march = 0;
const beeSlot = new Int32Array(4096).fill(-1), beeLid = new Int32Array(4096).fill(-1);
const lidWorld: THREE.Vector3[] = [];
const cPlace = new THREE.Vector3(), cInv = new THREE.Matrix4();
function combSlots(R: number) {
  if (slotCell.length) return;
  cells.forEach((cell, ci) => {
    const n = Math.max(4, Math.floor((2 * Math.PI * R * Math.sin(ringAngle)) / 1.95));
    slotsOf[ci] = n;
    for (let j = 0; j < n; j++) slotCell.push(ci), slotIndex.push(j);
  });
}
/** a place on a cell's ring (ball frame), and the way along it, `march` places on */
function ringPlace(ci: number, j: number, place: THREE.Vector3, heading: THREE.Vector3) {
  const cell = cells[ci], n = slotsOf[ci], th = ((j + march * cell.way) / n) * Math.PI * 2;
  const cs = Math.cos(th), sn = Math.sin(th);
  place.copy(cell.u).multiplyScalar(cs).addScaledVector(cell.v, sn).multiplyScalar(Math.sin(ringAngle)).addScaledVector(cell.c, Math.cos(ringAngle)).normalize();
  heading.copy(cell.v).multiplyScalar(cs).addScaledVector(cell.u, -sn).multiplyScalar(Math.sign(cell.way));
  return true;
}
function comb(song: number) {
  const h = hive!, v = h.view, R = h.radius;
  if (song < 48) return;
  combSlots(R);
  if (!combReady) {
    // the places, to the bees on the ground nearest them; the lids, to the bees in the air
    combReady = true;
    beeSlot.fill(-1);
    beeLid.fill(-1);
    const free: number[] = [], at = new THREE.Vector3();
    for (let i = 0; i < h.count; i++) if (onGround(i) && i !== showA.bee && i !== showB.bee) free.push(i);
    const taken = new Uint8Array(h.count);
    for (let s = 0; s < slotCell.length; s++) {
      ringPlace(slotCell[s], slotIndex[s], cPlace, at);
      let best = -1, bestDot = -2;
      for (const i of free) {
        if (taken[i]) continue;
        const d = h.where(i, at).normalize().dot(cPlace);
        if (d > bestDot) (bestDot = d), (best = i);
      }
      if (best >= 0) (taken[best] = 1), (beeSlot[best] = s);
    }
    let k = 0;
    for (let i = 0; i < h.count; i++) if (h.info(i).air) beeLid[i] = k++;
    v.groundAt = (i, place, heading) => (beeSlot[i] < 0 ? false : ringPlace(slotCell[beeSlot[i]], slotIndex[beeSlot[i]], place, heading));
    v.airAt = (i, place) => {
      const k = beeLid[i];
      if (k < 0 || k >= cells.length * 12) return false;
      const c = k % cells.length, m = Math.floor(k / cells.length), a = (m / 12) * Math.PI * 2 + song * 0.2;
      place.copy(lidWorld[c]).applyMatrix4(cInv); // (the lid stays put in the world: brought into the ball's frame)
      const cell = cells[c], r = 1.4 * Math.sqrt((m + 0.5) / 12);
      return !!place.addScaledVector(cell.u, Math.cos(a) * r).addScaledVector(cell.v, Math.sin(a) * r);
    };
  }
  // the lids: where the cells were as the comb began (64), fixed in the world
  if (song >= 64 && !lidWorld.length) for (const cell of cells) lidWorld.push(cell.c.clone().multiplyScalar(R + 6).applyMatrix4(h.group.matrixWorld));
  cInv.copy(h.group.matrixWorld).invert();
  // how much they go to their places: bending from 48 (to 0.4 by 64), all of them there by 78
  v.groundWeight = song < 64 ? 0.4 * ((song - 48) / 16) : Math.min(1, 0.4 + 0.6 * ((song - 64) / 14));
  v.groundSpare = song >= 64;
  v.airLock = true;
  v.airWeight = song < 64 || !lidWorld.length ? 0 : Math.min(1, (song - 64) / 8);
  // TICK from 72: half a place on each beat, in its first 0.3
  const s = Math.max(0, song - 72), into = s - Math.floor(s);
  march = song < 72 ? 0 : (Math.floor(s) + smooth(Math.min(1, into / 0.3))) * 0.5;
  v.groundSpeed = song >= 72 && into < 0.3 ? 6.5 : 0;
  // BAR: from 64, a band of open wings sweeping pole to pole each bar
  v.bar = song >= 64 ? 1 - 2 * ((song % 4) / 4) : null;
}
function scripted(song: number): boolean {
  if (!hive || song >= 360) {
    fade.style.opacity = '0';
    if (hive) {
      const v = hive.view;
      (v.airShown = 1e9), (v.groundAt = null), (v.groundWeight = 0), (v.groundSpare = false), (v.airAt = null), (v.airWeight = 0), (v.airLock = false), (v.bar = null), (v.airTime = 1), (v.noLaunch = false);
      (lensOpen = 1), (ballTurn = 1);
      renderer.toneMappingExposure = BASE_EXPOSURE;
    }
    combReady = false;
    return false;
  }
  const R = hive.radius;
  // Bee A: chosen on the first beat, on the side the camera sees, and held there
  if (showA.bee < 0 || !onGround(showA.bee)) {
    showA.bee = pickBee();
    hive.hold(showA.bee);
  }
  // which segment, and how far into it
  const SEGS = [0, 32, 36, 48, 60, 64, 80, 88, 96, 112, 120, 128, 144, 152, 160, 168, 184, 192, 208, 220, 224, 240, 248, 256, 264, 274, 280, 286, 288, 304, 312, 320, 328, 360];
  let seg = 0;
  while (seg < SEGS.length - 2 && song >= SEGS[seg + 1]) seg++;
  const t0 = SEGS[seg], t1 = SEGS[seg + 1], into = song - t0, of = t1 - t0;
  if (seg !== segAt) {
    segAt = seg;
    segFrom.pos.copy(camera.position);
    segFrom.look.copy(choreLook);
    segFrom.up.copy(choreUp);
    if (seg === 2) {
      // the scan: from over bee A, on along the way she faces, a centimetre a beat (kept in the ball's frame)
      hive.where(showA.bee, segLocal.dir).normalize();
      segLocal.axis.crossVectors(segLocal.dir, hive.info(showA.bee).f).normalize();
    }
    if (seg === 6) {
      // the pull: out over the print, 20 degrees above the ball's middle; the way fixed in the world as it starts, so the
      // camera holds still after it while the ball turns
      segLocal.dir.set(0, Math.sin(0.35), Math.cos(0.35)).transformDirection(hive.group.matrixWorld);
    }
    if (seg === 8) segLocal.dir.copy(camera.position).normalize(); // (the globe: from where the camera is)
    if (seg === 20) burstBeat = -1;
    if (seg === 29 || seg === 31) {
      // back to bee A (if she is not on the ground now, another near where she was)
      if (showA.bee < 0 || !onGround(showA.bee)) showA.bee = pickBee();
      hive.hold(showA.bee);
      if (seg === 31) hive.view.airLock = false, hive.lift(showA.bee), hive.where(showA.bee, flyerWas).applyMatrix4(hive.group.matrixWorld);
    }
    if (seg === 21) {
      // the bee in the air to fly through to, and the way the camera comes at her
      showC.bee = pickFlyer();
      if (showC.bee >= 0) hive.where(showC.bee, sLook).applyMatrix4(hive.group.matrixWorld);
      fromC.copy(camera.position).sub(sLook).normalize();
    }
    if (seg === 10) {
      // bee C: one in the air on the camera's side, to lift off to
      showC.bee = pickFlyer();
      if (showC.bee >= 0) hive.where(showC.bee, flyerWas).applyMatrix4(hive.group.matrixWorld);
    }
    if (seg === 4) {
      // a bee at the lip of the +x hole, to stop in front of
      let best = -1, bestDot = -1;
      for (let i = 0; i < hive.count; i++) {
        if (i === showA.bee || !onGround(i)) continue;
        const d = hive.where(i, sB).normalize().x;
        if (d > bestDot) (bestDot = d), (best = i);
      }
      showB.bee = best;
      if (best >= 0) hive.hold(best);
    }
  }
  choreSlow = 1;
  hive.view.hideAir = song < 48;
  hive.view.airShown = song < 48 ? 0 : (song - 48) * 60; // (from beat 48 the bees in the air come in, sixty a beat)
  if (song < 96 || !combReady) comb(song);
  if (song >= 96 && song < 128) scroller(song);
  if (song >= 128 && song < 160) tunnel(song);
  if (song >= 160 && song < 192) flower(song);
  if (song >= 192 && song < 224) sevenCells(song);
  if (song >= 224 && song < 256) megaburst(song);
  if (song >= 256 && song < 288) twoPictures(song);
  if (song >= 288 && song < 320) wholeMachine(song);
  if (song >= 320) title(song);
  // KICK: on a part's first beat the light dips and comes back within the beat
  const kickAt = song >= 328 ? 328 : song >= 280 ? 280 : song >= 264 ? 264 : song >= 224 ? 224 : song >= 208 ? 208 : song >= 168 ? 168 : song >= 128 ? 128 : song >= 96 ? 96 : song >= 88 ? 88 : song >= 64 ? 64 : -1;
  renderer.toneMappingExposure = BASE_EXPOSURE * (kickAt >= 0 && song - kickAt < 1 ? 1 - 0.15 * (1 - (song - kickAt)) : 1);
  if (seg === 0) {
    // 0. Cold open: from white; a half turn round bee A, 1.8 cm over her back, looking down at her wing roots
    fade.style.opacity = String(Math.max(0, 1 - song / 4));
    if (song % 4 < 0.25) choreSlow = 0; // (the tell: on each bar's first beat everyone on the ground stops for a quarter beat)
    beeFrame(showA.bee);
    const a = Math.PI + (song / 32) * Math.PI;
    sPos.copy(sB).addScaledVector(sF, Math.cos(a) * 2.5).addScaledVector(sL, Math.sin(a) * 2.5).addScaledVector(sN, 1.8);
    sLook.copy(sB).addScaledVector(sN, 0.25);
    sUp.copy(sN);
  } else if (seg === 1) {
    // crane up over her head, looking on the way she faces
    beeFrame(showA.bee);
    const k = smooth(into / of);
    sPos.copy(sB).addScaledVector(sF, 1.2 * k).addScaledVector(sN, 1.8 + 1.2 * k);
    sLook.copy(sB).addScaledVector(sF, 3);
    sUp.copy(sN);
  } else if (seg === 2) {
    // the scan: 2.5 cm over the ground, a centimetre a beat, looking down ahead at the crowd
    const along = (1.2 + into) / R;
    sN.copy(segLocal.dir).applyAxisAngle(segLocal.axis, along);
    sPos.copy(sN).multiplyScalar(R + 2.5);
    sLook.copy(segLocal.dir).applyAxisAngle(segLocal.axis, along + 4 / R).multiplyScalar(R + 0.3);
    toWorld(sPos), toWorld(sLook);
    sUp.copy(sN).transformDirection(hive.group.matrixWorld);
  } else if (seg === 3) {
    // sideways past the +x hole, 3 cm off the ground, looking at the hole
    sN.set(1, 2.5 / R, (into - 6) / R).normalize();
    sPos.copy(sN).multiplyScalar(R + 3);
    sLook.set(R, 0, 0);
    toWorld(sPos), toWorld(sLook);
    sUp.copy(sN).transformDirection(hive.group.matrixWorld);
  } else if (seg === 4) {
    // stop in front of the face of a bee at the lip
    if (showB.bee >= 0) beeFrame(showB.bee);
    sPos.copy(sB).addScaledVector(sF, 2).addScaledVector(sN, 0.6);
    sLook.copy(sB).addScaledVector(sF, 0.55);
    sUp.copy(sN);
  } else if (seg === 5) {
    // 2. Comb: across the print, 3 cm over it, looking down ahead
    const lon = -0.45 + (into / of) * 0.9;
    sN.set(Math.sin(lon), 0.06, Math.cos(lon)).normalize();
    sPos.copy(sN).multiplyScalar(R + 3);
    sLook.set(Math.sin(lon + 0.3), 0, Math.cos(lon + 0.3)).multiplyScalar(R);
    toWorld(sPos), toWorld(sLook);
    sUp.copy(sN).transformDirection(hive.group.matrixWorld);
  } else if (seg <= 7) {
    // the pull: from 1.5 cm to 45 cm out, then (from 88) dead still while the ball turns and the comb marches
    const k = seg === 6 ? smooth(into / of) : 1;
    sPos.copy(segLocal.dir).multiplyScalar(R + 1.5 + 43.5 * k);
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
  } else if (seg === 8) {
    // 3. Scroller and vectors: round the globe a third of a turn at 40 cm, 5 degrees above the middle, so the text reads
    const a = smooth(into / of) * ((Math.PI * 2) / 3);
    sN.copy(segLocal.dir).setY(0).normalize().applyAxisAngle(WORLD_UP, a);
    sN.y = Math.sin(0.09);
    sPos.copy(sN.normalize()).multiplyScalar(40);
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
  } else if (seg === 9) {
    // down to the scroller, and along it 3 cm over the bees, as it goes
    sN.copy(scrollFront).applyAxisAngle(WORLD_UP, -0.35 + (into / of) * 0.35);
    sPos.copy(sN).multiplyScalar(R + 3);
    sLook.copy(sN).applyAxisAngle(WORLD_UP, 0.35).multiplyScalar(R);
    sUp.copy(sN);
  } else if (seg === 11) {
    // 4. Tunnel: chase bee C down the middle of the tunnel, 4 cm behind her
    tunnelCentre(song, sLook, sN);
    sPos.copy(sLook).addScaledVector(sN, -4);
    sUp.copy(WORLD_UP);
  } else if (seg === 12) {
    // bullet time: the air all but still, half a turn round C at 3 cm
    tunnelCentre(song, sLook, sN);
    const a = smooth(into / of) * Math.PI, side = sB.crossVectors(WORLD_UP, sN).normalize();
    sPos.copy(sLook).addScaledVector(sN, -Math.cos(a) * 3).addScaledVector(side, Math.sin(a) * 3).addScaledVector(WORLD_UP, 0.6);
    sUp.copy(WORLD_UP);
  } else if (seg === 13) {
    // burst 1: a place on every beat, 2 cm from a bee, in the air and on the ground in turn; the last over the top hole
    const b = Math.floor(into), q = smooth(Math.min(1, (into - b) / 0.35));
    if (b !== burstBeat) {
      burstBeat = b;
      burstFrom.copy(camera.position);
      burstLookFrom.copy(choreLook);
      burstBee = b === 7 ? -1 : b % 2 ? pickBee() : pickFlyer();
    }
    if (burstBee >= 0) {
      hive.where(burstBee, burstAt).applyMatrix4(hive.group.matrixWorld);
      sN.copy(burstAt).normalize();
      burstTo.copy(burstAt).addScaledVector(sN, 1.4).addScaledVector(sB.copy(camera.position).sub(burstAt).setLength(1), 1.4);
    } else {
      burstAt.set(0, R, 0).applyMatrix4(hive.group.matrixWorld);
      burstTo.copy(burstAt).addScaledVector(sN.copy(burstAt).normalize(), 2);
      sN.copy(burstAt).normalize();
    }
    sPos.lerpVectors(burstFrom, burstTo, q);
    sLook.lerpVectors(burstLookFrom, burstAt, q);
    sUp.copy(sN);
  } else if (seg >= 14 && seg <= 16) {
    // 5. Sunflower and Gyroscope: straight up over the top hole to 60 cm, the picture turning a quarter, then dead still
    // looking down (168 to 184); then down a quarter arc to the ball's middle plane, 70 cm out
    const up = seg === 14 ? smooth(into / of) : 1, down = seg === 16 ? smooth(into / of) : 0;
    const h = R + 2 + (60 - 2) * up, a = (Math.PI / 2) * up;
    if (seg === 16) {
      const th = down * (Math.PI / 2), out = h + (70 - h) * down;
      sPos.set(Math.sin(th) * out, Math.cos(th) * out, 0).applyAxisAngle(WORLD_UP, flowerFace);
      sUp.set(Math.sin(a), 0, Math.cos(a)).applyAxisAngle(WORLD_UP, flowerFace).lerp(WORLD_UP, down).normalize();
    } else {
      sPos.set(0, h, 0.001);
      sUp.set(Math.sin(a), 0, Math.cos(a)).applyAxisAngle(WORLD_UP, flowerFace);
    }
    sLook.set(0, 0, 0);
  } else if (seg >= 17 && seg <= 19) {
    // 6. Seven cells: a 60 degree arc at 70 cm onto station S1 (square on to the print), there dead still (208 to 220),
    // then trucking 25 cm right, the flower shearing back into spokes
    station(sPos, sLook, sUp, sB, sF);
    if (seg === 17) {
      const a = (-Math.PI / 3) * (1 - smooth(into / of));
      sPos.applyAxisAngle(WORLD_UP, a);
    } else if (seg === 19) {
      const k = smooth(into / of);
      sPos.addScaledVector(sB, 25 * k);
      sLook.addScaledVector(sB, 25 * k);
    }
  } else if (seg === 20) {
    // 7. Megaburst: four bars, each two close places on bees (a beat each, 1.5 to 2 cm, quick) and one wide, 40 cm,
    // held two beats
    const b = Math.floor(into), q = smooth(Math.min(1, (into - b) / 0.35)), wide = b % 4 >= 2;
    if (b !== burstBeat) {
      burstBeat = b;
      burstFrom.copy(camera.position);
      burstLookFrom.copy(choreLook);
      burstBee = wide ? -1 : b % 2 ? pickBee() : pickFlyer();
    }
    if (wide) {
      burstAt.set(0, 0, 0);
      burstTo.copy(camera.position).normalize().applyAxisAngle(WORLD_UP, 0.6 * (b % 8 < 4 ? 1 : -1)).setY(0.25).normalize().multiplyScalar(40);
      if (b % 4 === 3) burstTo.copy(burstFrom); // (held)
    } else if (burstBee >= 0) {
      hive.where(burstBee, burstAt).applyMatrix4(hive.group.matrixWorld);
      sN.copy(burstAt).normalize();
      burstTo.copy(burstAt).addScaledVector(sN, 1.2).addScaledVector(sB.copy(camera.position).sub(burstAt).setLength(1), 1.2);
    }
    sPos.lerpVectors(burstFrom, burstTo, q);
    sLook.lerpVectors(burstLookFrom, burstAt, q);
    sUp.copy(wide ? WORLD_UP : sN.copy(burstAt).normalize());
  } else if (seg === 21) {
    // through the frozen swarm, from 40 cm to 3 cm from one bee in the air, half way round her
    if (showC.bee >= 0) hive.where(showC.bee, sLook).applyMatrix4(hive.group.matrixWorld);
    const k = smooth(into / of), dist = 40 + (3 - 40) * k;
    sPos.copy(fromC).applyAxisAngle(WORLD_UP, Math.PI * k).multiplyScalar(dist).add(sLook);
    sUp.copy(WORLD_UP);
  } else if (seg === 22) {
    // out round the globe to 50 cm
    const k = smooth(into / of);
    sPos.copy(segFrom.pos).normalize().applyAxisAngle(WORLD_UP, 0.8 * k).multiplyScalar(segFrom.pos.length() + (50 - segFrom.pos.length()) * k);
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
  } else if (seg >= 23 && seg <= 26) {
    // 8. Two pictures: in from 50 cm onto S2a (264, held to 274), a quarter turn round at 80 cm onto S2b (280, held to 286)
    stations();
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
    if (seg === 23) {
      const k = smooth(into / of);
      sPos.copy(S2a).normalize().applyAxisAngle(WORLD_UP, -0.8 * (1 - k)).multiplyScalar(50 + 30 * k);
    } else if (seg === 24) sPos.copy(S2a);
    else if (seg === 25) sPos.copy(S2a).applyAxisAngle(WORLD_UP, (Math.PI / 2) * smooth(into / of));
    else sPos.copy(S2b);
  } else if (seg === 27) {
    // burst 3: a dive between the numerals to 3 cm over the print
    stations();
    sLook.copy(S2b).setLength(R);
    sPos.copy(S2b).setLength(R + 3);
    sUp.copy(WORLD_UP);
  } else if (seg === 28) {
    // 9. The whole machine: the longest move, a rising spiral half a turn, from 3 cm out to 55 cm
    const k = smooth(into / of), out = 3 + 52 * k;
    sPos.copy(segFrom.pos).setY(0).normalize().applyAxisAngle(WORLD_UP, Math.PI * k).multiplyScalar(R + out);
    sPos.y = Math.sin(0.6 * k) * (R + out);
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
  } else if (seg === 29 || seg === 30) {
    // down to bee A, then a quarter turn round her 1.8 cm over her shoulders: the circle closed
    beeFrame(showA.bee);
    const a = Math.PI + (seg === 30 ? (into / of) * (Math.PI / 2) : 0);
    sPos.copy(sB).addScaledVector(sF, Math.cos(a) * 2.5).addScaledVector(sL, Math.sin(a) * 2.5).addScaledVector(sN, 1.8);
    sLook.copy(sB).addScaledVector(sN, 0.25);
    sUp.copy(sN);
  } else if (seg === 31) {
    // 10. CODEVEMBER 2026: bee A takes off, the camera after her 4 beats, then backing off to station S3 by 328
    hive.where(showA.bee, sLook).applyMatrix4(hive.group.matrixWorld);
    if (sLook.distanceToSquared(flyerWas) > 1e-6) flyerWay.subVectors(sLook, flyerWas).normalize();
    flyerWas.copy(sLook);
    sB.copy(sLook).addScaledVector(flyerWay, -4).addScaledVector(sN.copy(sLook).normalize(), 1.2);
    station3(sF);
    const k = smooth(THREE.MathUtils.clamp((into - 3) / 5, 0, 1));
    sPos.lerpVectors(sB, sF, k);
    sLook.lerp(sN.set(0, 0, 0), k);
    sUp.copy(WORLD_UP);
  } else if (seg === 32) {
    // dead still at S3 to the end (a lens zoom of 5 per cent is all that moves)
    station3(sPos);
    sLook.set(0, 0, 0);
    sUp.copy(WORLD_UP);
  } else {
    // lift off to bee C in the air, 4 cm behind her
    if (showC.bee >= 0) {
      hive.where(showC.bee, sLook).applyMatrix4(hive.group.matrixWorld);
      if (sLook.distanceToSquared(flyerWas) > 1e-6) flyerWay.subVectors(sLook, flyerWas).normalize();
      flyerWas.copy(sLook);
      sPos.copy(sLook).addScaledVector(flyerWay, -4).addScaledVector(sN.copy(sLook).normalize(), 1.2);
      sUp.copy(sN);
    }
  }
  // eased in from where the camera was, over the segment's first beat (the cold open's first segment: none to ease from)
  const w = seg === 0 && song < 1 ? 1 : smooth(Math.min(1, into / 1));
  camera.position.lerpVectors(segFrom.pos, sPos, w);
  choreLook.lerpVectors(segFrom.look, sLook, w);
  choreUp.lerpVectors(segFrom.up, sUp, w).normalize();
  // sharp on what it looks at; looking at the ball's middle, on the near side of it, the bees there
  choreFocus = camera.position.distanceTo(choreLook) - (choreLook.lengthSq() < 1e-6 ? R + 0.5 : 0);
  if (seg >= 14 && seg <= 16) choreFocus = camera.position.length() - 15; // (the sunflower and the rings: sharp on the figure in the air)
  choreOn = true;
  return true;
}

// a window can change its size without saying so (a phone's tab coming to the front): the canvas itself is watched
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);

// for looking at it from a hidden tab, where frames barely tick: step and draw by hand
if (import.meta.env.DEV) {
  if (query.has('perf')) void import('./perf').then((m) => m.perf()); // (?perf: what each part costs, on the device)
  Object.assign(window, {
    bee: {
      pose,
      run(seconds: number, dt = 1 / 60) {
        for (let t = 0; t < seconds; t += dt) hive ? hive.step(dt) : step(dt);
        if (!hive) detail();
        draw();
        tally();
      },
      set(w: Weights) {
        mark('manual');
        for (const n of names) now[n] = goal[n] = w[n] ?? 0;
        step(0);
        draw();
      },
      names: () => names,
      /** what the anatomy card says with the pointer at (x, y) of the window */
      name(x: number, y: number) {
        nameAt(x, y);
        anatomy();
        return card.hidden ? '' : card.querySelector('b')!.textContent;
      },
      pause,
      /** ms for one step of the hive's own doings, nothing drawn */
      think(n = 100) {
        const t0 = performance.now();
        for (let i = 0; i < n; i++) hive?.step(1 / 60);
        return (performance.now() - t0) / n;
      },
      /** how many bees are heroes now (the nearest, with hair) */
      heroes: () => heroes.size,
      gpu: () => ({ ...gpuMs }), // (?gpu: the chip's ms a stage, as last read)
      tune, // (the post chain's settings, live)
      /** draw at so many pixels to a pixel (not kept); what it was */
      scale(dpr: number) {
        const was = dprCap;
        dprCap = dpr;
        resize();
        return was;
      },
      field: () => field, // (the field, when made: g)
      overlaps: () => hive?.overlaps(),
      lens: () => void (lensClock = lensNext), // (a bee onto the lens now)
      order: () => hive && !demo && flashOrder(), // (a moment of order, 5 s from now)
      opening: () => ({ openOn, openFirst, first: hive && openFirst >= 0 ? { ...hive.info(openFirst), at: hive.where(openFirst, new THREE.Vector3()).toArray() } : null }), // (where the opening is)
      hive: () => hive,
      cam: () => [...camera.position.toArray(), riding ? 1 : 0], // (where the camera is, and whether it rides)
      shown: () => { // (a bee in the air drawn near the middle of the picture: css px, for a tap)
        const box = canvas.getBoundingClientRect(), v = new THREE.Vector3();
        for (let i = 0; i < hive!.count; i++) {
          if (hive!.lofi(i) || hive!.info(i).air !== 1) continue;
          toWorld(hive!.where(i, v)).project(camera);
          const px = (v.x * 0.5 + 0.5) * box.width, py = (0.5 - v.y * 0.5) * box.height;
          if (Math.hypot(px - box.width / 2, py - box.height / 2) < box.height * 0.4 && tapBee(px, py, box.width, box.height) === i) return [px, py, i];
        }
        return null;
      },
      tapping: () => ({ scanning, riding, rider, rideUntil }),
      hovering: () => notes?.hovering() ?? -1, // (the bee the field notes have under the pointer)
      notesDebug: () => notes?.debug(),
      riderOff: () => (hive && rider >= 0 ? toWorld(hive.where(rider, new THREE.Vector3())).distanceTo(camera.position) : -1), // (cm from the bee it rides)
      /** how many hairs, how many tufts, in how many meshes */
      hairs: () => {
        const count = (tuft: boolean) =>
          hairs.filter((h) => h.mesh.userData.tuft === tuft).reduce((n, h) => n + h.mesh.geometry.getAttribute('position').count / 8, 0);
        return [count(false), count(true), hairs.length];
      },
      /** look from `eye` at `at`, both [x, y, z] */
      view(eye: number[], at: number[]) {
        camera.position.fromArray(eye);
        controls.target.fromArray(at);
        controls.update();
        detail();
        draw();
      },
      /** ms a frame, over so many frames drawn and waited for (a hidden tab's own frames say nothing) */
      bench(n = 30) {
        const gl = renderer.getContext(), px = new Uint8Array(4), t0 = performance.now();
        for (let i = 0; i < n; i++) {
          if (!paused) hive ? hive.step(1 / 60) : step(1 / 60); // paused: what drawing alone costs
          draw();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        return { ms: (performance.now() - t0) / n, calls: drew.calls, triangles: drew.tris };
      },
      /** hold the body at one level (0 whole to 3 speck; nothing: as the size says), and say how much of the
       * picture is not paper, as a list of 0s and 1s a row, to hold one level's outline against another's */
      level(n = -1, step = 4) {
        held = n;
        drawn.px = 0;
        detail();
        draw();
        const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const rows: string[] = [];
        for (let y = 0; y < h; y += step) {
          let row = '';
          for (let x = 0; x < w; x += step) {
            const i = (y * w + x) * 4;
            row += Math.abs(px[i] - 232) + Math.abs(px[i + 1] - 227) + Math.abs(px[i + 2] - 214) > 40 ? '1' : '0';
          }
          rows.push(row);
        }
        return rows;
      },
      /** the level of detail as if a cm of bee were `px` pixels (nothing: as it is); says what is drawn */
      lod(px?: number) {
        forced = px;
        detail();
        draw();
        tally();
        return { ...drawn, shells: shells?.visible ? shells.count : 0, tris: drew.tris, calls: drew.calls };
      },
    },
  });
}
