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
  // white low down, light blue overhead, and soft clouds dragged across it
  vec2 q = d.xz / (h + 0.35);
  float cloud = texture(uNoise, q * 0.06).r * 0.6 + texture(uNoise, q * 0.17 + 0.3).g * 0.4;
  vec3 white = vec3(0.93, 0.93, 0.89), blue = vec3(0.67, 0.79, 0.9);
  vec3 sky = mix(white, blue, smoothstep(0.05, 0.75, h));
  sky = mix(sky, white, smoothstep(0.5, 0.8, cloud) * 0.7);
  // round the eye's level it is still the dark under the trees: no light holes in a hedge
  vec3 col = mix(ground, sky, smoothstep(0.02, 0.3, h));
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
