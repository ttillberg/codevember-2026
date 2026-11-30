import * as THREE from 'three';

// The lens: what he saw, as against what he painted. The strokes are the painting; this is the eye, and
// it is kept apart from them: one pass over the finished frame.
//
// A cataract does three things (Marmor 2006 simulated two of them, blur and a yellow-brown filter):
// - it scatters. Light from every point is thrown wide over the retina: a veil that lifts the darks and
//   drowns contrast long before any edge is lost. Here: the frame mixed with a very wide blur of itself.
// - it blurs. Here: the frame mixed with a narrow blur of itself, then more and more of the wide one.
//   A sharp core with wide skirts, not a camera out of focus.
// - it yellows, then browns: the lens absorbs the short end of the spectrum. Here: a multiply.
//
// The two blurs are a dual Kawase chain (Bjørge 2015): halve the picture a few times with a five-tap
// filter, double it back with an eight-tap one. Cheap: everything after the first halving is small.

const vertexShader = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// values are kept as square roots between passes: light adds up as light, and eight bits are enough
const head = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
vec3 get(vec2 uv) { vec3 c = texture(uSrc, uv).rgb; return c * c; }`;

const down = /* glsl */ `${head}
void main() {
  vec2 o = uTexel;
  vec3 c = get(vUv) * 4.0 + get(vUv + o) + get(vUv - o) + get(vUv + vec2(o.x, -o.y)) + get(vUv - vec2(o.x, -o.y));
  outColor = vec4(sqrt(c / 8.0), 1.0);
}`;

const up = /* glsl */ `${head}
void main() {
  vec2 o = uTexel * 0.5;
  vec3 c = get(vUv + vec2(-2.0 * o.x, 0.0)) + get(vUv + vec2(2.0 * o.x, 0.0)) + get(vUv + vec2(0.0, 2.0 * o.y)) + get(vUv + vec2(0.0, -2.0 * o.y))
         + 2.0 * (get(vUv + vec2(-o.x, o.y)) + get(vUv + o) + get(vUv + vec2(o.x, -o.y)) + get(vUv - o));
  outColor = vec4(sqrt(c / 12.0), 1.0);
}`;

const see = /* glsl */ `
uniform sampler2D uSrc;
uniform sampler2D uNear;   // the narrow blur
uniform sampler2D uWide;   // the wide one
uniform float uSoft;       // how much of the narrow blur
uniform float uVeil;       // how much of the wide
uniform float uGrey;       // colour lost to the scatter
uniform vec3 uTint;        // what the lens lets through
in vec2 vUv;
out vec4 outColor;
vec3 get(sampler2D t) { vec3 c = texture(t, vUv).rgb; return c * c; }
void main() {
  vec3 c = mix(get(uSrc), get(uNear), uSoft);
  c = mix(c, get(uWide), uVeil);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))), uGrey);
  c *= uTint;
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(sqrt(c) + (grain - 0.5) / 255.0, 1.0);
}`;

export function createLens(renderer: THREE.WebGLRenderer) {
  // the frame itself. Drawn into by the smudge pass, one quad over it: no samples, no depth. Only when the
  // garden is drawn straight into it (?dry) does it need samples (the strokes are cut with alpha to
  // coverage) and depth: a second one, for that. Three makes a target on the GPU only once it is drawn into,
  // so the one not used costs nothing.
  const plain = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  const sampled = new THREE.WebGLRenderTarget(4, 4, { samples: 4 });
  for (const t of [plain, sampled]) t.texture.generateMipmaps = false;
  let frame = plain;
  const small = () => {
    const t = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false });
    t.texture.generateMipmaps = false;
    return t;
  };
  // halves, and the two ways back up: near stops at a quarter, wide goes down to a thirty-second
  const half = small(), quarter = small(), eighth = small(), sixteenth = small(), deep = small();
  const near = small(), wideA = small(), wideB = small(), wide = small();

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.Camera();
  const pass = (fragmentShader: string, extra = {}) =>
    new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, depthTest: false, depthWrite: false, uniforms: { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, ...extra } });
  const downPass = pass(down), upPass = pass(up);
  const seePass = pass(see, { uNear: { value: near.texture }, uWide: { value: wide.texture }, uSoft: { value: 0 }, uVeil: { value: 0 }, uGrey: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) } });

  let spread = 1;
  const run = (material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget | null) => {
    material.uniforms.uSrc.value = from.texture;
    material.uniforms.uTexel.value.set(spread / from.width, spread / from.height);
    quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(scene, camera);
  };

  return {
    /** the target to draw the frame into, then call `see`: `scene` if the garden itself is drawn into it, not a pass */
    frame(scene: boolean) {
      frame = scene ? sampled : plain;
      return frame;
    },
    setSize(w: number, h: number) {
      plain.setSize(w, h);
      sampled.setSize(w, h);
      [half, near].forEach((t) => t.setSize(Math.ceil(w / 2), Math.ceil(h / 2)));
      [quarter, wide].forEach((t) => t.setSize(Math.ceil(w / 4), Math.ceil(h / 4)));
      [eighth, wideB].forEach((t) => t.setSize(Math.ceil(w / 8), Math.ceil(h / 8)));
      [sixteenth, wideA].forEach((t) => t.setSize(Math.ceil(w / 16), Math.ceil(h / 16)));
      deep.setSize(Math.ceil(w / 32), Math.ceil(h / 32));
    },
    /**
     * The frame, as seen through a lens `amount` clouded (0 clear … 1 the left eye in 1922), to the screen.
     * `scale` is device pixels per CSS pixel, so that the blur is the same size whatever the resolution.
     */
    see(amount: number, scale: number) {
      const k = THREE.MathUtils.smoothstep;
      spread = THREE.MathUtils.clamp(scale / 1.5, 0.6, 1.4);
      run(downPass, frame, half);
      run(downPass, half, quarter);
      run(upPass, quarter, near);
      run(downPass, quarter, eighth);
      run(downPass, eighth, sixteenth);
      run(downPass, sixteenth, deep);
      run(upPass, deep, wideA);
      run(upPass, wideA, wideB);
      run(upPass, wideB, wide);
      const u = seePass.uniforms;
      // first the veil (glare and lost contrast are the early complaints), then the edges go
      u.uSoft.value = k(amount, 0.05, 0.5);
      u.uVeil.value = 0.25 * k(amount, 0.0, 0.4) + 0.5 * k(amount, 0.35, 1.0);
      u.uGrey.value = 0.3 * amount;
      // yellow, then brown, and darker: less of everything gets through, least of the blue
      const t = Math.pow(amount, 0.8);
      u.uTint.value.set(1 - 0.16 * t, 1 - 0.47 * t, 1 - 0.84 * t).multiplyScalar(1 - 0.2 * amount);
      spread = 1;
      run(seePass, frame, null);
    },
  };
}
