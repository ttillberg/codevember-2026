// The flower lab (?flowers): the meadow alone, to look at and set by hand. Three views: the sphere (the meadow round a
// hive, with nothing in the middle), the row (the species side by side) and one (the species picked, turning).
// The panel: a seed (where the patches fall, as the page draws them with ?flowerseed=), a species to set (how its
// flowers sit, its colours, and a slider per choice; drawn again at random, or back as it was), the layout of the
// patches, and: copy it as JSON, or keep it for the page (in dev the hive's meadow is then this one, until forgotten).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeFlowers, FLOWER_LOD, MEADOW, flowerTime, flowerPaper, buildSpecies, randomSpecies, meadowSpecies, complete, flowerMaterial, seeded, KNOWN, FORMS, RANGES, LAYOUT, SAVED, SAVED_V, type Species, type Saved } from './flowers';

const query = new URLSearchParams(location.search);
const R = 10, RADIUS = MEADOW * R; // (the meadow round the hive's ball, as on the page)
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0xe6e6e3); // (a little grey: a white flower shows)
flowerPaper.value.set(0xe6e6e3); // (and a stem fades into it at its root)
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
sun.position.set(2, 4, 3);
const fill = new THREE.DirectionalLight(0xfff6e8, 0.7);
fill.position.set(-3, 1.5, 2.5);
scene.add(sun, fill);
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 1000); // (the hive's lens, 45 mm)
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.minDistance = 0.5;
if (import.meta.env.DEV) Object.assign(window, { __lab: { camera, controls } }); // (to put the camera from a script: a close look at a flower)

// ---- what is set
type Mode = 'sphere' | 'row' | 'one';
let saved: Saved | undefined;
try { saved = JSON.parse(localStorage.getItem(SAVED) ?? 'null') ?? undefined; } catch { /* none */ }
if (saved?.v !== SAVED_V) saved = undefined; // (kept with other species: not these)
let seed = saved?.seed ?? (Number(query.get('flowerseed')) || 7);
const species: Species[] = saved?.species.map(complete) ?? meadowSpecies();
const layout = { ...LAYOUT, ...saved?.layout };
let mode: Mode = (query.get('flowers') as Mode) || 'sphere';
if (!['sphere', 'row', 'one'].includes(mode)) mode = 'sphere';
let pick = 0, solo = false; // (the species set, and whether it is alone: picking one isolates it, `all` shows them all)

// ---- the scene, made again whenever something is set
const material = flowerMaterial();
let content = new THREE.Group();
let lod: ReturnType<typeof makeFlowers>['lod'] | undefined; // (the sphere's plants, whole or fewer triangles by how big)
if (query.has('flowerlod')) FLOWER_LOD.px = Number(query.get('flowerlod'));
const FAR = query.has('far'); // (?far: the row and the one in their far detail, as the meadow draws them far off)
const SPACING = 9;
function rebuild() {
  scene.remove(content);
  content.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
  content = new THREE.Group();
  lod = undefined;
  if (mode === 'sphere') {
    const made = makeFlowers(RADIUS, seeded(seed), species, layout), meadow = made.group;
    if (solo) meadow.children.forEach((m) => (m.visible = m.userData.kind === pick)); // (two meshes a species, whole and far)
    content.add(meadow);
    lod = made.lod;
  } else if (mode === 'row' && solo) content.add(new THREE.Mesh(buildSpecies(species[pick], FAR).geometry, material));
  else if (mode === 'row') {
    species.forEach((sp, i) => {
      const m = new THREE.Mesh(buildSpecies(sp, FAR).geometry, material);
      m.position.x = (i - (species.length - 1) / 2) * SPACING;
      content.add(m);
      if (i === pick) {
        const mark = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.5, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1c1c1c }));
        mark.position.copy(m.position);
        content.add(mark);
      }
    });
  } else content.add(new THREE.Mesh(buildSpecies(species[pick], FAR).geometry, material));
  scene.add(content);
}
function frame() {
  // where the camera starts for a view
  if (mode === 'sphere') camera.position.set(0, 18, 46), controls.target.set(0, 0, 0); // (as far out as the hive's camera goes)
  else if (mode === 'row' && !solo) camera.position.set(species.length * 1.1, 10, species.length * 8.6), controls.target.set(species.length * 1.1, 6, 0); // (the row a little left: the panel is on the right)
  else {
    const h = species[pick].height, far = h * 1.4 + 8;
    camera.position.set(0, h * 1.5, far), controls.target.set(0, h * 0.8, 0); // (a little from above: into the flower)
  }
  controls.update();
}
let later = 0;
const soon = () => { if (!later) later = requestAnimationFrame(() => { later = 0; rebuild(); }); };

