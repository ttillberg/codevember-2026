import * as THREE from 'three';

// What shows between the strokes. The garden is laid in strokes with gaps between them, and up toward the
// sky the strokes are big and few: what came through was the dark of the ground everywhere, the clear colour,
// and over the trees and the arches it read as holes. Behind everything now: the dark of the ground below
// the eye, and above it white going light blue the higher you look, with a little cloud in it. Drawn first,
// at the far end of the depth, and it is nothing of the garden for the smudge pass (smudge.ts), which fills
// the gaps between strokes from the paint round them where most round them is paint.

const vertexShader = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww; // at the far end of the depth, whatever the camera's far plane
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D uNoise;
in vec3 vDir;
layout(location = 0) out vec4 outColor;
// the noise of the sky worked out here, not read from the noise texture: overhead the sky is read so slowly
// that its 64 texels showed, as squares and then as rings round the zenith. Gradient noise, 0…1; a channel
// is the same noise somewhere else.
vec2 grad(vec2 i) {
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453) * 6.2831853;
  return vec2(cos(a), sin(a));
}
float gnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = mix(mix(dot(grad(i), f), dot(grad(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
                mix(dot(grad(i + vec2(0, 1)), f - vec2(0, 1)), dot(grad(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
  return 0.5 + n * 0.85;
}
// (at the scale the texture had, 64 texels to 1; only the channels read are worked out)
float texR(vec2 p) { return gnoise(p * 64.0); }
float texG(vec2 p) { return gnoise(p * 64.0 + vec2(31.7, 17.3)); }
layout(location = 1) out vec4 outGroup;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // the dark under the grass, as the clear colour was (0x4b5236)
  vec3 ground = vec3(0.294, 0.322, 0.212);
  outGroup = vec4(0.0);
  // (below the line between trees only the ground: none of the sky's noise worked out for it)
  if (h <= -0.03) { outColor = vec4(ground, 1.0); return; }
  // the sky: no marks, smudged. A pale turquoise worked wet into cream, the cream in long smears dragged one
  // way, a deeper blue where it is thin, whiter and warmer down toward the trees (the skies of the late
  // canvases, laid in flat and rubbed)
  vec2 q = d.xz / (h + 0.3);
  // dragged: the noise drawn out along one way, and pushed about by a slower noise, as a rag would
  vec2 warp = vec2(texR(q * 0.021 + 0.7), texG(q * 0.021 + 0.7)) - 0.5;
  // (dragged across the low sky; overhead, where the drag would close into rings round the zenith, every way)
  vec2 s = vec2(q.x * mix(0.32, 1.0, smoothstep(0.45, 0.85, h)), q.y) + warp * 0.9;
  // (each finer layer turned against the last, so nothing lines up with the texture's grid)
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float smear = texR(s * 0.05) * 0.55 + texG(turn * s * 0.13 + 0.4) * 0.3 + texR(turn * turn * s * 0.31 + 0.1) * 0.15;
  float thin = texG(s * 0.034 + 0.25);
  vec3 cream = vec3(0.94, 0.91, 0.79), aqua = vec3(0.71, 0.85, 0.85), blue = vec3(0.55, 0.76, 0.84);
  vec3 sky = mix(aqua, blue, smoothstep(0.45, 0.75, thin) * smoothstep(0.1, 0.6, h));
  sky = mix(sky, cream, smoothstep(0.38, 0.8, smear) * 0.75);
  sky = mix(sky, cream, (1.0 - smoothstep(0.0, 0.4, h)) * 0.55);
  // and rubbed: a fine mottle in it, lighter and darker, as the canvas's weave catches the paint
  float rub = texR(s * 0.9 + 0.33) * 0.6 + texG(q * 2.3) * 0.4;
  sky *= 0.95 + 0.1 * rub;
  // below the eye's level the dark of the ground, the sky down to the line between trees
  vec3 col = mix(ground, sky, smoothstep(-0.03, 0.05, h));
  outColor = vec4(col, 1.0);
}`;

export function createSky(noise: THREE.Texture) {
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: { uNoise: { value: noise } },
    side: THREE.BackSide,
    // at the far end of the depth, and tested against it: where the opening back into the room is (its lid
    // writes depth, main.ts), the room shows, not the sky
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return mesh;
}

/**
 * The bed of the water round the east of the pond (garden.ts, east, and the bay that joins it to his): what
 * shows between its strokes. The
 * strokes on the water lie flat, and seen along it from your height even many leave it bare; there it was
 * the dark of the ground. Now it is the deep green of the water, a little lighter out in the middle, under
 * the strokes, and nothing of the garden for the smudge pass.
 *
 * `group`: the water's group (garden.ts), which the bed is of in the frame kept: the water's reflections look
 * through the frame before for what is not water, and the bed read as nothing there was taken for the sky, so
 * that the water reflected the bed's dark, and it blinked as you moved (smudge.ts, stroke.vert.glsl reflection).
 */
export function createWaterBed(noise: THREE.Texture, bounds: number[], wet: (x: number, z: number) => boolean, group: number) {
  return createBed(noise, bounds, (x, z) => (wet(x, z) ? 1 : 0), group, -0.02, /* glsl */ `
        float k = texture(uNoise, w * 0.031).r * 0.6 + texture(uNoise, w * 0.09 + 0.4).g * 0.4;
        vec3 deep = vec3(0.13, 0.19, 0.12), green = vec3(0.24, 0.34, 0.22), teal = vec3(0.18, 0.3, 0.27);
        vec3 c = mix(deep, mix(green, teal, smoothstep(0.4, 0.7, texture(uNoise, w * 0.05 + 0.7).b)), smoothstep(0.3, 0.75, k));`);
}

const SAND = /* glsl */ `
        // rubbed in, as with a rag: broad and soft, pushed about a little by a slower noise
        vec2 s = w + (texture(uNoise, w * 0.03 + 0.2).rg - 0.5) * 1.2;
        float k = texture(uNoise, s * 0.07).r * 0.65 + texture(uNoise, s * 0.19 + 0.4).g * 0.35;
        float sun = smoothstep(0.4, 0.7, texture(uNoise, w * 0.045 + 0.55).b);
        vec3 shade = vec3(0.55, 0.5, 0.4), sand = vec3(0.74, 0.67, 0.52), light = vec3(0.86, 0.8, 0.65), warm = vec3(0.72, 0.58, 0.42);
        vec3 c = mix(shade, sand, smoothstep(0.2, 0.75, k));
        c = mix(c, light, sun * 0.7);
        c = mix(c, warm, smoothstep(0.45, 0.8, texture(uNoise, s * 0.11 + 0.8).g) * 0.35);
        // the gravel in it: a fine grain, a little lighter and darker
        c *= 1.0 + (texture(uNoise, w * 2.3).r - 0.5) * 0.1;
        // out to its edges it goes into the earth and the grass, which is laid over it
        vec3 earth = vec3(0.36, 0.38, 0.24);
        c = mix(earth, c, smoothstep(0.5, 0.8, edge));`;

/**
 * The paths round the water, and the one under the trees up from the bridge to the fence: no marks, sand and
 * fine gravel smudged together, pale where the sun is on it, warmer and darker toward its edges, where the
 * grass laid over them takes it. Of the banks for the smudge pass, so the grass is worked into it.
 */
export function createPathBed(noise: THREE.Texture, bounds: number[], on: (x: number, z: number) => number, group: number) {
  return createBed(noise, bounds, on, group, 0.005, SAND, 0.5);
}

function createBed(noise: THREE.Texture, [x0, x1, z0, z1]: number[], wet: (x: number, z: number) => number, group: number, y: number, paint: string, fray = 0, order = -1) {
  // where the water is, as a mask of 25 cm cells: read smoothly, its edge is the shore's curve, not the cells
  const CELL = 0.25, w = Math.ceil((x1 - x0) / CELL), h = Math.ceil((z1 - z0) / CELL);
  const data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = Math.round(255 * Math.min(1, Math.max(0, wet(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL))));
  const mask = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  mask.magFilter = mask.minFilter = THREE.LinearFilter;
  mask.unpackAlignment = 1; // (a row of it is any number of bytes)
  mask.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(w * CELL, h * CELL);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(x0 + (w * CELL) / 2, y, z0 + (h * CELL) / 2);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uNoise: { value: noise }, uMask: { value: mask }, uBox: { value: new THREE.Vector4(x0, z0, w * CELL, h * CELL) }, uGroup: { value: group }, uFray: { value: fray } },
    side: THREE.DoubleSide,
    // drawn first, and leaving no depth: every stroke lies on it, however flat and however far. (It wrote its
    // depth a few centimetres under the flat marks of the water, and far off the two fought, the dark of the
    // bed coming through them: the water blinked black.)
    depthWrite: false,
    vertexShader: /* glsl */ `
      out vec3 vWorld;
      out float vDepth;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 v = viewMatrix * vec4(vWorld, 1.0);
        vDepth = -v.z;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uNoise, uMask;
      uniform vec4 uBox;
      uniform float uGroup, uFray;
      in vec3 vWorld;
      in float vDepth;
      layout(location = 0) out vec4 outColor;
      layout(location = 1) out vec4 outGroup;
      void main() {
        // (where he stood is land, and his own water is painted from his canvas: none of it there)
        float edge = texture(uMask, (vWorld.xz - uBox.xy) / uBox.zw).r;
        vec2 w = vWorld.xz;
        // (a ragged edge: it frays where the mask runs out)
        if (edge < 0.5 - uFray * (texture(uNoise, w * 0.8).g - 0.5)) discard;
` + paint + `
        outColor = vec4(c, 1.0);
        outGroup = vec4(uGroup, vDepth, 0.0, 0.0); // (of the water or the banks, at its distance: not the sky)
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  return mesh;
}

const GROUND = /* glsl */ `
        vec2 s = w + (texture(uNoise, w * 0.03 + 0.2).rg - 0.5) * 1.5;
        float k = texture(uNoise, s * 0.06).r * 0.6 + texture(uNoise, s * 0.17 + 0.4).g * 0.4;
        vec3 c = mix(vec3(0.24, 0.28, 0.16), vec3(0.4, 0.44, 0.24), smoothstep(0.25, 0.75, k));
        c = mix(c, vec3(0.38, 0.3, 0.2), smoothstep(0.55, 0.85, texture(uNoise, s * 0.09 + 0.7).b) * 0.5);
        c *= 1.0 + (texture(uNoise, w * 2.1).r - 0.5) * 0.1;`;

/** The ground of the water garden's land (garden.ts, gardenGround): the worn green of the Clos's, under all. */
export function createGroundBed(noise: THREE.Texture, bounds: number[], on: Mask, group: number) {
  return createBed(noise, bounds, on, group, 0.003, GROUND, 0.3, -5);
}

/**
 * The ground of the Clos Normand, and of the road between the two gardens (garden.ts, CLOS): no marks, beds
 * of colour rubbed in, as the paths are, under the plants, the trees and the houses laid on them in marks.
 * In order, each over the last: the ground everywhere, a worn green with the earth in it; the lawns, a
 * fresher green; the earth of the flower beds, dark; the paths and the road, sand.
 */
export function createClosBeds(noise: THREE.Texture, bounds: number[], m: { ground: Mask; lawn: Mask; earth: Mask; path: Mask }, group: number) {
  const g = new THREE.Group();
  g.add(createBed(noise, bounds, m.ground, group, 0.004, GROUND, 0.3, -4));
  g.add(createBed(noise, bounds, m.lawn, group, 0.004, /* glsl */ `
        vec2 s = w + (texture(uNoise, w * 0.035 + 0.6).rg - 0.5) * 1.2;
        float k = texture(uNoise, s * 0.08).r * 0.6 + texture(uNoise, s * 0.21 + 0.4).g * 0.4;
        float sun = smoothstep(0.4, 0.7, texture(uNoise, w * 0.04 + 0.15).b);
        vec3 c = mix(vec3(0.27, 0.37, 0.18), vec3(0.45, 0.55, 0.26), smoothstep(0.2, 0.8, k));
        c = mix(c, vec3(0.6, 0.65, 0.33), sun * 0.55);
        c *= 1.0 + (texture(uNoise, w * 2.7).g - 0.5) * 0.12;`, 0.4, -3));
  g.add(createBed(noise, bounds, m.earth, group, 0.004, /* glsl */ `
        vec2 s = w + (texture(uNoise, w * 0.05 + 0.3).rg - 0.5) * 0.8;
        float k = texture(uNoise, s * 0.15).r * 0.6 + texture(uNoise, s * 0.4 + 0.4).g * 0.4;
        vec3 c = mix(vec3(0.2, 0.15, 0.13), vec3(0.36, 0.27, 0.2), smoothstep(0.2, 0.8, k));
        c = mix(c, vec3(0.26, 0.3, 0.17), smoothstep(0.6, 0.85, texture(uNoise, s * 0.11 + 0.8).g) * 0.6);
        c *= 1.0 + (texture(uNoise, w * 2.5).b - 0.5) * 0.12;`, 0.4, -2));
  g.add(createBed(noise, bounds, m.path, group, 0.004, SAND, 0.5, -1));
  return g;
}
type Mask = (x: number, z: number) => number;
