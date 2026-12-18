import { waterShader, waterUniforms } from './towerWater';
import { cloudSettings } from './towerCloudSettings';
import type { cloudLight } from './towerCloudLight';
import * as THREE from 'three';

export function towerClouds(mobile: boolean, tower: THREE.Group, halfRadius: boolean, backdrop: string, glow: ReturnType<typeof cloudLight>) {
  const data = new Uint8Array(32 ** 3);
  let seed = 1701;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const noise = new THREE.Data3DTexture(data, 32, 32, 32);
  noise.format = THREE.RedFormat;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.needsUpdate = true;

  const slices = mobile ? 8 : 14;
  const settings = cloudSettings();
  const banks = townBanks(noise, slices, halfRadius, backdrop, glow, settings);
  let last = 0;
  tower.add(banks);
  return (view: THREE.PerspectiveCamera, time: number, night: number, centerY: number, roofline: number,
    enabled: boolean, direction: THREE.Vector3, sunlight: THREE.Color) => {
    banks.visible = enabled;
    banks.material.uniforms.clock.value += (time - last) * settings.drift.value;
    last = time;
    if (!enabled) return;
    banks.material.uniforms.sunDirection.value.copy(direction);
    banks.material.uniforms.sunTint.value.copy(sunlight);
    const spacing = 5.5 / settings.concentration.value;
    banks.material.uniforms.spacing.value = spacing;
    banks.material.uniforms.night.value = night;
    banks.material.uniforms.roofline.value = roofline;
    const k = Math.tan(THREE.MathUtils.degToRad(view.fov / 2)) / view.zoom;
    // Reuse the slice instances for a moving range of fixed tower levels.
    // Include the far side of the tower and a full cloud beyond each edge.
    const distance = Math.hypot(view.position.x, view.position.y - centerY, view.position.z);
    const reach = (distance + banks.material.uniforms.radius.value * 1.6) * k + 5;
    // Leave the lower two banks empty, even with denser debug settings.
    const firstBank = Math.ceil(11 / spacing);
    const first = Math.max(firstBank, Math.floor((centerY - reach) / spacing));
    const lastLevel = Math.ceil(Math.min(centerY + reach, roofline) / spacing);
    banks.material.uniforms.first.value = first;
    banks.material.uniforms.center.value.set(centerY, reach);
    banks.geometry.instanceCount = Math.max(0, lastLevel - first + 1) * slices;
  };
}


