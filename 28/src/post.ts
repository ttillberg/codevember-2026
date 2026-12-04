// The picture after the scene: one chain of full-screen passes over what was drawn, however many bees.
//
//   scene       drawn into a multisampled buffer: colour, and its alpha says what a pixel is (0 nothing, 1 something,
//               2 fur; being multisampled it is also how much of the pixel is covered), and depth
//   occlusion   how much of the sky each pixel sees, from the depth alone (SSAO)
//   fluff       fur is soft at its edge and neither shells nor strands are: let it spread onto what is beside it;
//               tone map what is there and not the paper behind it; darken it by the occlusion; and put how far
//               away each pixel is in the alpha
//   lens        depth of field (a pixel blurs by how far it is from the focus, and a sharp one in front does not
//               bleed into a blurred one behind), the camera's motion blur (asked for), a little bloom, a colour
//               grade, a vignette, grain
//
// ?fluff=0 draws straight to the window and none of this runs.
import * as THREE from 'three';

export type Look = {
  focus: number; // cm from the camera that is sharp
  dof: number; // how much it blurs away from it, 0 for not at all
  ssao: number; // how dark the creases, 0 for none
  look: number; // how much of the colour grade, 0 for none
  light: number; // 0 to 1, how much the room's light is on (the grade follows it)
  fov: number; // degrees, of the lens: a wide one has more in focus (the blur is by its focal length)
  time: number;
  dim?: { centre: THREE.Vector3; from: number; to: number; amount: number }; // darker the further from a point (cm, in the world): none by `from`, nearly black by `to`
  debug?: number; // 1: how much each pixel blurs, 2: how far it is (to 50 cm)
  vignette?: number; // how dark the corners of the grade, 1 (the default) to 0
  blur?: number; // motion blur, as the camera moves: s the shutter is open (1/20: a smear three frames long at 60 a second), 0 or none for none
};

/** ?gpu: milliseconds on the graphics chip for each stage of the last frames (Chrome: EXT_disjoint_timer_query_webgl2) */
export const gpuMs: Record<string, number> = {};

/** taps a pixel in each stage: the full set, and the lite one (a phone: about half, a little more grain in the blur) */
const TAPS = { full: { fluff: 14, dof: 28, smear: 20, bloom: 12 }, lite: { fluff: 6, dof: 12, smear: 8, bloom: 5 } };

