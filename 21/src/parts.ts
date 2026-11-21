// The construction set: strips with holes, bolts, nuts, wheels. One unit is the hole pitch.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const PITCH = 1;
export const THICK = 0.09;
const HOLE = 0.2;

// a small seeded random, so the wear is the same on every load
let seed = 21;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

function canvasTexture(size: number, draw: (c: CanvasRenderingContext2D) => void, srgb = false): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Used, enamelled sheet metal: paint with chips and scratches down to the steel. One texture square is 4 units. */
function paint(color: string): THREE.MeshStandardMaterial {
  const S = 512;
  const wear: { x: number; y: number; r: number; scratch?: [number, number] }[] = [];
  for (let i = 0; i < 60; i++) wear.push({ x: rnd() * S, y: rnd() * S, r: 1 + rnd() * rnd() * 7 });
  for (let i = 0; i < 24; i++) wear.push({ x: rnd() * S, y: rnd() * S, r: 0.5 + rnd() * 0.6, scratch: [(rnd() - 0.5) * 90, (rnd() - 0.5) * 90] });
  const marks = (c: CanvasRenderingContext2D, ink: string) => {
    c.fillStyle = c.strokeStyle = ink;
    c.lineCap = 'round';
    for (const m of wear) {
      // drawn nine times over, so it tiles
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        c.beginPath();
        if (m.scratch) {
          c.lineWidth = m.r;
          c.moveTo(m.x + ox, m.y + oy);
          c.lineTo(m.x + ox + m.scratch[0], m.y + oy + m.scratch[1]);
          c.stroke();
        } else {
          c.ellipse(m.x + ox, m.y + oy, m.r, m.r * 0.6, m.x, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
  };
  const map = canvasTexture(S, (c) => {
    c.fillStyle = color;
    c.fillRect(0, 0, S, S);
    // the paint is not even: darker and lighter patches
    for (let i = 0; i < 260; i++) {
      c.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.045)';
      c.beginPath();
      c.arc(rnd() * S, rnd() * S, 6 + rnd() * 40, 0, Math.PI * 2);
      c.fill();
    }
    marks(c, '#a3a6a9');
  }, true);
  // green channel roughness, blue channel metalness: paint is dull and not metal, a chip is bright steel
  const orm = canvasTexture(S, (c) => {
    c.fillStyle = 'rgb(0,125,0)';
    c.fillRect(0, 0, S, S);
    for (let i = 0; i < 500; i++) {
      c.fillStyle = `rgba(0,${rnd() < 0.5 ? 60 : 200},0,0.12)`;
      c.beginPath();
      c.arc(rnd() * S, rnd() * S, 2 + rnd() * 14, 0, Math.PI * 2);
      c.fill();
    }
    marks(c, 'rgb(0,120,255)');
  });
  map.repeat.set(0.25, 0.25);
  orm.repeat.set(0.25, 0.25);
  return new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 });
}

