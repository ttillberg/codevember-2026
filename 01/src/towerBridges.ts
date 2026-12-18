import type { Visible } from './towerVisibility';
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { MM } from './origamiHouseNet';
import type { WallOpening } from './origamiPaperMesh';
import { trim } from './towerDetails';
import { stairLights, streetPosts } from './towerLanterns';

const up = new THREE.Vector3(0, 1, 0);
const box = new THREE.BoxGeometry();
const width = 0.55;

export function building(matrix: THREE.Matrix4, openings: WallOpening[], height: number, roofHeight = height) {
  const scale = matrix.getMaxScaleOnAxis();
  const rotation = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().extractRotation(matrix));
  const bounds = new OBB(new THREE.Vector3(0, height / 2, 0).applyMatrix4(matrix),
    new THREE.Vector3(1.5, height / 2, 1.5).multiplyScalar(scale), rotation);
  const ports = openings.map(o => {
    const k = ['front', 'right', 'back', 'left'].indexOf(o.panel);
    const normal = new THREE.Vector3(0, 0, 1).applyAxisAngle(up, k * Math.PI / 2);
    const tangent = new THREE.Vector3().crossVectors(up, normal);
    const point = normal.clone().multiplyScalar(1.5).addScaledVector(tangent,
      o.u * MM * (k === 1 || k === 2 ? -1 : 1));
    point.y = Math.max(0.06, o.bottom * MM - 0.035);
    point.applyMatrix4(matrix);
    normal.applyMatrix3(rotation);
    return { point, normal, end: point.clone().addScaledVector(normal, 0.39), used: false };
  });
  const envelope = bounds.clone();
  envelope.halfSize.y = roofHeight * scale / 2;
  envelope.center.y += envelope.halfSize.y - bounds.halfSize.y;
  return { bounds, envelope, ports, links: 0 };
}
type House = ReturnType<typeof building>;
type Port = House['ports'][number];

function span(a: Port, b: Port) {
  const delta = b.end.clone().sub(a.end);
  const rise = delta.y;
  delta.y = 0;
  const run = delta.length();
  if (run < 0.72 || run > 3.65 || Math.abs(rise) > run * 0.77) return;
  const x = delta.normalize();
  if (a.normal.dot(x) < -0.04 || b.normal.dot(x) > 0.04) return;
  const z = new THREE.Vector3().crossVectors(x, up);
  const basis = new THREE.Matrix4().makeBasis(x, up, z);
  const center = a.end.clone().lerp(b.end, 0.5);
  center.y += 0.23;
  const bounds = new OBB(center, new THREE.Vector3(run / 2, Math.abs(rise) / 2 + 0.34, width / 2),
    new THREE.Matrix3().setFromMatrix4(basis));
  return { a, b, rise, run, bounds, basis: basis.setPosition(a.end) };
}
type Span = NonNullable<ReturnType<typeof span>>;

export function findSpan(house: House, houses: House[], occupied: OBB[]) {
  let best: { route: Span; neighbor: House } | undefined;
  let score = -Infinity;
  for (const neighbor of houses) {
    if (neighbor === house || neighbor.links >= 3) continue;
    const d = house.bounds.center.distanceTo(neighbor.bounds.center);
    if (d < 2.6 || d > 7.5) continue;
    for (const a of house.ports) for (const b of neighbor.ports) {
      if (a.used || b.used) continue;
      const route = span(a, b);
      if (!route) continue;
      const { center } = route.bounds;
      const rank = Math.hypot(center.x, center.z) - Math.abs(route.run - 1.85) - neighbor.links * 0.45;
      if (rank <= score || occupied.some(box => box.intersectsOBB(route.bounds))) continue;
      if (houses.some(h => h.bounds.intersectsOBB(route.bounds))) continue;
      best = { route, neighbor };
      score = rank;
    }
  }
  return best;
}