export function makePost(renderer: THREE.WebGLRenderer, lite = false) {
  const taps = lite ? TAPS.lite : TAPS.full;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const timer = new URLSearchParams(location.search).has('gpu') ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
  const pending: { name: string; query: WebGLQuery }[] = [];
  /** run a stage, timed on the chip when asked for */
  const timed = (name: string, stage: () => void) => {
    if (!timer) return stage();
    const query = gl.createQuery()!;
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    stage();
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    pending.push({ name, query });
  };
  const collect = () => {
    if (!timer) return;
    const lost = gl.getParameter(timer.GPU_DISJOINT_EXT);
    while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { name, query } = pending.shift()!;
      if (!lost) gpuMs[name] = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(query);
    }
  };
  const paper = { value: new THREE.Color(0xe8e3d6) };
  const spread = { value: 3 }; // pixels fur spreads
  const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: Number(new URLSearchParams(location.search).get('msaa') ?? (lite ? 2 : 4)), depthTexture: new THREE.DepthTexture(1, 1) });
  // The occlusion is soft and slow-changing: ?aores=0.5 draws it at half the size of the picture, a quarter of the pixels (not measured to win much).
  const aoScale = Number(new URLSearchParams(location.search).get('aores') ?? 1) || 1;
  const occlusion = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const mid = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const pixel = { value: new THREE.Vector2(1, 1) };
  const cam = {
    uNear: { value: 0.1 }, uFar: { value: 100 }, uProj: { value: new THREE.Matrix4() }, uP00: { value: 1 }, uP11: { value: 1 },
  };
  const triangle = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const vertex = 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) => {
    const mesh = new THREE.Mesh(triangle, new THREE.ShaderMaterial({
      uniforms: { uPixel: pixel, ...uniforms }, vertexShader: vertex, fragmentShader, depthTest: false, depthWrite: false,
    }));
    mesh.frustumCulled = false;
    return mesh;
  };

  // how far from the camera (along its axis) a depth is, and where in the view that is
  const depthTools = `
    uniform sampler2D tDepth;
    uniform float uNear, uFar, uP00, uP11;
    float eyeDepth(vec2 uv) {
      float z = texture2D(tDepth, uv).x;
      return (2.0 * uNear * uFar) / (uFar + uNear - (z * 2.0 - 1.0) * (uFar - uNear));
    }
    vec3 viewPos(vec2 uv, float d) {
      vec2 ndc = uv * 2.0 - 1.0;
      return vec3(ndc.x * d / uP00, ndc.y * d / uP11, -d);
    }`;

  // ---- the occlusion: sixteen points in a hemisphere over each pixel, and how many of them are behind what is seen
  const aoPass = pass(`
    ${depthTools}
    uniform mat4 uProj;
    uniform float uRadius, uStrength;
    uniform vec2 uPixel;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      if (texture2D(tDepth, vUv).x > 0.99999) { gl_FragColor = vec4(1.0); return; }
      float d = eyeDepth(vUv);
      vec3 P = viewPos(vUv, d);
      // its normal, from the nearer neighbour in each direction
      vec2 ex = vec2(uPixel.x, 0.0), ey = vec2(0.0, uPixel.y);
      vec3 pr = viewPos(vUv + ex, eyeDepth(vUv + ex)), pl = viewPos(vUv - ex, eyeDepth(vUv - ex));
      vec3 pu = viewPos(vUv + ey, eyeDepth(vUv + ey)), pd = viewPos(vUv - ey, eyeDepth(vUv - ey));
      vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
      vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
      vec3 N = normalize(cross(dx, dy));
      if (dot(N, -P) < 0.0) N = -N;
      // turned a different way in each of a 4 by 4 block: the pattern is gone when the pass after averages the block
      float a0 = hash(vec2(ivec2(gl_FragCoord.xy) & 3)) * 6.2832;
      vec3 rv = vec3(cos(a0), sin(a0), 0.0);
      vec3 T = normalize(rv - N * dot(rv, N)), B = cross(N, T);
      float occ = 0.0;
      for (int i = 0; i < 16; i++) {
        float f = (float(i) + 0.5) / 16.0, a = float(i) * 2.39996;
        vec3 k = vec3(cos(a) * sqrt(f), sin(a) * sqrt(f), sqrt(1.0 - f * 0.85));
        vec3 S = P + (T * k.x + B * k.y + N * k.z) * uRadius * (0.25 + 0.75 * f);
        vec4 c = uProj * vec4(S, 1.0);
        vec2 suv = c.xy / c.w * 0.5 + 0.5;
        float seen = eyeDepth(suv);
        // the sample is behind the surface seen there, and that surface is not far from this one
        occ += step(0.02, -S.z - seen) * smoothstep(0.0, 1.0, uRadius / max(abs(d - seen), 1e-4));
      }
      float ao = 1.0 - uStrength * occ / 16.0;
      gl_FragColor = vec4(ao, ao, ao, 1.0);
    }`, { tDepth: { value: buffer.depthTexture }, uProj: cam.uProj, uNear: cam.uNear, uFar: cam.uFar, uP00: cam.uP00, uP11: cam.uP11,
      uRadius: { value: 0.4 }, uStrength: { value: 1 } });

  // ---- the fluff, the tone mapping, the occlusion laid on
  const fluffPass = pass(`
    ${depthTools}
    uniform sampler2D tFrame, tAO;
    uniform vec2 uPixel;
    uniform vec3 uPaper;
    uniform float uSpread, uAoOn, uExposure, uDimOn, uDimFrom, uDimTo, uDimAmount, uAoTap;
    uniform vec3 uCentre;
    varying vec2 vUv;
    // the tone mapping the page has always had (three's Neutral), by hand: this pass draws to a target, where three
    // would leave it out
    vec3 neutral(vec3 color) {
      const float start = 0.8 - 0.04, desat = 0.15;
      color *= uExposure;
      float x = min(color.r, min(color.g, color.b));
      float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
      color -= offset;
      float peak = max(color.r, max(color.g, color.b));
      if (peak < start) return color;
      float d = 1.0 - start;
      float newPeak = 1.0 - d * d / (peak + d - start);
      color *= newPeak / peak;
      float g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
      return mix(color, vec3(newPeak), g);
    }
    float farOr(vec2 uv) { return texture2D(tDepth, uv).x > 0.99999 ? uFar : eyeDepth(uv); }
    // a pixel as it is shown: what is there tone mapped, the paper behind it not
    vec3 shown(vec4 s) {
      float there = min(s.a, 1.0);
      return neutral(s.rgb / max(there, 0.001)) * there + uPaper * (1.0 - there);
    }
    void main() {
      vec4 here = texture2D(tFrame, vUv);
      vec3 sum = shown(here);
      // onto the paper fur spreads freely, that is the soft edge; within the fur by half, or the coat is a smear;
      // onto an eye or a leg beside it only a little
      float take = max(0.2 + 0.3 * clamp(here.a - 1.0, 0.0, 1.0), 1.0 - min(here.a, 1.0));
      float n = 1.0, turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
      for (int i = 0; i < ${taps.fluff}; i++) {
        float r = sqrt((float(i) + 0.5) / ${taps.fluff}.0), a = float(i) * 2.39996 + turn;
        vec4 s = texture2D(tFrame, vUv + vec2(cos(a), sin(a)) * r * uSpread * uPixel);
        float w = clamp(s.a - 1.0, 0.0, 1.0) * (1.0 - 0.6 * r) * take;
        if (w > 0.0) { // (most of the picture has no fur: most taps add nothing)
          sum += shown(s) * w;
          n += w;
        }
      }
      vec3 col = sum / n;
      // the occlusion, its 4 by 4 pattern averaged by four taps between the pixels
      vec2 o = uPixel * uAoTap; // (the pixel of the occlusion, which is drawn smaller than the picture)
      float ao = (texture2D(tAO, vUv + vec2(-o.x, -o.y)).r + texture2D(tAO, vUv + vec2(o.x, -o.y)).r
                + texture2D(tAO, vUv + vec2(-o.x, o.y)).r + texture2D(tAO, vUv + vec2(o.x, o.y)).r) * 0.25;
      col *= mix(1.0, ao, min(here.a, 1.0) * uAoOn);
      // How far away it is, for the blur after. The nearest of it and its neighbours: a pixel on the edge of a bee that
      // the multisampling has given the background's depth would else be a far, very blurred, bee.
      float near = farOr(vUv);
      near = min(near, min(min(farOr(vUv + vec2(o.x, 0.0)), farOr(vUv - vec2(o.x, 0.0))), min(farOr(vUv + vec2(0.0, o.y)), farOr(vUv - vec2(0.0, o.y)))));
      // the light is in the hive: what is further from it is darker
      if (uDimOn > 0.5 && near < uFar * 0.99) col *= mix(1.0, 0.08, uDimAmount * smoothstep(uDimFrom, uDimTo, length(viewPos(vUv, near) - uCentre)));
      gl_FragColor = vec4(col, near);
    }`, { tFrame: { value: buffer.texture }, tDepth: { value: buffer.depthTexture }, tAO: { value: occlusion.texture }, uAoTap: { value: 1 / aoScale }, uPaper: paper,
      uSpread: spread, uAoOn: { value: 0 }, uExposure: { value: 1 }, uDimOn: { value: 0 }, uDimFrom: { value: 1 }, uDimTo: { value: 2 }, uDimAmount: { value: 1 }, uCentre: { value: new THREE.Vector3() }, uNear: cam.uNear, uFar: cam.uFar, uP00: cam.uP00, uP11: cam.uP11 });

  // ---- the lens
  const lensPass = pass(`
    uniform sampler2D tMid;
    uniform vec2 uPixel;
    uniform float uFocus, uAperture, uMaxCoc, uDof, uLook, uLight, uTime, uBloom, uBloomR, uDebug, uVig;
    uniform float uBlur, uMaxBlur, uP00, uP11;
    uniform mat4 uToPrev;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    // how many pixels across a point at distance z blurs, focused at uFocus
    float coc(float z) { return min(uMaxCoc, uAperture * abs(1.0 - uFocus / max(z, 0.01))); }
    void main() {
      vec4 c0 = texture2D(tMid, vUv);
      vec3 col = c0.rgb;
      if (uDebug > 0.5) {
        gl_FragColor = vec4(uDebug > 1.5 ? vec3(c0.a / 50.0) : vec3(coc(c0.a) / uMaxCoc), 1.0);
        return;
      }
      if (uDof > 0.0) {
        float r = coc(c0.a);
        if (r > 0.7) {
          vec3 sum = col;
          float wsum = 1.0, turn = hash(gl_FragCoord.xy) * 6.2832;
          for (int i = 0; i < ${taps.dof}; i++) {
            float f = (float(i) + 0.5) / ${taps.dof}.0, a = float(i) * 2.39996 + turn, rr = sqrt(f) * r;
            vec4 s = texture2D(tMid, vUv + vec2(cos(a), sin(a)) * rr * uPixel);
            // a sample counts when its own blur reaches this pixel: a sharp one in front does not bleed into a blur behind
            float w = clamp(coc(s.a) - rr + 1.0, 0.0, 1.0);
            sum += s.rgb * w;
            wsum += w;
          }
          col = sum / wsum;
        }
      }
      if (uBlur > 0.0) {
        // the camera's motion blur: where this pixel was on the picture a frame ago (its place in the view, from how
        // far it is, taken back through the camera as it was), and smeared along the way from there, as a shutter
        // open for uBlur of the frame would (only the camera's motion: the wind's is too little to see)
        vec2 ndc = vUv * 2.0 - 1.0;
        vec4 was = uToPrev * vec4(ndc.x * c0.a / uP00, ndc.y * c0.a / uP11, -c0.a, 1.0);
        if (was.w > 0.0) {
          vec2 vel = (vUv - (was.xy / was.w * 0.5 + 0.5)) * uBlur;
          float px = length(vel / uPixel);
          if (px > uMaxBlur) { vel *= uMaxBlur / px; px = uMaxBlur; }
          if (px > 1.0) {
            vec3 m = vec3(0.0);
            float jitter = hash(gl_FragCoord.xy + 3.7);
            for (int i = 0; i < ${taps.smear}; i++) m += texture2D(tMid, vUv + vel * ((float(i) + jitter) / ${taps.smear}.0 - 0.5)).rgb;
            col = mix(col, m / ${taps.smear}.0, smoothstep(1.0, 3.0, px));
          }
        }
      }
      if (uLook > 0.0) {
        // bloom: the bright parts spill a little
        vec3 glow = vec3(0.0);
        for (int i = 0; i < ${taps.bloom}; i++) {
          float a = float(i) * 2.39996, rr = uBloomR * (0.3 + 0.7 * float(i) / ${taps.bloom}.0);
          glow += max(texture2D(tMid, vUv + vec2(cos(a), sin(a)) * rr * uPixel).rgb - vec3(0.8), 0.0);
        }
        vec3 c = col + glow * (uBloom / ${taps.bloom}.0) * vec3(1.0, 0.82, 0.55);
        // in display space: an S curve, shadows to blue (to brown with the light on), highlights to amber, a vignette, grain
        vec3 g = pow(max(c, 0.0), vec3(1.0 / 2.2));
        g = mix(g, g * g * (3.0 - 2.0 * g), 0.22);
        float lum = dot(g, vec3(0.299, 0.587, 0.114));
        vec3 shadow = mix(vec3(0.80, 0.90, 1.12), vec3(1.06, 0.92, 0.78), uLight);
        vec3 light = mix(vec3(0.94, 1.0, 1.10), vec3(1.12, 1.0, 0.82), uLight);
        g *= mix(shadow, light, smoothstep(0.08, 0.7, lum));
        float sat = mix(0.85, 1.12, uLight);
        g = mix(vec3(dot(g, vec3(0.299, 0.587, 0.114))), g, sat);
        vec2 d = (vUv - 0.5) * vec2(1.25, 1.0);
        g *= 1.0 - 0.3 * uVig * smoothstep(0.3, 0.85, length(d) * 1.4);
        // white paper stays white: the grade tints the highlights amber, and a white room is not a highlight
        g = mix(g, vec3(1.0), smoothstep(0.96, 0.995, min(c.r, min(c.g, c.b))));
        g += (hash(gl_FragCoord.xy + mod(floor(uTime * 12.0), 64.0) * 1.37) - 0.5) * 0.014; // film grain: twelve times a second, not sixty (that shimmers)
        col = mix(col, pow(max(g, 0.0), vec3(2.2)), uLook);
      }
      gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
    }`, { tMid: { value: mid.texture }, uFocus: { value: 20 }, uAperture: { value: 20 }, uMaxCoc: { value: 14 }, uDof: { value: 0 },
      uLook: { value: 0 }, uVig: { value: 1 }, uLight: { value: 1 }, uTime: { value: 0 }, uBloom: { value: 0.12 }, uBloomR: { value: 20 }, uDebug: { value: 0 },
      uBlur: { value: 0 }, uMaxBlur: { value: 30 }, uToPrev: { value: new THREE.Matrix4() }, uP00: cam.uP00, uP11: cam.uP11 });
  // the camera a frame ago (its projection times its view), for the motion blur; none yet
  const prevViewProj = new THREE.Matrix4(), nowViewProj = new THREE.Matrix4();
  let hadPrev = false, prevTime = 0;

  const uni = (mesh: THREE.Mesh) => (mesh.material as THREE.ShaderMaterial).uniforms;

  return {
    paper,
    spread,
    /** the size of the window's drawing buffer, in pixels */
    resize(width: number, height: number) {
      buffer.setSize(width, height);
      occlusion.setSize(Math.ceil(width * aoScale), Math.ceil(height * aoScale));
      mid.setSize(width, height);
      pixel.value.set(1 / width, 1 / height);
    },
    /** draw the scene through the chain; how many triangles and calls the scene itself was */
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, look: Look) {
      collect();
      renderer.setRenderTarget(buffer);
      renderer.setClearColor(0x000000, 0); // nothing: a half covered pixel is then half what is there, not half of it and half paper
      timed('scene', () => renderer.render(scene, camera));
      const done = { tris: renderer.info.render.triangles, calls: renderer.info.render.calls };
      const height = buffer.height;
      cam.uNear.value = camera.near;
      cam.uFar.value = camera.far;
      cam.uProj.value.copy(camera.projectionMatrix);
      cam.uP00.value = camera.projectionMatrix.elements[0];
      cam.uP11.value = camera.projectionMatrix.elements[5];
      if (look.ssao > 0) {
        uni(aoPass).uStrength.value = 0.75 * look.ssao;
        renderer.setRenderTarget(occlusion);
        timed('ssao', () => renderer.render(aoPass, camera));
      }
      uni(fluffPass).uAoOn.value = look.ssao > 0 ? 1 : 0;
      uni(fluffPass).uExposure.value = renderer.toneMappingExposure;
      const dim = uni(fluffPass);
      dim.uDimOn.value = look.dim ? 1 : 0;
      if (look.dim) {
        dim.uCentre.value.copy(look.dim.centre).applyMatrix4(camera.matrixWorldInverse);
        dim.uDimFrom.value = look.dim.from;
        dim.uDimTo.value = look.dim.to;
        dim.uDimAmount.value = look.dim.amount;
      }
      renderer.setRenderTarget(mid);
      timed('fluff', () => renderer.render(fluffPass, camera));
      const u = uni(lensPass);
      u.uFocus.value = look.focus;
      u.uDof.value = look.dof;
      // The blur on the sensor is as the focal length (an aperture the same fraction of it): a wide lens, at the same
      // size of subject, blurs a third as much as the 30 degrees the numbers here are for, at 90 a quarter.
      const lens = Math.tan(THREE.MathUtils.degToRad(15)) / Math.tan(THREE.MathUtils.degToRad(look.fov / 2));
      u.uAperture.value = 0.012 * height * look.dof * lens;
      u.uMaxCoc.value = 0.01 * height;
      u.uBloomR.value = 0.014 * height;
      u.uLook.value = look.look;
      u.uVig.value = look.vignette ?? 1;
      u.uLight.value = look.light;
      u.uDebug.value = look.debug ?? 0;
      u.uTime.value = look.time;
      // the motion blur: from the view now to the picture a frame ago (on the first frame of it, no way at all)
      // (the shutter's time over the frame's: the way from a frame ago is the frame's, the smear the shutter's)
      const frameS = THREE.MathUtils.clamp(look.time - prevTime, 1 / 240, 1 / 15);
      prevTime = look.time;
      u.uBlur.value = (look.blur ?? 0) / frameS;
      if (u.uBlur.value > 0) {
        camera.updateMatrixWorld();
        const now = nowViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        if (!hadPrev) prevViewProj.copy(now);
        u.uToPrev.value.multiplyMatrices(prevViewProj, camera.matrixWorld);
        u.uMaxBlur.value = 0.08 * height; // (at most so far: a frame that took long, or a cut, is not a smear over half the picture)
        prevViewProj.copy(now);
        hadPrev = true;
      } else hadPrev = false;
      renderer.setRenderTarget(null);
      timed('lens', () => renderer.render(lensPass, camera));
      return done;
    },
  };
}