// Depth-test successive slices against the paper so a nearby wall cuts off
// only the cloud behind it. All banks share one transparent draw call.
function townBanks(noise: THREE.Data3DTexture, slices: number, halfRadius: boolean, backdrop: string, glow: ReturnType<typeof cloudLight>, settings: ReturnType<typeof cloudSettings>) {
  const geometry = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(2, 2);
  geometry.setIndex(plane.index);
  geometry.setAttribute('position', plane.getAttribute('position'));

  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    defines: { SLICES: slices },
    uniforms: {
      ...waterUniforms,
      ...settings, spacing: { value: 5.5 },
      irradiance: { value: glow.texture }, lightGrid: { value: glow.origin },
      sunDirection: { value: new THREE.Vector3() }, sunTint: { value: new THREE.Color() },
      daylightSky: { value: new THREE.Color(backdrop) },
      volume: { value: noise }, clock: { value: 0 }, night: { value: 0 },
      first: { value: 0 }, roofline: { value: 0 }, center: { value: new THREE.Vector2() },
      radius: { value: halfRadius ? 7 : 13.5 },
    },
    vertexShader: `
      uniform float clock, radius, first, roofline, spacing, cloudSize, puffiness, spread;
      uniform vec2 center;
      uniform vec3 sunDirection;
      varying vec3 local, sampleAt, townPoint, viewAxis, localSun;
      varying float fade;
      void main() {
        float id = first + float(gl_InstanceID / SLICES);
        float layer = (float(gl_InstanceID % SLICES)+.5)*2./float(SLICES)-1.;
        float angle = id*2.4 + .44 + clock*.031;
        float r = radius*spread*(.86+.22*sin(clock*.14+id*4.));
        float y = 3.5 + id*spacing + .65*sin(id*3.7);
        vec3 origin = vec3(r*sin(angle), y, r*cos(angle));
        float offset = abs(y-center.x);
        fade = 1.-smoothstep(center.y-4.,center.y,offset);
        fade *= smoothstep(0., 3., roofline-y);
        float width = radius*.49;
        vec3 radii = vec3(width, min(3.35,width*.78)*puffiness, width)*cloudSize;
        // Slice a unit sphere perpendicular to the view in ellipsoid space.
        vec3 eye = normalize(vec3(modelViewMatrix[0].z,modelViewMatrix[1].z,modelViewMatrix[2].z)*radii);
        viewAxis = eye;
        // Bring the fixed world light into the rotating, stretched cloud.
        localSun = normalize((sunDirection * mat3(modelMatrix)) / radii);
        vec3 right = normalize(cross(abs(eye.y)>.99 ? vec3(0.,0.,1.) : vec3(0.,1.,0.),eye));
        vec3 up = cross(eye,right);
        local = eye*layer + (right*position.x+up*position.y)*sqrt(1.-layer*layer);
        sampleAt = local*vec3(3.6,2.,2.6) + vec3(id*7.-clock*.16,id*3.,clock*.055);
        townPoint = origin + local*radii;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(townPoint,1.);
      }`,
    fragmentShader: `
      precision highp sampler3D;
      ${waterShader}
      uniform sampler3D volume, irradiance;
      uniform vec4 lightGrid;
      uniform float night;
      uniform float roughness, density, moonlight, skyglow, lampGlow;
      uniform vec3 daylightSky, sunTint;
      varying vec3 local, sampleAt, townPoint, viewAxis, localSun;
      varying float fade;
      void main() {
        float edge = 1.-dot(local,local);
        if (edge <= 0.) discard;
        float n = .68*texture(volume,sampleAt/32.).r
                + .23*texture(volume,sampleAt*2.4/32.).r
                + .09*texture(volume,sampleAt*5.2/32.).r;
        n = .5 + (n-.5)*roughness;
        // A high central puff and two lower shoulders give the bank a
        // scalloped crown while the noise slowly reshapes its edges.
        vec3 crown = (local-vec3(.05,.13,0.))*vec3(1.7,1.13,1.35);
        vec3 side = vec3(abs(local.x)-.5,local.y+.16,local.z)*vec3(2.15,1.85,1.6);
        float shape = 1.-min(dot(crown,crown),dot(side,side));
        float body = max(0., .62*shape + n - .67);
        float thickness = body*density*sqrt(edge)/float(SLICES);
        float alpha = 0.;
        float height = local.y + .35*(n-.5);
        vec3 color = vec3(0.);
        if (body <= 0.) discard;
        float shoulder = smoothstep(-.32,.32,dot(crown,crown)-dot(side,side));
        vec3 slope = mix(crown*vec3(1.7,1.13,1.35),
          side*vec3(sign(local.x)*2.15,1.85,1.6), shoulder);
        vec3 normal = normalize(slope + vec3(0.,.001,0.));
        if (night > 0.) {
          // Let light from the facade through the lower layers. Lift the
          // shadow tint slightly to retain the silhouette over the dark sky.
          float veil = 1.-smoothstep(-.38,.46,height);
          alpha = fade*(1. - .5*veil)*(1.-exp(-thickness*mix(36.,4.,veil)));
          // Backlight the exposed upper contours of each lobe. Dense cores
          // and surfaces facing the viewer stay in shadow.
          float up = smoothstep(.02,.85,normal.y + .32*(n-.5));
          float grazing = 1.-smoothstep(.12,.72,abs(dot(normal,viewAxis)));
          float rim = up * grazing * (1.-smoothstep(.06,.32,body));
          color = mix(vec3(.003,.006,.019),vec3(.017,.041,.105),up);
          color += vec3(.005,.007,.009) * veil * (1.-up);
          color += vec3(.21,.42,.63) * rim * moonlight;
          // Diffuse light from the town reaches even banks beyond the
          // individual lamps. Keep the upward-facing rim in moonlight.
          float underside = veil * (1.-up) * (.55 + .45*max(0.,-normal.y));
          color += vec3(.105,.044,.014) * skyglow * underside;
          float spill = texture(irradiance, lightGrid.xyz + townPoint * lightGrid.w).r;
          color += vec3(.52,.245,.074) * lampGlow * spill * (1. - .45*up);
        }
        if (night < 1.) {
          vec3 dayColor = mix(daylightSky, vec3(1.), smoothstep(-.36,.62,height));
          float facing = smoothstep(.02,.94,dot(normal,localSun) + .25*(n-.5));
          float fringe = 1.-smoothstep(.04,.40,body);
          float warmth = facing * (.48 + .42*fringe) * smoothstep(-.4,.15,height);
          color = mix(mix(dayColor, sunTint * 1.18, warmth), color, night);
          alpha = mix(fade*(1.-exp(-thickness*23.))*smoothstep(-.8,-.08,height), alpha, night);
        }
        if (waterDepth(townPoint) > 0.) discard;
        gl_FragColor = vec4(color,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const banks = new THREE.Mesh(geometry, material);
  banks.frustumCulled = false;
  return banks;
}
