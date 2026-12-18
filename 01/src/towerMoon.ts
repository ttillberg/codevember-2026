import * as THREE from 'three';

// Keep the source above the frame and the shafts behind the falling sheets.
export function paperMoon(yaw: number) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {
      beamAxis: { value: new THREE.Vector2() },
      beamTint: { value: new THREE.Vector4(.43, .58, .84, 1) },
    },
    vertexShader: `
      varying vec2 paper;
      void main() {
        paper = position.xy * 4.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 paper;
      uniform vec2 beamAxis;
      uniform vec4 beamTint;
      float shaft(vec2 source, float slope, float spread) {
        vec2 delta = paper - source;
        float along = dot(delta, beamAxis);
        float across = dot(delta, vec2(-beamAxis.y, beamAxis.x)) - slope*along;
        float width = .18 + spread * max(0.,along);
        float falloff = smoothstep(-.05,.65,along) * (1.-smoothstep(3.,19.,along));
        return exp(-across*across/(width*width)) * falloff;
      }
      void main() {
        float light = .060*shaft(vec2(.63,.49),-.115,.115)
                    + .088*shaft(vec2(.83,.02),0.,.082)
                    + .052*shaft(vec2(.68,-.48),.17,.145);
        if (light < .001) discard;
        gl_FragColor = vec4(beamTint.rgb, light * beamTint.a);
        #include <colorspace_fragment>
      }`,
  });
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(6,5.5).translate(-2,-2.25,0),material);
  moon.rotation.y = yaw;
  moon.renderOrder = -10;
  const depth = 170;
  const halfField = depth * Math.tan(THREE.MathUtils.degToRad(17));
  const direction = new THREE.Vector3();
  let lightDepth = -.4;
  return {
    moon,
    setNight(night: number) {
      // Front-light the façades by day and backlight the roofs at night.
      lightDepth = THREE.MathUtils.lerp(.56, -.4, night);
      // The pale daytime backdrop needs more contrast for the shafts to read.
      const tint = material.uniforms.beamTint.value;
      tint.set(1 - .57 * night, .89 - .31 * night, .64 + .2 * night, 2.8 - 1.8 * night);
    },
    update(height: number, aspect: number, distance: number) {
      // Project the same direction onto the sky for the central shaft.
      const axis = material.uniforms.beamAxis.value;
      axis.set(-.65 * aspect, -1.05).normalize();
      direction.set(-axis.x, -axis.y, lightDepth).normalize().applyQuaternion(moon.quaternion);
      const x = .77 * aspect * halfField;
      const z = distance - depth;
      moon.position.set(x*Math.cos(yaw)+z*Math.sin(yaw), height+1.14*halfField,
        z*Math.cos(yaw)-x*Math.sin(yaw));
      moon.scale.setScalar(.43 * halfField * THREE.MathUtils.clamp(aspect,.86,1));
      return direction;
    },
  };
}

// A fixed hemisphere. Camera rotation moves the stars, climbing the tower doesn't.
export function nightStars(pixelRatio: number) {
  let seed = 1701;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const positions = [], brightness = [];
  for (let i = 0; i < 3400; i++) {
    const y = random(), angle = random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    positions.push(r * Math.cos(angle), y, r * Math.sin(angle));
    brightness.push(random() ** 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('brightness', new THREE.Float32BufferAttribute(brightness, 1));
  const stars = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { fade: { value: 0 }, pixelRatio: { value: pixelRatio } },
    vertexShader: `
      attribute float brightness;
      uniform float pixelRatio, fade;
      varying float intensity;
      void main() {
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
        gl_PointSize = (1.55 + 1.15 * brightness) * pixelRatio;
        intensity = smoothstep(.35 * (1. - brightness), 1., fade) * (.55 + .45 * brightness) * smoothstep(.005, .085, position.y);
      }`,
    fragmentShader: `
      varying float intensity;
      void main() {
        float dotAlpha = 1. - smoothstep(.16, .5, length(gl_PointCoord - .5));
        gl_FragColor = vec4(.85, .92, 1., dotAlpha * intensity);
        #include <colorspace_fragment>
      }`,
  }));
  stars.frustumCulled = false;
  stars.renderOrder = -20;
  return stars;
}