/** The felt the pieces lie on: fibres, fading into the page at its rim. */
export function felt(): THREE.MeshStandardMaterial {
  const S = 512;
  const map = canvasTexture(S, (c) => {
    c.fillStyle = '#b3ad9e';
    c.fillRect(0, 0, S, S);
    c.lineWidth = 1;
    for (let i = 0; i < 9000; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const a = rnd() * Math.PI;
      const l = 3 + rnd() * 9;
      c.strokeStyle = rnd() < 0.5 ? 'rgba(90,84,70,0.16)' : 'rgba(255,252,244,0.2)';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      c.stroke();
    }
  }, true);
  map.repeat.set(9, 9);
  const fade = canvasTexture(256, (c) => {
    const g = c.createRadialGradient(128, 128, 20, 128, 128, 128);
    g.addColorStop(0, '#fff');
    g.addColorStop(1, '#000');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
  fade.wrapS = fade.wrapT = THREE.ClampToEdgeWrapping;
  return new THREE.MeshStandardMaterial({ map, alphaMap: fade, transparent: true, roughness: 1, color: 0xdadada });
}

export const mat = {
  blue: paint('#1d55c4'),
  sky: paint('#2a86e2'),
  brown: paint('#4a2a22'),
  steel: new THREE.MeshStandardMaterial({ color: 0xc9cbce, metalness: 1, roughness: 0.34 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1b1b1d, metalness: 0.6, roughness: 0.5 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x121214, roughness: 0.75 }),
};

/** A closed outline with every corner rounded by r. */
function rounded(pts: [number, number][], r: number): THREE.Shape {
  const s = new THREE.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = new THREE.Vector2(...pts[i]);
    const a = new THREE.Vector2(...pts[(i + n - 1) % n]);
    const b = new THREE.Vector2(...pts[(i + 1) % n]);
    const ra = Math.min(r, p.distanceTo(a) / 2);
    const rb = Math.min(r, p.distanceTo(b) / 2);
    const from = p.clone().add(a.sub(p).normalize().multiplyScalar(ra));
    const to = p.clone().add(b.sub(p).normalize().multiplyScalar(rb));
    if (i === 0) s.moveTo(from.x, from.y);
    else s.lineTo(from.x, from.y);
    s.quadraticCurveTo(p.x, p.y, to.x, to.y);
  }
  s.closePath();
  return s;
}

// sheet parts: the edge is rounded over most of the thickness
const EDGE = 0.03;
const sheet = { depth: THICK - EDGE * 2, bevelEnabled: true, bevelSize: EDGE, bevelThickness: EDGE, bevelSegments: 4, curveSegments: 24 };

function shadowed<T extends THREE.Object3D>(o: T): T {
  o.traverse((c) => {
    c.castShadow = true;
    c.receiveShadow = true;
  });
  return o;
}

/** A flat strip of n holes along x, lying in the xz plane, centred, its corners cut. */
export function strip(n: number, material: THREE.Material, width = 1): THREE.Mesh {
  const hl = (n * PITCH) / 2;
  const hw = width / 2;
  const c = 0.28; // corner cut
  const s = rounded(
    [[-hl + c, -hw], [hl - c, -hw], [hl, -hw + c], [hl, hw - c], [hl - c, hw], [-hl + c, hw], [-hl, hw - c], [-hl, -hw + c]],
    0.12,
  );
  for (let i = 0; i < n; i++) {
    const h = new THREE.Path();
    h.absarc(-hl + PITCH / 2 + i * PITCH, 0, HOLE, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, sheet);
  g.translate(0, 0, -sheet.depth / 2);
  g.rotateX(-Math.PI / 2);
  return shadowed(new THREE.Mesh(g, material));
}

/** A socket cap bolt: the underside of its head at the origin, the shank down −y. The socket is a real hex hole. */
export function bolt(length = 0.8, head = 0.3): THREE.Group {
  const g = new THREE.Group();
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(head * 1.25, head * 1.3, 0.06, 32), mat.steel);
  flange.position.y = 0.03;
  const ring = new THREE.Shape();
  ring.absarc(0, 0, head * 0.92 - 0.02, 0, Math.PI * 2, false);
  const hex = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    const a = -(i / 6) * Math.PI * 2;
    const x = Math.cos(a) * head * 0.52;
    const y = Math.sin(a) * head * 0.52;
    if (i === 0) hex.moveTo(x, y);
    else hex.lineTo(x, y);
  }
  hex.closePath();
  ring.holes.push(hex);
  const capGeo = new THREE.ExtrudeGeometry(ring, {
    depth: 0.18,
    bevelEnabled: true,
    bevelSize: 0.04,
    bevelThickness: 0.04,
    bevelSegments: 4,
    curveSegments: 32,
  });
  capGeo.rotateX(-Math.PI / 2);
  const cap = new THREE.Mesh(capGeo, mat.steel);
  cap.position.y = 0.06 + 0.04;
  const pit = new THREE.Mesh(new THREE.CylinderGeometry(head * 0.6, head * 0.6, 0.1, 6), mat.dark);
  pit.position.y = 0.06 + 0.05;
  const shank = threaded(length, 0.16);
  shank.position.y = -length / 2;
  g.add(flange, cap, pit, shank);
  return shadowed(g);
}

/** A threaded rod along y, centred: stacked ridges read as a thread. */
export function threaded(length: number, r = 0.13): THREE.Mesh {
  const pitch = 0.07;
  const n = Math.max(1, Math.round(length / pitch));
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -length / 2)];
  for (let i = 0; i <= n; i++) {
    const y = -length / 2 + (i / n) * length;
    pts.push(new THREE.Vector2(r * 0.82, y));
    if (i < n) pts.push(new THREE.Vector2(r, y + length / n / 2));
  }
  pts.push(new THREE.Vector2(0, length / 2));
  return shadowed(new THREE.Mesh(new THREE.LatheGeometry(pts, 20), mat.steel));
}

/** A coil spring along y, centred. */
export function spring(length: number, r = 0.2, turns = 5, wire = 0.035): THREE.Mesh {
  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(t: number, target = new THREE.Vector3()) {
      const a = t * turns * Math.PI * 2;
      return target.set(Math.cos(a) * r, (t - 0.5) * length, Math.sin(a) * r);
    }
  }
  return shadowed(new THREE.Mesh(new THREE.TubeGeometry(new Helix(), turns * 24, wire, 8), mat.steel));
}

/** A washer, its axis y, centred. */
export function washer(r = 0.32, h = 0.04): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32), mat.steel));
}

/** A flat plate cut from an outline in the xy plane, standing (its normal z), with round holes [x, y, r]. */
export function plate(outline: [number, number][], holes: [number, number, number][], material: THREE.Material): THREE.Mesh {
  const s = rounded(outline, 0.12);
  for (const [x, y, r] of holes) {
    const h = new THREE.Path();
    h.absarc(x, y, r, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, sheet);
  g.translate(0, 0, -sheet.depth / 2);
  return shadowed(new THREE.Mesh(g, material));
}

/** A hex nut, its axis y, centred. */
export function nut(r = 0.3, h = 0.2): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 6), mat.steel));
}

/** A balloon tyre on a steel hub, its axle along z, centred. */
export function wheel(radius = 0.75): THREE.Group {
  const g = new THREE.Group();
  const tube = radius * 0.44;
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(radius - tube, tube, 24, 64), mat.rubber);
  tyre.scale.z = 1.05;
  const seam = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.004, 0.012, 6, 64), mat.rubber);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.4, radius * 0.4, tube * 1.5, 32), mat.steel);
  hub.rotation.x = Math.PI / 2;
  g.add(tyre, seam, hub);
  return shadowed(g);
}

export function box(x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  return shadowed(new THREE.Mesh(new RoundedBoxGeometry(x, y, z, 4, Math.min(0.06, Math.min(x, y, z) * 0.48)), material));
}

export function rod(length: number, r = 0.13, material: THREE.Material = mat.steel): THREE.Mesh {
  return shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 16), material));
}
