import { MathUtils } from 'three';
import type { BuiltHouseNet } from './origamiHouseNet';
import { chooseFoldAnchorPanel } from './origamiPaperMesh';
import { foldProgress } from './towerPacking';

export function foldAnchors(net: BuiltHouseNet, index: number, seed: number) {
  const first = chooseFoldAnchorPanel(net, index, seed);
  for (let k = 1; k <= 16; k++) {
    const next = chooseFoldAnchorPanel(net, index + k * 101, seed);
    if (next.kind !== first.kind) return [first.panelId, next.panelId];
  }
  return [first.panelId, first.kind === 'floor' ? 'front' : 'base'];
}

// Cross nets wrap from the pinned face towards the opposite wall.
// Keep the roof outside the walls until the supporting faces are upright.
export function foldSchedule(net: BuiltHouseNet, anchor: string) {
  const sides = ['front', 'right', 'back', 'left'];
  const face = net.panelMap.get(anchor)!;
  const start = sides.indexOf(face.stage === 'roof' ? face.parent! : anchor);
  const rank = (id: string) => {
    if (start < 0) return 1;
    const distance = Math.abs(sides.indexOf(id) - start);
    return Math.min(distance, 4 - distance);
  };
  return net.panels.filter(p => p.parent !== null).map(({ id, stage, parent }) => {
    const order = rank(stage === 'wall' ? id : parent!);
    const end = .62 + .10 * order;
    const span = net.spec.roofType === 'flat';
    return {
      id,
      progress(t: number, common: ReturnType<typeof foldProgress>) {
        if (stage === 'wall') return MathUtils.smoothstep(t ** 1.15, 0, end);
        if (stage === 'cap') return common.cap;
        // A wide lid must also clear the far wall. Give a pinned roof
        // a shallow initial crease so the sheet starts wrapping around it.
        const ready = MathUtils.smoothstep(t, .35, span ? .82 : end);
        const lead = id === anchor ? .22 * MathUtils.smoothstep(t, .08, .68) : 0;
        const close = common.roof * (order === 0 ? 1 : order === 1 ? t : t * t);
        return lead + (1 - lead) * ready * close;
      },
    };
  });
}

// Keep the horizontal run from the eave to the centre constant.
export function loweredRoofSpan(pitch: number, progress: number) {
  return Math.cos(pitch) / Math.cos(pitch * (1 - progress));
}
