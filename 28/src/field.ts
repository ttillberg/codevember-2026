// The field: the meadow unwrapped. The same species in the same patches, laid flat on the ground instead of round a
// sphere, a tile of it drawn again and again round the camera (the shader puts each plant in the copy nearest it), so
// it never ends; far off it fades into the paper. In a scene of its own, under a sun of its own (no hive, no room).
// The ground under it is not flat: low waves cross it. The camera flies through it on its own, fast, at the flowers'
// heads, over the waves, weaving left and right, banking into its turns; a stem in its way parts for it as it comes,
// and specks rush by. A hand steers: drag (or the arrows) turns it and takes it up
// or down, the wheel too; let go and it wanders on from there.
import * as THREE from 'three';
import { makeFlowers, seeded, flowerCam, flowerCamWay, complete, fieldGround, LAYOUT, type Species, type Saved } from './flowers';

/** cm: the tile (it comes round again after so much); how high over the ground (least, at first, most: the tallest
 * stems are some 40); how fast, cm a second; radians a second it wanders at most, and how fast that changes; how
 * much the height breathes (a share of it); the look: how far ahead (cm), and how far down there (a share of the
 * height), and how much of the ground's waves there it looks up and down with (a bee's nod, the rest it holds level);
 * radians of bank to a radian a second of turn; cm of shake, slow and quick (the speed in it); the hops, the whole body
 * up over a flower and down, still looking ahead (cm, how often); the swoops, long and slow, up and down as a ride's
 * curves, looking where it goes (cm, how often); the lens (degrees: wide, for the speed); the sky, a pale blue (the
 * paper in the field: what is far off fades into it, a haze) */
export const FIELD = { tile: 600, low: 2, start: 22, most: 120, speed: 110, wander: 0.4, rate: 0.21, breathe: 0.25, ahead: 60, down: 0.4, nod: 0.45, bank: 0.45, shake: [0.25, 0.06], hop: [3.5, 2.4], swoop: [11, 0.42], fov: 62, sky: '#b8d8f4' };

/** a hand's shake, -1 to 1, at time t, rate f and phase k: sums of sines at frequencies that do not meet, never twice the same */
/** the grass the field is sown in, all over it between the patches: a tuft of blades (a few cm across, a hand tall),
 * so many to the tile (none in the meadow round the hive: the bees' sphere is flowers) */
const GRASS = complete({
  name: 'grass', form: 'grass', common: 0, leads: 0, florets: 12, reach: 1.6, green: '#557a32', petal: '#557a32', middle: '#557a32',
  height: 7, bend: 0.28, curl: 0.25, thick: 0.05, leaves: 0, leafLen: 1, leafW: 0.16,
  disc: 0.1, dome: 0.5, rings: 0, count: 0, len: 0.5, wide: 0.5, widest: 1, point: 0.5, rise: 0, hollow: 0.3,
});
const GRASS_TUFTS = 16000;
/** a tuft's own green, times the grass's: as it is, olive, blue-green, a little dry and straw-coloured, deep in shade */
const GRASS_TINTS = [[1, 1, 1], [1.08, 1, 0.72], [0.82, 0.95, 1], [1.25, 1.12, 0.7], [0.72, 0.8, 0.74]].map(([r, g, b]) => new THREE.Color(r, g, b));

/** the specks that rush by, for the speed, as a racing game's speed lines are: made in a tube round the camera's way
 * ahead (none in the middle of the picture, where the eye is), streaks stretched along their way past the camera, soft
 * (bright at the head, fading down the tail and across), fading in as they come out of the distance and out just
 * before they reach the lens (no pop at either end). So many; cm a second faster than the camera, at it (least, most);
 * cm ahead they are made (least, most); the tube, cm off the camera's way (least, most); a streak as long as its way
 * past the camera over so many s, never longer than so many cm; cm wide (least, most); how strong (least, most); the
 * share of the way in from where they are made they fade in over, and cm from the lens they are gone by */