// Two concertinas, each with an even number of leaves. Alternating
// crease angles cancel in pairs, so the tips meet at the exact midpoint.
function drawbridge(route: Span) {
  const { a, b, rise, run, basis } = route;
  const stepped = Math.abs(rise) > 0.27;
  const slope = Math.atan2(rise, run);
  const length = Math.hypot(run, rise);
  const count = 4 * Math.ceil(Math.max(length / 1.65, Math.abs(rise) / 0.8));
  const pitch = length / count;
  const matrices = new Float32Array((count * 7 + 2) * 16);
  const m = new THREE.Matrix4();
  const size = new THREE.Vector3();
  // Compress the folded packet across the sill, preserving its length
  // along the wall. Open it before the individual leaves pull apart.
  const packet = new THREE.Matrix4();
  const squash = new THREE.Matrix4();
  let n = 0;
  function piece(parent: THREE.Matrix4, x: number, y: number, z: number,
    w: number, h: number, d: number, angle = 0) {
    m.makeRotationZ(angle).scale(size.set(w, h, d)).setPosition(x, y, z).premultiply(parent).premultiply(packet);
    m.toArray(matrices, n++ * 16);
  }
  const ends = [a, b].map(p => new THREE.Matrix4().makeRotationY(Math.atan2(p.normal.x, p.normal.z))
    .setPosition(p.point));
  function pose(t: number) {
    n = 0;
    const unfold = THREE.MathUtils.smoothstep(t, 0, 0.28);
    const sill = Math.PI / 2 * THREE.MathUtils.smoothstep(t, 0, 0.36);
    const bend = Math.PI / 2 * (1 - THREE.MathUtils.smoothstep(t, 0.28, 0.84));
    const rails = THREE.MathUtils.smoothstep(t, 0.73, 1);
    for (const i of [0, 1]) {
      const sign = i ? -1 : 1;
      const end = ends[i];
      if (unfold === 1) packet.identity();
      else {
        const thickness = 0.001 + 0.999 * unfold;
        packet.copy(end).multiply(squash.makeScale(1, thickness, thickness))
          .multiply(squash.copy(end).invert());
      }
      const landing = new THREE.Matrix4().makeRotationX(sill - Math.PI / 2).premultiply(end);
      piece(landing, 0, -0.024, 0.23, 0.68, 0.048, 0.62);
      const tip = new THREE.Vector3(0, 0, 0.39).applyMatrix4(landing);
      const leaf = new THREE.Matrix4();
      const edge = new THREE.Matrix4();
      const rail = new THREE.Matrix4();
      for (let j = 0; j < count / 2; j++) {
        const angle = slope + sign * (j % 2 ? -bend : bend);
        leaf.copy(basis).setPosition(tip);
        const dx = sign * pitch * Math.cos(angle), dy = sign * pitch * Math.sin(angle);
        piece(leaf, dx / 2, dy / 2 - 0.024, 0,
          (stepped ? run / count : pitch) + 0.004, 0.048, width, stepped ? angle - slope : angle);
        for (const side of [-1, 1]) {
          edge.makeRotationZ(angle).setPosition(0, -0.048, side * width / 2).premultiply(leaf);
          piece(edge, sign * pitch / 2, 0, 0, pitch, stepped ? 0.14 : 0.06, 0.035);
          rail.makeRotationX(-side * (1 - rails) * Math.PI / 2).premultiply(edge);
          piece(rail, sign * pitch / 2, 0.35, 0, pitch, 0.042, 0.035);
          piece(rail, sign * pitch / 2, 0.175, 0, 0.032, 0.35, 0.032);
        }
        tip.set(dx, dy, 0).applyMatrix4(leaf);
      }
    }
  }
  return { matrices, pose };
}

// Score each facade in tower coordinates, since the landing can be
// rotated independently of the plot. Only use outward-facing clear space.
export function sidewalkSide(house: House, width: number, depth: number, occupied: Iterable<OBB>) {
  const { center, rotation, halfSize } = house.bounds;
  const radial = new THREE.Vector3(center.x, 0, center.z).normalize();
  const scale = halfSize.x / 1.5;
  const around = [...occupied];
  let best = 0.5;
  let side = -1;
  for (let k = 0; k < 4; k++) {
    const normal = new THREE.Vector3(0, 0, 1).applyAxisAngle(up, k * Math.PI / 2).applyMatrix3(rotation);
    const score = normal.dot(radial);
    if (score <= best) continue;
    const origin = center.clone().addScaledVector(normal, halfSize.z + scale * (0.08 + depth / 2));
    origin.y += 0.28 * scale - halfSize.y;
    const region = new OBB(origin, new THREE.Vector3(width / 2, 0.25, depth / 2).multiplyScalar(scale),
      new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(
        new THREE.Vector3().crossVectors(up, normal), up, normal)));
    if (around.some(other => other.intersectsOBB(region))) continue;
    best = score;
    side = k;
  }
  return side;
}

