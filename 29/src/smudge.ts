import * as THREE from 'three';

// The smudge: wet into wet. Strokes of one thing (the water, the bridge, the willow, a bush: GROUP in
// garden.ts) are worked into each other, and not into the thing beside them. One pass over the frame: each
// pixel takes in its neighbours within a disc a few centimetres across in the garden, whatever the
// distance, so a thing is as smudged from across the pond as from up close. A neighbour counts only if it
// is paint of the same thing and about as far off (the far side of a bush is not worked into the near).
//
// The garden is drawn into two targets at once (stroke.frag.glsl): the colour, and the thing and its
// distance. The room writes nothing there, and is left as it is.

const vertexShader = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const fragmentShader = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uGroup;   // x the thing (0: none), y metres from the eye
uniform vec2 uTexel;
uniform float uFocal;       // pixels for a metre seen a metre off
uniform float uRadius;      // metres, in the garden
uniform float uAmount;
uniform float uFill;        // the ground between strokes filled from the paint round it (0 or 1)
uniform float uTol;         // how far off a neighbour may be and still count, as a part of the distance
uniform float uBump;        // how much the relief of the paint catches the light, after it is worked together
uniform float uLumps;       // how much the lumps on top of it all catch it (stroke.frag.glsl), late: apart from the bump
in vec2 vUv;
out vec4 outColor;
// eight taps in a disc, turned a different way at every pixel
const vec2 DISC[8] = vec2[](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893));
void main() {
  vec3 c0 = texture(uColor, vUv).rgb;
  vec4 g0 = texture(uGroup, vUv);
  float a = 6.2831 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
  if (uAmount <= 0.0) { outColor = vec4(c0, 1.0); return; }
  if (g0.x < 0.5) {
    if (uFill < 0.5) { outColor = vec4(c0, 1.0); return; }
    // the ground between strokes: where most round it is paint, the paint is worked over it too
    vec3 sum = vec3(0.0);
    float n = 0.0;
    for (int i = 0; i < 8; i++) {
      vec2 uv = vUv + turn * DISC[i] * 2.5 * uTexel;
      float paint = step(0.5, texture(uGroup, uv).x);
      sum += texture(uColor, uv).rgb * paint;
      n += paint;
    }
    outColor = vec4(n >= 5.0 ? mix(c0, sum / n, uAmount) : c0, 1.0);
    return;
  }
  float r = min(uRadius * uFocal / max(g0.y, 0.05), 24.0);
  vec3 sum = c0;
  float weight = 1.0;
  for (int i = 0; i < 8; i++) {
    if (r < 0.75) break; // far off the disc is under a pixel: nothing to work together, the relief still lit
    vec2 uv = vUv + turn * DISC[i] * r * uTexel;
    vec4 g = texture(uGroup, uv);
    float same = (1.0 - step(0.5, abs(g.x - g0.x))) * (1.0 - smoothstep(0.4 * uTol * g0.y, uTol * g0.y + 0.1, abs(g.y - g0.y)));
    sum += texture(uColor, uv).rgb * same;
    weight += same;
  }
  vec3 c = mix(c0, sum / weight, uAmount);
  // The relief of the paint (stroke.frag.glsl writes its height), lit again after the smudge has worked the
  // colour together: so the paint is soft and the marks still stand up. Neighbours of another thing are
  // taken as level (an edge between two things is not a ridge). The light from the upper left.
  vec2 t = uTexel;
  vec4 gx0 = texture(uGroup, vUv - vec2(t.x, 0.0)), gx1 = texture(uGroup, vUv + vec2(t.x, 0.0));
  vec4 gy0 = texture(uGroup, vUv - vec2(0.0, t.y)), gy1 = texture(uGroup, vUv + vec2(0.0, t.y));
  // the relief of each thing's marks (neighbours of another thing taken as level), with its own strength
  float hx0 = abs(gx0.x - g0.x) < 0.5 ? gx0.z : g0.z, hx1 = abs(gx1.x - g0.x) < 0.5 ? gx1.z : g0.z;
  float hy0 = abs(gy0.x - g0.x) < 0.5 ? gy0.z : g0.z, hy1 = abs(gy1.x - g0.x) < 0.5 ? gy1.z : g0.z;
  vec2 marks = vec2(hx1 - hx0, hy1 - hy0) * 0.5;
  // and the lumps on top of it all, with theirs: they go over the edges between things, as the paint was
  // laid over them, so they count everywhere
  // (a neighbour with no paint, the ground between strokes, is level: its channels hold the clear colour)
  float lx0 = gx0.x > 0.5 ? gx0.w : g0.w, lx1 = gx1.x > 0.5 ? gx1.w : g0.w;
  float ly0 = gy0.x > 0.5 ? gy0.w : g0.w, ly1 = gy1.x > 0.5 ? gy1.w : g0.w;
  vec2 lumps = vec2(lx1 - lx0, ly1 - ly0) * 0.5;
  // the light from the upper left: a slope facing it is one rising away from it, so the sign is turned
  // (the normal of a height field leans against its slope)
  const vec2 LIGHT = vec2(-0.55, 0.83);
  float lit = clamp(-(dot(marks, LIGHT) * uBump + dot(lumps, LIGHT) * uLumps), -0.45, 0.45);
  c *= 1.0 + lit;
  c += max(lit, 0.0) * 0.12;                                // a little sheen on the tops
  outColor = vec4(c, 1.0);
}`;

export function createSmudge(renderer: THREE.WebGLRenderer) {
  // with samples, because the strokes are cut with alpha to coverage; half floats for the distance
  const target = new THREE.WebGLRenderTarget(4, 4, { count: 2, samples: 4, type: THREE.HalfFloatType });
  for (const t of target.textures) t.generateMipmaps = false;
  target.textures[0].type = THREE.UnsignedByteType; // the colour needs no more than eight bits
  const uniforms = {
    uColor: { value: target.textures[0] },
    uGroup: { value: target.textures[1] },
    uTexel: { value: new THREE.Vector2() },
    uFocal: { value: 1 },
    uRadius: { value: 0.05 },
    uAmount: { value: 1 },
    uFill: { value: 1 },
    uTol: { value: 0.5 },
    uBump: { value: 0.4 }, // (at the house: the stroke shader makes the marks' relief 1.4 round the pond)
    uLumps: { value: 10 }, // (set by eye at the house in ?debug)
  };
  const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.Camera();

  return {
    target,
    uniforms,
    setSize(w: number, h: number) {
      target.setSize(w, h);
      uniforms.uTexel.value.set(1 / w, 1 / h);
    },
    /** From the target to `out` (the screen, or the lens): `radius` metres in the garden, `fov` the camera's. */
    run(out: THREE.WebGLRenderTarget | null, radius: number, amount: number, fov: number) {
      uniforms.uRadius.value = radius;
      uniforms.uAmount.value = amount;
      uniforms.uFocal.value = target.height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
      renderer.setRenderTarget(out);
      renderer.render(scene, camera);
    },
  };
}
