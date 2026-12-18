import { Vector3, Plane, Triangle } from 'three';
import { expect, it } from 'vitest';
import { buildHouseNet, evaluateFoldedPoint, generateHouseSpec } from '../src/origamiHouseNet';
import { foldAnchors, foldSchedule, loweredRoofSpan } from '../src/towerFold';
import { foldProgress, foldTime } from '../src/towerPacking';

// Convex tower flaps can meet along a crease, but no edge may pierce another face.
function crosses(edge: Vector3[], face: Vector3[]) {
  const plane = new Plane().setFromCoplanarPoints(face[0], face[1], face[2]);
  return edge.some((a, i) => {
    const b = edge[(i + 1) % edge.length];
    const da = plane.distanceToPoint(a), db = plane.distanceToPoint(b);
    if (da * db >= 0 || Math.min(Math.abs(da), Math.abs(db)) < 1e-6) return false;
    const hit = a.clone().lerp(b, da / (da - db));
    for (let k = 2; k < face.length; k++) {
      if (new Triangle(face[0], face[k - 1], face[k]).containsPoint(hit)) return true;
    }
    return false;
  });
}

for (const roofType of ['flat', 'gable', 'mansard', 'hip', 'spire'] as const) {
  it(`keeps ${roofType} roof edges clear until touchdown from every anchor`, () => {
    const net = buildHouseNet({
      ...generateHouseSpec(1, { houses: 1, topology: 'cross', roofType }),
      W: 30, D: 30, H: 26, parapetH: 0, mansardLip: 0, gableProfile: 'classic',
      pitch: roofType === 'mansard' ? 1.05 : roofType === 'spire' ? .96 : .61,
      mansardRatio: roofType === 'mansard' ? .62 : 0,
    });
    const anchors = foldAnchors(net, 3, 1701);
    expect(anchors).toEqual(foldAnchors(net, 3, 1701));
    expect(new Set(anchors.map(id => net.panelMap.get(id)?.stage)).size).toBe(2);
    const roofs = net.panels.filter(p => p.stage === 'roof');
    for (const anchor of net.panels.filter(p => p.stage !== 'cap')) {
      const schedule = foldSchedule(net, anchor.id);
      for (let frame = 0; frame <= 60; frame++) {
        const t = foldTime(frame / 60);
        const common = foldProgress(t);
        const pose = new Map(schedule.map(p => [p.id, p.progress(t, common)]));
        if (frame === 0 || frame === 60) {
          expect([...pose.values()].every(value => value === frame / 60)).toBe(true);
        }
        const panels = net.panels.filter(p => p.stage === 'cap' || p.stage === 'roof');
        const faces = panels.map(p => p.poly.map(pt =>
          new Vector3(...evaluateFoldedPoint(net, p.id, pt, id => pose.get(id)!))));
        for (const [i, face] of faces.entries()) {
          for (const [j, edge] of faces.entries()) {
            if (i !== j && crosses(edge, face)) {
              throw new Error(`${anchor.id}: ${panels[j].id} pierced ${panels[i].id} at frame ${frame}`);
            }
          }
        }
        // Each flap approaches its closed seam from the outside.
        for (const roof of roofs) {
          const axis = roof.parent === 'left' || roof.parent === 'right' ? 0 : 2;
          const sign = roof.parent === 'left' || roof.parent === 'back' ? -1 : 1;
          for (const point of roof.poly) {
            const current = evaluateFoldedPoint(net, roof.id, point, id => pose.get(id)!);
            const closed = evaluateFoldedPoint(net, roof.id, point);
            if ((current[axis] - closed[axis]) * sign < -1e-6) {
              throw new Error(`${anchor.id} / ${roof.id} passed its seam at frame ${frame}`);
            }
          }
        }
      }
    }
  });
}

it('keeps the four roof tips at the centre when flattening for another landing', () => {
  for (const pitch of [.5, .61, .72, .96]) {
    const slope = 15 / Math.cos(pitch);
    for (let frame = 0; frame <= 60; frame++) {
      const t = frame / 60;
      const run = slope * loweredRoofSpan(pitch, t) * Math.cos(pitch * (1 - t));
      expect(run).toBeCloseTo(15, 8);
    }
  }
});
