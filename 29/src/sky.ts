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
layout(location = 1) out vec4 outGroup;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // the dark under the grass, as the clear colour was (0x4b5236)
  vec3 ground = vec3(0.294, 0.322, 0.212);
  // the sky: no marks, smudged. A pale turquoise worked wet into cream, the cream in long smears dragged one
  // way, a deeper blue where it is thin, whiter and warmer down toward the trees (the skies of the late
  // canvases, laid in flat and rubbed)
  vec2 q = d.xz / (h + 0.3);
  // dragged: the noise drawn out along one way, and pushed about by a slower noise, as a rag would
  vec2 warp = texture(uNoise, q * 0.021 + 0.7).rg - 0.5;
  vec2 s = vec2(q.x * 0.32, q.y) + warp * 2.2;
  float smear = texture(uNoise, s * 0.05).r * 0.55 + texture(uNoise, s * 0.13 + 0.4).g * 0.3 + texture(uNoise, s * 0.31 + 0.1).r * 0.15;
  float thin = texture(uNoise, s * 0.034 + 0.25).g;
  vec3 cream = vec3(0.94, 0.91, 0.79), aqua = vec3(0.71, 0.85, 0.85), blue = vec3(0.55, 0.76, 0.84);
  vec3 sky = mix(aqua, blue, smoothstep(0.45, 0.75, thin) * smoothstep(0.1, 0.6, h));
  sky = mix(sky, cream, smoothstep(0.42, 0.72, smear) * 0.85);
  sky = mix(sky, cream, (1.0 - smoothstep(0.0, 0.4, h)) * 0.55);
  // and rubbed: a fine mottle in it, lighter and darker, as the canvas's weave catches the paint
  float rub = texture(uNoise, s * 0.9 + 0.33).r * 0.6 + texture(uNoise, q * 2.3).g * 0.4;
  sky *= 0.95 + 0.1 * rub;
  // below the eye's level the dark of the ground, the sky down to the line between trees
  vec3 col = mix(ground, sky, smoothstep(-0.03, 0.05, h));
  outColor = vec4(col, 1.0);
  outGroup = vec4(0.0);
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
 */
/**
 * `group`: the water's group (garden.ts), which the bed is of in the frame kept: the water's reflections look
 * through the frame before for what is not water, and the bed read as nothing there was taken for the sky, so
 * that the water reflected the bed's dark, and it blinked as you moved (smudge.ts, stroke.vert.glsl reflection).
 */
export function createWaterBed(noise: THREE.Texture, [x0, x1, z0, z1]: number[], wet: (x: number, z: number) => boolean, group: number) {
  // where the water is, as a mask of 25 cm cells: read smoothly, its edge is the shore's curve, not the cells
  const CELL = 0.25, w = Math.ceil((x1 - x0) / CELL), h = Math.ceil((z1 - z0) / CELL);
  const data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = wet(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL) ? 255 : 0;
  const mask = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  mask.magFilter = mask.minFilter = THREE.LinearFilter;
  mask.unpackAlignment = 1; // (a row of it is any number of bytes)
  mask.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(w * CELL, h * CELL);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(x0 + (w * CELL) / 2, -0.02, z0 + (h * CELL) / 2);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uNoise: { value: noise }, uMask: { value: mask }, uBox: { value: new THREE.Vector4(x0, z0, w * CELL, h * CELL) }, uGroup: { value: group } },
    side: THREE.DoubleSide,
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
      uniform float uGroup;
      in vec3 vWorld;
      in float vDepth;
      layout(location = 0) out vec4 outColor;
      layout(location = 1) out vec4 outGroup;
      void main() {
        // (where he stood is land, and his own water is painted from his canvas: none of it there)
        if (texture(uMask, (vWorld.xz - uBox.xy) / uBox.zw).r < 0.5) discard;
        vec2 w = vWorld.xz;
        float k = texture(uNoise, w * 0.031).r * 0.6 + texture(uNoise, w * 0.09 + 0.4).g * 0.4;
        vec3 deep = vec3(0.13, 0.19, 0.12), green = vec3(0.24, 0.34, 0.22), teal = vec3(0.18, 0.3, 0.27);
        vec3 c = mix(deep, mix(green, teal, smoothstep(0.4, 0.7, texture(uNoise, w * 0.05 + 0.7).b)), smoothstep(0.3, 0.75, k));
        outColor = vec4(c, 1.0);
        outGroup = vec4(uGroup, vDepth, 0.0, 0.0); // (of the water, at its distance: not the sky)
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1;
  return mesh;
}
