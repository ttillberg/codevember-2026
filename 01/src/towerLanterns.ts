import { waterShader, waterUniforms } from './towerWater';
import * as THREE from 'three';
import { paper, paperRoughness } from './towerPaper';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Only the bulb emits light. Its folded paper housing receives the scene lighting.
export const fixtureMaterial = new THREE.MeshStandardMaterial({
  color: paper, roughness: paperRoughness, vertexColors: true,
});
const brightness = { value: 0 };
fixtureMaterial.onBeforeCompile = shader => {
  shader.uniforms.streetPower = brightness;
  shader.fragmentShader = 'uniform float streetPower;\n' + shader.fragmentShader.replace('#include <color_fragment>',
    'totalEmissiveRadiance += streetPower * vColor.rgb;');
};
export const lightPool = new THREE.ShaderMaterial({
  uniforms: { ...waterUniforms, streetPower: brightness },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    varying vec2 offset;
    varying vec3 poolWorld;
    void main() {
      offset = uv * 2. - 1.;
      vec4 p = vec4(position, 1.);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      poolWorld = (modelMatrix * p).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * p;
    }`,
  fragmentShader: `
    ${waterShader}
    uniform float streetPower;
    varying vec3 poolWorld;
    varying vec2 offset;
    void main() {
      if (waterDepth(poolWorld) > 0.) discard;
      float light = max(0., 1. - dot(offset, offset));
      gl_FragColor = vec4(1., .49, .15, .48 * streetPower * light * light * light);
    }`,
});
export function streetLighting(power: number) {
  brightness.value = power;
  fixtureMaterial.visible = lightPool.visible = power > 0;
}

function lantern(post: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, color: string) {
    const tint = new THREE.Color(color);
    const colors = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    parts.push(g.setAttribute('color', colors));
  }
  const unlit = '#000000';
  function ring(y: number, top: number, bottom: number, h: number, color = unlit, sides = 8) {
    add(new THREE.CylinderGeometry(top, bottom, h, sides).translate(0, y, 0), color);
  }
  if (post) {
    ring(.08, .066, .085, .16);
    ring(.18, .035, .066, .06, unlit);
    ring(.66, .021, .034, .94);
    ring(1.09, .052, .052, .045, unlit);
    ring(1.16, .025, .04, .1);
  } else {
    add(new THREE.BoxGeometry(.046, .05, .26).translate(0, 1.19, -.13), unlit);
    add(new THREE.BoxGeometry(.1, .2, .04).translate(0, 1.21, -.245), unlit);
  }
  ring(1.23, .115, .04, .075);
  ring(1.38, .14, .093, .235, '#ffda8b', 6);
  for (let i = 0; i < 6; i++) {
    add(new THREE.BoxGeometry(.013, .25, .013).rotateX(.19).translate(0, 1.38, .117)
      .rotateY(i * Math.PI / 3), unlit);
  }
  ring(1.50, .164, .164, .034, unlit, 6);
  ring(1.57, .025, .17, .116, unlit, 6);
  ring(1.65, .015, .048, .074, unlit);
  const fixture = mergeGeometries(parts);
  return post ? fixture : fixture.translate(0, -1.19, .26).scale(.73, .73, .73);
}
export const sconce = lantern(false);
export const wallPool = new THREE.PlaneGeometry(.96, 1.2).translate(0, -.05, .01);

export function streetPosts(tower: THREE.Group, capacity: number, scale = 1) {
  const poles = new THREE.InstancedMesh(lantern(true), fixtureMaterial, capacity);
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.04, 1.65).rotateX(-Math.PI / 2)
    .translate(-.34, .01, 0), lightPool, capacity);
  poles.count = pools.count = 0;
  poles.frustumCulled = pools.frustumCulled = false;
  const base = new THREE.Matrix4(), hinge = new THREE.Matrix4();
  const x = new THREE.Vector3(), z = new THREE.Vector3(), foot = new THREE.Vector3();
  const dimensions = new THREE.Vector3(scale, scale, scale);
  return {
    reset() { poles.count = pools.count = 0; },
    add(p: THREE.Vector3, side: THREE.Vector3, normal: THREE.Vector3, offset: number, t: number, anchor?: THREE.Vector3) {
      foot.copy(p).addScaledVector(side, offset).addScaledVector(normal, .026);
      x.copy(side).normalize().multiplyScalar(Math.sign(offset));
      z.crossVectors(x, normal);
      base.makeBasis(x, normal, z).setPosition(foot).scale(dimensions);
      if (t > .65) {
        const spread = THREE.MathUtils.smoothstep(t, .65, 1);
        pools.setMatrixAt(pools.count++, hinge.makeScale(spread, 1, spread).premultiply(base));
      }
      base.multiply(hinge.makeRotationZ((1 - t) * Math.PI / 2));
      base.multiply(hinge.makeScale(1, .32 + .68 * t, t));
      poles.setMatrixAt(poles.count++, base);
      anchor?.set(0, 1.53, 0).applyMatrix4(base);
    },
    upload() {
      if (poles.count && !poles.parent) tower.add(poles, pools);
      poles.instanceMatrix.needsUpdate = pools.instanceMatrix.needsUpdate = true;
    },
  };
}

// Camera-facing bulbs with a small incandescent core and a diffuse amber halo.
// Batch all visible cords together and all bulbs together.
export function stairLights(tower: THREE.Group) {
  const plane = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  geometry.setAttribute('position', plane.attributes.position);
  const bulbs = new THREE.InstancedBufferAttribute(new Float32Array(4096 * 4), 4);
  bulbs.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('bulb', bulbs);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...waterUniforms, streetPower: brightness },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: `
      ${waterShader}
      uniform float streetPower;
      attribute vec4 bulb;
      varying vec2 offset;
      varying float power;
      void main() {
        vec4 p = modelViewMatrix * vec4(bulb.xyz,1.);
        p.xy += position.xy*.46;
        offset = 2.*position.xy;
        power = waterDepth(bulb.xyz) > 0. ? 0. : bulb.w * streetPower;
        gl_Position = projectionMatrix*p;
      }`,
    fragmentShader: `
      varying vec2 offset;
      varying float power;
      void main() {
        float r = length(offset);
        float aa = max(.01, .55*fwidth(r));
        float core = 1.-smoothstep(.15-aa,.15+aa,r);
        float amber = .56*exp(-5.*r*r) + .25*exp(-22.*r*r);
        vec3 light = vec3(1.,.51,.085)*amber + vec3(1.,.84,.50)*core;
        gl_FragColor = vec4(light, power*(1.-smoothstep(.8,1.,r)));
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  // Two segments per lamp interval, plus a short vertical pendant.
  const wire = new THREE.BufferGeometry();
  const ends = new THREE.BufferAttribute(new Float32Array(bulbs.count * 6 * 3), 3);
  const opacity = new THREE.BufferAttribute(new Float32Array(ends.count), 1);
  wire.setAttribute('position', ends.setUsage(THREE.DynamicDrawUsage));
  wire.setAttribute('strength', opacity.setUsage(THREE.DynamicDrawUsage));
  const cords = new THREE.LineSegments(wire, new THREE.ShaderMaterial({
    uniforms: { ...waterUniforms, streetPower: brightness },
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec3 cordPoint;
      attribute float strength;
      uniform float streetPower;
      varying float power;
      void main() {
        cordPoint = position;
        power = strength * streetPower;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying float power;
      ${waterShader}
      varying vec3 cordPoint;
      void main() {
        float depth = waterDepth(cordPoint);
        if (depth > 0.) {
          gl_FragColor = vec4(uTide.rgb, .4 * power * (1. - smoothstep(0., 4.5, depth)));
          #include <colorspace_fragment>
        } else gl_FragColor = vec4(.49,.34,.19,.62*power);
      }`,
  }));
  cords.frustumCulled = false;
  cords.renderOrder = -3;
  const point = new THREE.Vector3();
  let count = 0, vertices = 0;
  function end(p: THREE.Vector3, power: number, drop = 0) {
    ends.setXYZ(vertices, p.x, p.y-drop, p.z);
    opacity.setX(vertices++, power);
  }
  return {
    add(a: THREE.Vector3, b: THREE.Vector3, open: number, overhead = false) {
      const length = a.distanceTo(b);
      const n = Math.max(3, Math.round(length / .43));
      if (count + n > bulbs.count || open <= 0) return;
      const sag = Math.min(overhead ? .39 : .18, length * .16) * open;
      const drop = overhead ? .095 : .065;
      end(a, open);
      for (let i = 1; i <= 2*n; i++) {
        const t = i / (2*n);
        point.lerpVectors(a, b, t);
        point.y -= 4*sag*t*(1-t);
        end(point, open);
        if (i % 2) {
          end(point, open);
          end(point, open, drop);
          bulbs.setXYZW(count++, point.x, point.y-drop, point.z, open);
        }
        if (i < 2*n) end(point, open);
      }
    },
    upload() {
      if (vertices && !cords.parent) tower.add(cords);
      cords.visible = vertices > 0;
      wire.setDrawRange(0, vertices);
      if (vertices) for (const attr of [ends, opacity]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, vertices * attr.itemSize);
        attr.needsUpdate = true;
      }
      vertices = 0;
      if (count && !mesh.parent) tower.add(mesh);
      mesh.visible = count > 0;
      geometry.instanceCount = count;
      if (count) {
        bulbs.clearUpdateRanges();
        bulbs.addUpdateRange(0, count * 4);
        bulbs.needsUpdate = true;
      }
      count = 0;
    },
  };
}
