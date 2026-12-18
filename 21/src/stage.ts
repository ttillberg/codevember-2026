import * as T from 'three';
import { noise, random } from './parts';

// Bake the blur once on a quarter-size texture. Some mobile browsers silently
// ignore CanvasRenderingContext2D.filter. Wrap X so the moving wall tiles.
function blurWall(c: CanvasRenderingContext2D) {
  const { width, height } = c.canvas;
  const pixels = c.getImageData(0, 0, width, height);
  const temp = new Uint8ClampedArray(pixels.data.length);
  const weights = Array.from({ length: 25 }, (_, i) => Math.exp(-0.5 * ((i - 12) / 4) ** 2));
  const sum = weights.reduce((a, b) => a + b);
  for (const horizontal of [true, false]) {
    const src = horizontal ? pixels.data : temp;
    const dst = horizontal ? temp : pixels.data;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0;
        for (let k = -12; k <= 12; k++) {
          const u = horizontal ? (x + k + width) % width : x;
          const v = horizontal ? y : Math.max(0, Math.min(height - 1, y + k));
          const i = (v * width + u) * 4;
          const weight = weights[k + 12];
          r += src[i] * weight;
          g += src[i + 1] * weight;
          b += src[i + 2] * weight;
        }
        const offset = (y * width + x) * 4;
        dst[offset] = r / sum;
        dst[offset + 1] = g / sum;
        dst[offset + 2] = b / sum;
      }
    }
  }
  c.putImageData(pixels, 0, 0);
}

// Long banks of factory windows, rafters and indistinct shapes along the back wall.
function warehouse() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const c = canvas.getContext('2d')!;
  c.setTransform(0.25, 0, 0, 212 / 768, 0, -10);
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  rect('#96918a', 0, 0, 2048, 768);
  for (let i = 0; i < 8; i++) {
    const x = i * 256;
    rect(i % 3 ? '#888681' : '#bcb7ad', x, 0, 260, 768);
    for (let j = 0; j < 4; j++)
      for (let k = 0; k < 4; k++)
        rect(random() > 0.35 ? '#fff9e9' : '#d6dad9', x + j * 60 + 17, 42 + k * 92, 52, 84);
    rect('#615e59', x, 410, 266, 25);
    rect('#56534f', x, 0, 22, 768);
    rect('#c7bfb4', x + 22, 0, 10, 768);
    for (let j = 0; j < 8; j++)
      rect(
        random() > 0.4 ? '#5c5955' : '#746454',
        x + random() * 218,
        590 + random() * 134,
        random() * 135,
        200,
      );
  }
  blurWall(c);
  c.resetTransform();
  c.globalCompositeOperation = 'destination-in';
  const haze = c.createLinearGradient(0, 162, 0, canvas.height);
  haze.addColorStop(0, '#000');
  haze.addColorStop(1, 'transparent');
  c.fillStyle = haze;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export function stage(scene: T.Scene, reflection: T.Texture) {
  scene.background = new T.Color(0.228, 0.205, 0.185);
  const travel = { value: 0 };
  const wall = warehouse();
  const back = new T.Mesh(
    new T.PlaneGeometry(130, 34),
    new T.MeshBasicMaterial({ map: wall, toneMapped: false, transparent: true, color: 0xddd8d5 }),
  );
  wall.repeat.x = 130 / 24;
  wall.repeat.y = 34 / 5.45;
  back.position.set(0, 17, -11);
  scene.add(back);
  const floor = new T.Mesh(
    new T.PlaneGeometry(140, 140),
    new T.ShaderMaterial({
      uniforms: { grit: { value: noise }, mirror: { value: reflection }, travel },
      vertexShader: `
      varying vec4 clip;
      varying vec2 ground;
      void main(){
        ground=position.xy;
        clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_Position=clip;
      }`,
      fragmentShader: `
      varying vec4 clip;
      varying vec2 ground;
      uniform sampler2D grit,mirror;
      uniform float travel;
      float n(vec2 p){return texture2D(grit,p).r-.5;}
      void main(){
        vec2 p=ground+vec2(travel,0.);
        float large=n(p*.08), mid=n(p*.42), fine=n(p*1.77);
        float pits=smoothstep(.22,.45,fine+.48*mid);
        float rough=large*.13+mid*.17+fine*.19-pits*.085;
        vec3 base=vec3(.32,.288,.257)+rough;
        base+=vec3(.13,.135,.14)*smoothstep(.0,7.,ground.y);
        base+=.065*sin(p.x*1.3+large*.32);
        vec2 screen=clip.xy/clip.w*.5+.5;
        float falloff=smoothstep(.08,2.4,-ground.y);
        vec2 wobble=vec2(fine,mid+fine)*(.006+.042*falloff);
        vec4 reflected=texture2D(mirror,screen+wobble,.6+falloff*2.5);
        vec3 color=base+(reflected.rgb-base*reflected.a)*(.72-.38*falloff);
        color=mix(color,vec3(.228,.205,.185),smoothstep(3.,11.,ground.y));
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  return (distance: number) => {
    wall.offset.x = distance / 24;
    travel.value = distance;
  };
}

export function shadow(parent: T.Object3D, w: number, d: number, strength: number) {
  const patch = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: strength } },
      vertexShader: `varying vec2 v; void main(){v=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 v; uniform float strength;
      void main(){gl_FragColor=vec4(.051,.035,.02,strength*exp(-dot(v,v)*19.));}`,
    }),
  );
  patch.rotation.x = -Math.PI / 2;
  patch.position.y = 0.003;
  patch.layers.set(1);
  parent.add(patch);
  return patch;
}