export function bridgeNetwork(tower: THREE.Group, castShadow = true) {
  const houses = new Set<House>();
  const pending = new Set<OBB>();
  type Link = ReturnType<typeof drawbridge> & {
    offset: number; route: Span; from: House; to: House; t: number; retract: boolean;
  };
  const links = new Set<Link>();
  const bulbs = stairLights(tower);
  const strings = new Set<{ a: THREE.Vector3; b: THREE.Vector3; start: number }>();
  const railA = new THREE.Vector3(), railB = new THREE.Vector3();
  const lamps = streetPosts(tower, 1024, .57);
  const side = new THREE.Vector3(), foot = new THREE.Vector3();
  // All treads and rails share a unit box. Store each link's pose locally
  // so culling never forces us to recompute the hinges of a settled bridge.
  let batch: THREE.InstancedMesh | undefined;
  const shown: Link[] = [];
  function allocate(count: number) {
    if (batch && count <= batch.instanceMatrix.count) return batch;
    batch?.removeFromParent();
    batch?.dispose();
    batch = new THREE.InstancedMesh(box, trim, THREE.MathUtils.ceilPowerOfTwo(count));
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    batch.castShadow = castShadow;
    batch.receiveShadow = true;
    batch.frustumCulled = false;
    tower.add(batch);
    for (const link of shown) link.offset = -1;
    return batch;
  }
  function remove(link: Link) {
    link.from.links--;
    link.to.links--;
    link.route.a.used = link.route.b.used = false;
    links.delete(link);
  }
  return {
    houses,
    settledBounds: () => Array.from(houses, h => h.envelope),
    sidewalk(house: House, width: number, depth: number) {
      return sidewalkSide(house, width, depth, [
        ...pending, ...Array.from(houses, h => h.bounds), ...Array.from(links, link => link.route.bounds),
      ]);
    },
    reserve(bounds: OBB) {
      pending.add(bounds);
      for (const link of links) if (link.route.bounds.intersectsOBB(bounds)) link.retract = true;
    },
    land(house: House, road: OBB[] = []) {
      pending.delete(house.bounds);
      houses.add(house);
      const match = findSpan(house, [...houses], [...road, ...pending, ...Array.from(links, link => link.route.bounds)]);
      if (match) {
        const { route, neighbor } = match;
        const bridge = drawbridge(route);
        bridge.pose(0);
        house.links++;
        neighbor.links++;
        route.a.used = route.b.used = true;
        links.add({ ...bridge, offset: -1, route, from: house, to: neighbor, t: 0, retract: false });
      }
      return () => {
        houses.delete(house);
        for (const link of links) if (link.from === house || link.to === house) remove(link);
      };
    },
    rail(a: THREE.Vector3, b: THREE.Vector3, start: number) {
      const string = { a, b, start };
      strings.add(string);
      return () => strings.delete(string);
    },
    cull(visible: Visible, night = true, time = 0) {
      lamps.reset();
      shown.length = 0;
      let floats = 0;
      for (const link of links) {
        const { route, t } = link;
        const { bounds, rise, basis, a, b } = route;
        if (!visible(bounds.center, bounds.halfSize.length() + 1)) {
          link.offset = -1;
          continue;
        }
        if (trim.visible) {
          shown.push(link);
          floats += link.matrices.length;
        } else {
          link.offset = -1;
        }
        if (!night || Math.abs(rise) <= .27 || t <= .73) continue;
        side.setFromMatrixColumn(basis, 2);
        const open = THREE.MathUtils.smoothstep(t, .73, 1);
        // Hang the string between the actual hinged lamp caps.
        for (const sign of [-1, 1]) {
          foot.copy(sign > 0 ? a.end : b.end);
          foot.y -= .025;
          lamps.add(foot, side, up, sign * width / 2, open, sign > 0 ? railA : railB);
        }
        if (t > .84) bulbs.add(railA, railB, THREE.MathUtils.smoothstep(t, .84, 1), true);
      }
      if (night) {
        lamps.upload();
        for (const { a, b, start } of strings) {
          if (visible(a, a.distanceTo(b))) bulbs.add(a, b, THREE.MathUtils.smoothstep(time-start, 0, .35));
        }
      }
      bulbs.upload();
      if (!floats) {
        if (batch) batch.visible = false;
        return;
      }
      const mesh = allocate(floats / 16);
      mesh.visible = true;
      mesh.count = floats / 16;
      let offset = 0, first = floats, end = 0;
      for (const link of shown) {
        if (link.offset !== offset) {
          mesh.instanceMatrix.array.set(link.matrices, offset);
          link.offset = offset;
          first = Math.min(first, offset);
          end = offset + link.matrices.length;
        }
        offset += link.matrices.length;
      }
      if (end > first) {
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(first, end - first);
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    syncPose() {
      for (const link of links) {
        link.pose(link.t);
        link.offset = -1;
      }
    },
    advance(dt: number, draw = true) {
      for (const link of links) {
        if (link.retract && link.t <= 0) { remove(link); continue; }
        if (!link.retract && link.t >= 1) continue;
        link.t = THREE.MathUtils.clamp(link.t + dt * (link.retract ? -1.1 : 0.66), 0, 1);
        if (draw) link.pose(link.t);
        link.offset = -1;
      }
    },
  };
}