// ---- the panel
const el = document.createElement('div');
el.className = 'bench flowers';
document.body.append(el);
const row = (...kids: HTMLElement[]) => { const d = document.createElement('div'); d.className = 'poses'; d.append(...kids); return d; };
const button = (text: string, onclick: () => void, on = false) => {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = onclick;
  b.classList.toggle('on', on);
  return b;
};
const heading = (text: string) => { const h = document.createElement('div'); h.className = 'head'; h.textContent = text; return h; };
function slider(name: string, value: number, lo: number, hi: number, step: number, set: (v: number) => void) {
  const label = document.createElement('label'), span = document.createElement('span'), input = document.createElement('input');
  const say = () => (span.textContent = `${name} ${step >= 1 ? value : value.toFixed(2)}`);
  say();
  Object.assign(input, { type: 'range', min: String(lo), max: String(hi), step: String(step), value: String(value) });
  input.oninput = () => { value = Number(input.value); say(); set(value); soon(); };
  label.append(span, input);
  return label;
}
function colour(name: string, value: string, set: (v: string) => void) {
  const label = document.createElement('label'), span = document.createElement('span'), input = document.createElement('input');
  span.textContent = name;
  Object.assign(input, { type: 'color', value });
  input.oninput = () => { set(input.value); soon(); panel(); };
  label.append(span, input);
  return label;
}
function keep(on: boolean) {
  try {
    if (on) localStorage.setItem(SAVED, JSON.stringify({ v: SAVED_V, seed, species, layout } satisfies Saved));
    else localStorage.removeItem(SAVED);
  } catch { /* storage off */ }
  panel();
}
function panel() {
  el.replaceChildren();
  const views: [Mode, string][] = [['sphere', 'sphere'], ['row', 'row'], ['one', 'one']];
  el.append(row(...views.map(([m, t]) => button(t, () => { mode = m; rebuild(); frame(); panel(); }, mode === m))));
  // the seed: the species and the patches
  const seedIn = document.createElement('input');
  Object.assign(seedIn, { type: 'number', value: String(seed), min: '1' });
  seedIn.style.width = '72px';
  seedIn.onchange = () => { seed = Math.max(1, Number(seedIn.value) || 1); rebuild(); panel(); };
  el.append(row(heading('seed'), seedIn, button('new', () => { seed = 1 + Math.floor(Math.random() * 99999); rebuild(); panel(); })));
  // the species: one to set
  el.append(row(button('all', () => { solo = false; rebuild(); frame(); panel(); }, !solo), ...species.map((sp, i) => {
    const b = button(String(i + 1), () => { pick = i; solo = true; rebuild(); if (mode !== 'sphere') frame(); panel(); }, solo && i === pick);
    b.title = sp.name ?? '';
    b.style.borderColor = sp.petal;
    b.style.boxShadow = `inset 0 -4px 0 ${sp.petal}`;
    return b;
  })));
  const sp = species[pick];
  const known = Object.values(KNOWN)[pick];
  el.append(row(heading(`${pick + 1} ${sp.name ?? ''}`),
    button('reroll', () => { species[pick] = randomSpecies(Math.random, sp); rebuild(); panel(); }),
    ...(known ? [button('reset', () => { species[pick] = { ...known }; rebuild(); panel(); })] : [])));
  el.append(row(...FORMS.map((f) => button(f, () => { sp.form = f; rebuild(); panel(); }, sp.form === f))));
  el.append(
    colour('petal', sp.petal, (v) => (sp.petal = v)), colour('petal base', sp.base, (v) => (sp.base = v)), colour('inner rings', sp.inner, (v) => (sp.inner = v)),
    colour('middle', sp.middle, (v) => (sp.middle = v)), colour('stem', sp.green, (v) => (sp.green = v)),
  );
  for (const [k, [lo, hi, step]] of Object.entries(RANGES) as [keyof typeof RANGES, [number, number, number?]][]) {
    const span = hi - lo, pad = step ? 0 : span * 0.5; // (the sliders go a little past what is drawn)
    el.append(slider(k, sp[k], Math.min(step ? lo : lo - pad, sp[k]), step ? Math.max(hi + 1, k === 'count' ? 32 : 0, sp[k]) : Math.max(hi + pad, sp[k] * 1.25), step ?? span / 200, (v) => (sp[k] = v)));
  }
  // the layout of the patches (the sphere)
  el.append(heading('patches'));
  el.append(
    slider('patches', layout.patches, 1, 140, 1, (v) => (layout.patches = v)),
    slider('fewest', layout.few, 1, 40, 1, (v) => (layout.few = Math.min(v, layout.many))),
    slider('most', layout.many, 1, 60, 1, (v) => (layout.many = Math.max(v, layout.few))),
    slider('spread', layout.spread, 0.02, 0.8, 0.01, (v) => (layout.spread = v)),
    slider('mix', layout.mix, 0, 1, 0.01, (v) => (layout.mix = v)),
    slider('stems', layout.stems, 0.5, 3, 0.05, (v) => (layout.stems = v)),
    slider('turf', layout.turf, 0, 3, 0.05, (v) => (layout.turf = v)),
    slider('lawn', layout.lawn, 0, 1, 1, (v) => (layout.lawn = v)),
  );
  // out
  let kept = false;
  try { kept = !!localStorage.getItem(SAVED); } catch { /* storage off */ }
  el.append(row(
    // (the one alone: only it; all: everything, the seed and the layout too)
    button(solo ? `copy json ${pick + 1}` : 'copy all json', () => void navigator.clipboard?.writeText(JSON.stringify(solo ? species[pick] : { seed, species, layout }, null, 2))),
    button(kept ? 'kept for the hive' : 'keep for the hive', () => keep(true), kept),
    ...(kept ? [button('forget', () => keep(false))] : []),
  ));
  el.append(row(button('to the hive', () => (location.search = ''))));
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
rebuild();
frame();
panel();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  flowerTime.value = performance.now() / 1000; // (the wind)
  const dt = clock.getDelta();
  if (mode === 'one') content.rotation.y += dt * 0.3; // (turning, slowly)
  controls.update();
  lod?.(camera, renderer.domElement.height, performance.now() / 1000);
  renderer.render(scene, camera);
});