const SPECKS = { count: 170, faster: [180, 380], ahead: [30, 160], tube: [10, 55], shutter: 0.012, longest: 12, wide: [0.06, 0.15], strong: [0.35, 0.85], fadeIn: 0.3, near: 7 };
const SPECK_COLOURS = ['#fff6d8', '#ffe9a0', '#ffffff', '#f3e3b8', '#e8f0c8'].map((c) => new THREE.Color(c));

/** the specks: pollen and bits of seed fluff (see SPECKS), a quad each, along -y from its head, turned about its way to face the camera */
function makeSpecks() {
  const geometry = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0); // (uv y: 1 at the head, 0 at the tail)
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(SPECKS.count), 1);
  geometry.setAttribute('aFade', fade);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `attribute float aFade;
varying vec2 vUv;
varying float vFade;
varying vec3 vCol;
void main() {
  vUv = uv;
  vFade = aFade;
#ifdef USE_INSTANCING_COLOR
  vCol = instanceColor;
#else
  vCol = vec3(1.0);
#endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `varying vec2 vUv;
varying float vFade;
varying vec3 vCol;
void main() {
  float across = abs(vUv.x * 2.0 - 1.0);
  float a = vFade * pow(clamp(vUv.y, 0.0, 1.0), 1.8) * max(1.0 - across * across, 0.0); // (bright at the head, down the tail to nothing, soft at the sides; clamped, as pow of a hair under 0 is NaN, a black dot after the post)
  gl_FragColor = vec4(vCol, a);
}`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, SPECKS.count);
  mesh.frustumCulled = false;
  mesh.name = 'specks';
  const at = Array.from({ length: SPECKS.count }, () => new THREE.Vector3()), go = Array.from({ length: SPECKS.count }, () => new THREE.Vector3());
  const wide = new Float32Array(SPECKS.count), strong = new Float32Array(SPECKS.count);
  const m = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3(), rel = new THREE.Vector3();
  const r = (a: number[]) => a[0] + Math.random() * (a[1] - a[0]);
  for (let i = 0; i < SPECKS.count; i++) mesh.setColorAt(i, SPECK_COLOURS[i % SPECK_COLOURS.length]);
  let started = false;
  /** speck i made again ahead of the camera at `cam` going `way` (anywhere from near to far the first time) */
  const make = (i: number, cam: THREE.Vector3, way: THREE.Vector3, first: boolean) => {
    ax.set(-way.z, 0, way.x); // (across)
    const ahead = first ? r(SPECKS.ahead) : SPECKS.ahead[1] * (0.85 + 0.15 * Math.random());
    // in the tube round the camera's way: as many at any distance out (by area), any way round
    const [r0, r1] = SPECKS.tube, out = Math.sqrt(r0 * r0 + Math.random() * (r1 * r1 - r0 * r0)), round = Math.random() * Math.PI * 2;
    at[i].copy(cam).addScaledVector(way, ahead).addScaledVector(ax, Math.cos(round) * out);
    at[i].y += Math.sin(round) * out;
    at[i].y = Math.max(at[i].y, fieldGround(at[i].x, at[i].z) + 1); // (not under the ground)
    // at the camera, faster than it goes, a little this way and that
    go[i].copy(way).multiplyScalar(-r(SPECKS.faster)).addScaledVector(ax, (Math.random() - 0.5) * 40);
    go[i].y += (Math.random() - 0.5) * 20;
    wide[i] = r(SPECKS.wide);
    strong[i] = r(SPECKS.strong);
    mesh.setColorAt(i, SPECK_COLOURS[Math.floor(Math.random() * SPECK_COLOURS.length)]);
  };
  /** on by dt s, the camera at `cam` going `way` at `speed` cm a second */
  const update = (dt: number, cam: THREE.Vector3, way: THREE.Vector3, speed: number) => {
    if (!started) {
      for (let i = 0; i < SPECKS.count; i++) make(i, cam, way, true);
      started = true;
    }
    const far = SPECKS.ahead[1];
    for (let i = 0; i < SPECKS.count; i++) {
      at[i].addScaledVector(go[i], dt);
      rel.subVectors(at[i], cam);
      let ahead = rel.dot(way);
      if (ahead < -4 || rel.lengthSq() > 220 * 220) make(i, cam, way, false), rel.subVectors(at[i], cam), (ahead = rel.dot(way)); // (by, or lost: ahead again)
      // in out of the distance, out before the lens
      fade.setX(i, strong[i] * (1 - THREE.MathUtils.smoothstep(ahead, far * (1 - SPECKS.fadeIn), far)) * THREE.MathUtils.smoothstep(rel.length(), SPECKS.near * 0.4, SPECKS.near));
      // the streak: its way past the camera, over the shutter, no longer than the longest
      ay.copy(go[i]).addScaledVector(way, -speed);
      const len = Math.min(SPECKS.longest, ay.length() * SPECKS.shutter);
      ay.normalize();
      ax.crossVectors(ay, rel).normalize();
      az.crossVectors(ax, ay);
      m.makeBasis(ax.multiplyScalar(wide[i]), ay.multiplyScalar(len), az).setPosition(at[i]);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    fade.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  return { mesh, update };
}

export const wobble = (t: number, f: number, k: number) => Math.sin(t * f + k) * 0.6 + Math.sin(t * f * 2.17 + k * 3.1) * 0.4;

export function makeField(environment: THREE.Texture | null, radius: number, species: Species[], seed: number, layout?: Saved['layout']) {
  const scene = new THREE.Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.4;
  // daylight: a sun high and to one side, and a soft fill from the other
  const sun = new THREE.DirectionalLight(0xfff1d8, 1.35);
  sun.position.set(3, 6, 2);
  const fill = new THREE.DirectionalLight(0xe8f0ff, 0.5);
  fill.position.set(-3, 2, -2);
  scene.add(sun, fill);
  // as many patches to the tile as the sphere has to its face, so the field is as thick as the meadow
  const base = { ...LAYOUT, ...layout }, sphere = 4 * Math.PI * radius * radius;
  // (the grass first: a species drawn by how common it is never comes out as it, none, not even at the end of a sum)
  const flowers = makeFlowers(radius, seeded(seed), [GRASS, ...species], { ...base, patches: Math.round((base.patches * FIELD.tile * FIELD.tile) / sphere) }, FIELD.tile, { kind: 0, count: GRASS_TUFTS, tints: GRASS_TINTS });
  scene.add(flowers.group);
  const specks = makeSpecks();
  scene.add(specks.mesh);

  // where it is (x, z, from the field's start), which way it heads (radians, from -z), how high (cm); the hand's
  // part in the turn and the height, easing out once it lets go
  let x = 0, z = 0, yaw = 0, height = FIELD.start, t = 0, turnNow = 0, roll = 0, handTurn = 0, handRise = 0;
  const keys = new Set<string>();
  const at = new THREE.Vector3(), look = new THREE.Vector3(), fwd = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let dragging = false, lastX = 0, lastY = 0;
  const on = { value: false };

  const hand = (canvas: HTMLElement) => {
    canvas.addEventListener('pointerdown', (e) => {
      if (!on.value) return;
      dragging = true;
      (lastX = e.clientX), (lastY = e.clientY);
    });
    window.addEventListener('pointerup', () => (dragging = false));
    window.addEventListener('pointermove', (e) => {
      if (!on.value || !dragging) return;
      const w = canvas.clientWidth || 1;
      handTurn -= ((e.clientX - lastX) / w) * 2.2; // (radians a second, a drag across the picture: a brisk turn)
      handRise -= ((e.clientY - lastY) / w) * 60; // (cm, a drag down the picture: down near the heads)
      (lastX = e.clientX), (lastY = e.clientY);
    });
    canvas.addEventListener('wheel', (e) => {
      if (!on.value) return;
      e.preventDefault();
      handRise += e.deltaY * 0.03;
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (on.value && e.code.startsWith('Arrow') && !(e.target instanceof HTMLInputElement)) keys.add(e.code), e.preventDefault();
    });
    window.addEventListener('keyup', (e) => keys.delete(e.code));
  };

  /** on by dt s (held: not on, the wind still), the camera put where it is now */
  function fly(camera: THREE.PerspectiveCamera, dt: number, held: boolean) {
    if (held) dt = 0;
    t += dt;
    // the arrows: a turn while held, up and down
    if (keys.has('ArrowLeft')) handTurn += 1.6 * dt;
    if (keys.has('ArrowRight')) handTurn -= 1.6 * dt;
    if (keys.has('ArrowUp')) handRise += 18 * dt;
    if (keys.has('ArrowDown')) handRise -= 18 * dt;
    // the wander: a slow turn this way and that, never twice the same, and the hand's turn on top, easing out
    const turn = FIELD.wander * wobble(t, FIELD.rate, 1.7) + handTurn;
    handTurn *= Math.exp(-dt * (dragging || keys.size ? 0.6 : 1.4));
    turnNow += (turn - turnNow) * (1 - Math.exp(-dt * 2));
    yaw += turnNow * dt;
    fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    x += fwd.x * FIELD.speed * dt;
    z += fwd.z * FIELD.speed * dt;
    // the height: the hand's, and breathing about it, a little lower and higher
    height = THREE.MathUtils.clamp(height + handRise * Math.min(1, dt * 3), FIELD.low, FIELD.most);
    handRise *= Math.exp(-dt * 3);
    const h = Math.max(FIELD.low, height * (1 + FIELD.breathe * wobble(t, 0.09, 4.1)));
    // the hops: a bump now and then, of any size (the tops of a wobble, squared), the body and the look together
    const hop = FIELD.hop[0] * Math.max(0, wobble(t, FIELD.hop[1], 0.3)) ** 2;
    // the swoops: here, and where it will be by the time it gets to where it looks (so it looks into them)
    const swoop = (when: number) => FIELD.swoop[0] * wobble(when, FIELD.swoop[1], 2.6);
    const ground = fieldGround(x, z);
    at.set(x, Math.max(FIELD.low, h + swoop(t)) + hop + ground, z); // (over the ground's waves)
    // the bank into the turn, and a hand's shake
    roll += (THREE.MathUtils.clamp(-turnNow * FIELD.bank, -0.35, 0.35) - roll) * (1 - Math.exp(-dt * 2));
    camera.position.copy(at);
    camera.position.y += FIELD.shake[0] * wobble(t, 0.8, 2.3) + FIELD.shake[1] * wobble(t, 11, 0.4);
    look.copy(at).addScaledVector(fwd, FIELD.ahead);
    look.y = THREE.MathUtils.lerp(ground, fieldGround(look.x, look.z), FIELD.nod) + Math.max(FIELD.low, h + swoop(t + FIELD.ahead / FIELD.speed)) * (1 - FIELD.down) + hop + 0.12 * wobble(t, 0.6, 5.1);
    camera.up.copy(up);
    camera.lookAt(look);
    camera.rotateZ(roll + 0.02 * wobble(t, 0.5, 0.9));
    camera.up.set(0, 1, 0);
    // the plants out of its way, in the field's frame (it is at the scene's origin)
    flowerCam.value.copy(camera.position);
    flowerCamWay.value.copy(fwd); // (and the stems part for it, ahead)
    specks.update(dt, camera.position, fwd, FIELD.speed);
    return camera.position.distanceTo(look); // (sharp there)
  }
  return { scene, flowers, on, hand, fly };
}
