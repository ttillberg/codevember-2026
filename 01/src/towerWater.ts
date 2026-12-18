import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

// Meet the first paper walls just above the ground-floor sheets.
const initialWaterline = 0.06;

// Follow sustained growth, never an individual roof jumping into place.
export function riseWater(level: number, focus: number, dt: number) {
  const target = Math.max(initialWaterline, focus - 12);
  return level + Math.min(dt * 0.68, Math.max(0, target - level) * (1 - Math.exp(-dt / 3.4)));
}

const crownShader = `
  uniform vec2 uCrown;
  float bulge(vec2 p) { return uCrown.x * exp(-dot(p,p) * uCrown.y); }
`;

// All lighting passes use the same local waterline as the paper and reflection.
export const waterUniforms = {
  uCrown: { value: new THREE.Vector2() },
  uTide: { value: new THREE.Vector4(0, 0, 0, -1e6) },
};
export const waterShader = `${crownShader}
  uniform vec4 uTide;
  float waterDepth(vec3 p) { return uTide.w + bulge(p.xz) - p.y; }
`;

type Shore = Iterable<{ bounds: import("three/addons/math/OBB.js").OBB }>;

export function towerWater(scene: THREE.Scene, tower: THREE.Group, houses: Shore, halfRadius = false) {
  // A broad crown around the town fades into the flat distant sea.
  const radius = halfRadius ? 10 : 18;
  const { uCrown: crown, uTide: tide } = waterUniforms;
  crown.value.set(0, 1 / (radius * radius));
  const heightAt = (r: number) => water.position.y + crown.value.x * Math.exp(-r * r * crown.value.y);
  const mist = { value: new THREE.Vector2() };
  // Fade the actual submerged paper separately from the reflected image.
  const materials = new Set<THREE.MeshStandardMaterial>();
  scene.traverse(obj => {
    if (obj instanceof THREE.Mesh) for (const m of [obj.material].flat()) {
      if (m instanceof THREE.MeshStandardMaterial) materials.add(m);
    }
  });
  for (const mat of materials) {
    const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '-tide';
    mat.onBeforeCompile = (shader, renderer) => {
      compile.call(mat, shader, renderer);
      shader.uniforms.uTide = tide;
      shader.uniforms.uCrown = crown;
      shader.uniforms.uMist = mist;
      shader.fragmentShader = waterShader + 'uniform vec2 uMist;\n' +
        shader.fragmentShader.replace('#include <emissivemap_fragment>', `
          vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
          float worldY = world.y;
          float submerged = waterDepth(world);
          if (submerged > 0.) totalEmissiveRadiance = vec3(0.);
          #include <emissivemap_fragment>`)
          .replace('#include <opaque_fragment>', `
          if (submerged > 0.) {
            // Use one hue underwater. Keep only the relief of the shallow paper.
            float luma = dot(outgoingLight, vec3(.213, .715, .072));
            float base = dot(uTide.rgb, vec3(.213, .715, .072));
            float relief = clamp(luma / base, .35, 1.65) - 1.;
            float clarity = exp(-.32 * submerged) * (1. - smoothstep(1.8, 4.5, submerged));
            outgoingLight = uTide.rgb * (1. + relief * clarity);
          }
          #include <opaque_fragment>`)
          .replace('#include <fog_fragment>', `#include <fog_fragment>
          #ifdef USE_FOG
            float haze = 1.0 - smoothstep(uMist.x, uMist.y, worldY);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
          #endif`);
    };
  }
  // Concentrate grid vertices near the houses without shortening the horizon.
  const grid = new THREE.PlaneGeometry(800, 800, 128, 128);
  const pos = grid.attributes.position;
  const stretch = (x: number) => radius * Math.sinh(x / 400 * Math.asinh(400 / radius));
  for (let i = 0; i < pos.count; i++) pos.setXY(i, stretch(pos.getX(i)), stretch(pos.getY(i)));
  const water = new Reflector(grid, {
    textureWidth: 768, textureHeight: 768, multisample: 0,
    shader: {
      uniforms: {
        color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
        uCrown: { value: null }, uTime: { value: 0 }, uNight: { value: 0 },
      },
      vertexShader: `
        ${crownShader}
        uniform mat4 textureMatrix;
        varying vec4 vReflection;
        varying vec3 vWorld;
        varying vec2 vSurface;
        void main() {
          vSurface = position.xy;
          vec4 lifted = vec4(position.xy, bulge(position.xy), 1.);
          vReflection = textureMatrix * lifted;
          vWorld = (modelMatrix * lifted).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
        }`,
      fragmentShader: `
        ${crownShader}
        uniform sampler2D tDiffuse;
        uniform float uTime, uNight;
        varying vec4 vReflection;
        varying vec3 vWorld;
        varying vec2 vSurface;

        float hash(vec2 p) {
          vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        float swell(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f*f*(3.-2.*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
            mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y) - 0.5;
        }
        void main() {
          vec3 eye = cameraPosition - vWorld;
          float d = length(eye);
          vec2 slope = 2. * uCrown.y * bulge(vSurface) * vWorld.xz;
          float angle = clamp(dot(eye / d, normalize(vec3(slope.x, 1., slope.y))), 0., 1.);
          vec2 p = mat2(0.83,0.56,-0.56,0.83) * vSurface;
          float t = uTime * 0.38;
          float broad = swell(p * vec2(0.48,1.9) + vec2(t,-t));
          float fine = swell(p * vec2(1.7,6.8) + vec2(-t,2.*t) + broad);
          float detail = 1. - smoothstep(25.,90.,d);
          vec2 ripple = vec2(broad * 0.004 + fine * 0.002, broad * 0.011 + fine * 0.017);
          vec2 uv = vReflection.xy / vReflection.w + (ripple + slope * .12) * detail;
          vec3 reflected = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
          vec3 depth = mix(vec3(0.27,0.43,0.47), vec3(0.006,0.017,0.04), uNight);
          float fresnel = pow(1. - angle, 4.);
          vec3 surface = mix(depth, reflected, 0.48 + 0.38 * fresnel);
          surface *= mix(vec3(0.87,0.95,0.97), vec3(0.98,0.98,1.), uNight);
          surface += (0.025 + 0.16 * smoothstep(0.37,0.52,fine)) *
            (1. - 0.93*uNight) * detail * (0.5 + broad);
          // Keep the reflection all the way to the horizon.
          float opacity = 0.32 + 0.56 * pow(1. - angle, 7.);
          // At grazing angles a ray can reach the far clip before the seabed.
          float bedDistance = d * (1. + 6. / max(eye.y, .01));
          float horizon = max(smoothstep(48.,175.,d), smoothstep(155.,320.,bedDistance));
          gl_FragColor = vec4(surface, mix(opacity, 1., horizon));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  const reflect = water.onBeforeRender;
  const shader = water.material as THREE.ShaderMaterial;
  shader.uniforms.uCrown = crown;
  shader.transparent = true;
  shader.depthWrite = false;
  water.rotation.x = -Math.PI / 2;
  water.position.y = initialWaterline;
  tower.add(water);
  const ridges = waterRidges(tower, crown, heightAt);
  return {
    heightAt,
    get level() { return water.position.y; },
    get height() { return heightAt(0); },
    advance(focus: number, dt: number) {
      if (focus <= 11) return;
      const level = water.position.y;
      water.position.y = riseWater(level, focus, dt);
      const speed = dt > 0 ? (water.position.y - level) / dt : 0;
      const lift = .24 + .72 * THREE.MathUtils.smoothstep(water.position.y, 0, 10) + .64 * speed;
      crown.value.x = THREE.MathUtils.damp(crown.value.x, lift * THREE.MathUtils.smoothstep(focus, 11, 14), 1.7, dt);
    },
    update(time: number, night: boolean, view: THREE.Camera, enabled: boolean, centerY: number, inspecting = false) {
      const floor = Math.max(-1.2, centerY - 13);
      if (enabled || inspecting) mist.value.set(-1e6, -1e6 + 1);
      else mist.value.set(floor, floor + Math.min(10, 2.2 + centerY * 0.5));
      if (!enabled || inspecting) {
        water.visible = false;
        tide.value.w = -1e6;
        ridges(houses, water.position.y, time, false);
        return;
      }
      water.onBeforeRender = reflect;
      if (night) tide.value.set(0.003, 0.012, 0.032, water.position.y);
      else tide.value.set(0.19, 0.35, 0.39, water.position.y);
      shader.uniforms.uTime.value = time;
      shader.uniforms.uNight.value = Number(night);
      water.visible = view.position.y > water.position.y;
      ridges(houses, water.position.y, time, water.visible);
    },
  };
}

// A narrow strip curls up against each wall and rolls out around the corners.
function waterRidges(tower: THREE.Group, crown: { value: THREE.Vector2 }, heightAt: (r: number) => number) {
  const segments = 112;
  const geometry = new THREE.PlaneGeometry(1, 1, segments, 24);
  const corners = [], offsets = [];
  for (let i = 0; i <= segments; i++) {
    const side = Math.floor(i / 28) % 4, step = i % 28;
    const a = side * Math.PI / 2, b = a + Math.max(0, step - 20) * Math.PI / 16;
    const along = Math.min(1, step / 10 - 1);
    corners.push(Math.cos(a) - along * Math.sin(a), Math.sin(a) + along * Math.cos(a));
    offsets.push(Math.cos(b), Math.sin(b));
  }
  for (const [name, data] of [['edge', corners], ['outward', offsets]] as const) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(Array(25).fill(data).flat(), 2));
  }
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    toneMapped: false,
    uniforms: { uCrown: crown, clock: { value: 0 } },
    vertexShader: `
      ${crownShader}
      attribute vec2 edge, outward;
      uniform float clock;
      varying float crest;
      void main() {
        vec3 base = (instanceMatrix * vec4(edge.x, 0., edge.y, 1.)).xyz;
        float phase = clock * 2.2 + dot(base.xz, vec2(1.7, 2.4));
        float r = uv.y;
        float wave = cos(8. * r - clock * 2. + .75 * sin(phase));
        float rim = exp(-9. * r);
        float roll = pow(.5 + .5 * wave, 3.) * (1. - r);
        crest = (.8 * rim + .22 * roll) * (.8 + .2 * sin(phase)) * instanceMatrix[1].y;
        vec2 p = edge + outward * (r * .38 - .012);
        vec4 world = modelMatrix * instanceMatrix * vec4(p.x, .075 * crest, p.y, 1.);
        world.y += bulge(world.xz);
        if (cameraPosition.y < world.y - .15) crest = 0.;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      varying float crest;
      void main() {
        gl_FragColor = vec4(vec3(1.), smoothstep(.04, .46, crest));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, 64);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  tower.add(mesh);
  const matrix = new THREE.Matrix4();
  return (houses: Shore, level: number, time: number, visible: boolean) => {
    mesh.visible = visible;
    if (!visible) return;
    mesh.count = 0;
    material.uniforms.clock.value = time;
    for (const { bounds: { center, rotation, halfSize } } of houses) {
      const depth = halfSize.y - Math.abs(heightAt(Math.hypot(center.x, center.z)) - center.y);
      if (depth <= 0) continue;
      const m = rotation.elements;
      const fade = THREE.MathUtils.smoothstep(depth, 0, .22);
      matrix.set(m[0]*halfSize.x, 0, m[6]*halfSize.z, center.x,
        0, fade, 0, level, m[2]*halfSize.x, 0, m[8]*halfSize.z, center.z, 0, 0, 0, 1);
      mesh.setMatrixAt(mesh.count++, matrix);
      if (mesh.count === mesh.instanceMatrix.count) break;
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}
