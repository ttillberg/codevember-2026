// Squares of cloth, loose in a glass box over nine fans. All of it on the GPU, in two compute passes per substep:
//   integrate  gravity and air drag against the flow field, then a predicted position
//   solve      one Jacobi sweep of the distance constraints, the container, and the velocity that follows
// The grid is implicit: a vertex finds its neighbours from its own index, so there are no spring lists.
// The cloths lie one after the other in the same buffers and each keeps to its own stretch of them.
import * as THREE from 'three/webgpu';
import {
  Fn, If, Loop, abs, clamp, cos, cross, dot, exp, mix, select, float, instanceIndex, instancedArray, int, length, max, min, sin, smoothstep, uniform, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';

export const N = 88; // vertices per side
export const SIZE = 0.72; // side of the cloth, the box being 2 across
export const HALF = 1; // the box: -HALF … HALF on every axis
export const FLOOR = -HALF; // the plate the fans sit in
export const GRID = 3; // fans per side
export const FANS = GRID * GRID;
export const PITCH = (2 * HALF) / GRID;
/** Where fan i stands: row 0 is the far one (-z), column 0 the left one (-x). */
export const fanAt = (i: number) => [((i % GRID) - (GRID - 1) / 2) * PITCH, (Math.floor(i / GRID) - (GRID - 1) / 2) * PITCH];
const MARGIN = 0.012;
// the net over the fans stands this far over the plate, and is the floor the cloth comes down on
export const NET = new URLSearchParams(location.search).has('drum') ? 0 : 0.09;
const COUNT = N * N; // vertices in one cloth
/** How many cloths, ?cloths=1 … 8. */
export const CLOTHS = Math.min(Math.max(Math.round(Number(new URLSearchParams(location.search).get('cloths')) || 4), 1), 8);
const TOTAL = COUNT * CLOTHS;
const REST = SIZE / (N - 1);

/** ?drum: not a box over fans but a tumble dryer. A drum on its side that turns, the fans beside it, the tube from the door round to the back. */
export const DRUM = new URLSearchParams(location.search).has('drum');

export const SUBSTEPS = 24;
export const STEP = 1 / 60;

export const params = {
  gravity: uniform(9.8),
  dragN1: uniform(2.0), // air against the face of the cloth, linear
  dragN2: uniform(5.0), // and quadratic
  dragT: uniform(0.35), // air along it
  shear: uniform(0.4),
  bend: uniform(0.3),
  body: uniform(0.12), // how hard the cloth refuses to fold tighter than `slack` allows
  slack: uniform(0.82), // chord over arc: 1 is a board, 0.82 lets it curl to a radius of about half the span
  omega: uniform(1.5), // Jacobi over-relaxation; 2 is the edge
  jet: uniform(9), // a fan's column at the grille, m/s, at level 1
  jetWidth: uniform(0.4), // its radius there: wide enough that neighbours close ranks, or the cloth beds down in the gaps between them
  jetSpread: uniform(0.25), // how it widens with height, thinning as it does
  jetReach: uniform(0.6), // and how it tires: the height where it is down to a half
  spill: uniform(0.6), // under the lid a column turns outward
  draw: uniform(0.5), // by the floor air is drawn in towards a running fan
  turbulence: uniform(0.4),
  head: uniform(0), // radius of the ball sewn into the middle of the cloth; 0 for none, ?ball for 0.065
  gather: uniform(8), // rings of cloth past the wrap whose links only pull, so it can bunch up at the neck
  headDrag: uniform(20), // the ball in the air: its falling speed alone is sqrt(gravity / this)
  headMass: uniform(3), // how much heavier a stitch of the cap is than a stitch of cloth
  headStiff: uniform(0.5), // how hard the cap is held to the ball's shape, per substep
  touch: uniform(0.07), // cloth against cloth: how near a stitch may come to another cloth's markers; 0 and they pass through
  touchPush: uniform(0.35), // and how much of the way out it is moved, each time
  tube: uniform(0), // the air through the tube, m/s; the page eases it up to `TUBE_FLOW` and down to 0
  tubeReach: uniform(DRUM ? 0.2 : 0.4), // how far from the mouth the suction is down to a half
  tubeGrip: uniform(12), // in the tube the cloth is a plug, not a sail: it takes the air from every side
  spin: uniform(0), // the drum, rad/s. Under sqrt(gravity / HALF), about 3.1, the cloth falls off the top; over it, it is a centrifuge
  turn: uniform(0), // and how far it has turned
  geyser: uniform(0), // the fan in the tub's floor, m/s at its grille: the page lets it off every few seconds
  swirl: uniform(0.7), // how much of the drum's turning the air in it has: this is what flings cloth out that the wall never touched
  lifter: uniform(0.16), // how far the drum's three ribs stand in from its wall
  grip: uniform(40), // how fast cloth on the drum's wall takes the wall's speed, 1/s
  dizzyFrom: uniform(1.7), // m/s round the tub or the drum: over this a cloth is going round too fast for its liking
  swing: uniform(0), // the swing's angle from straight down as this frame starts, radians
  swingRate: uniform(0), // and how fast it is turning, rad/s: through the frame it goes on at that
  swingGrip: uniform(60), // how fast cloth lying on the swing takes its speed, 1/s
  swingRub: uniform(20), // and how fast it stops sliding along it
  poke: uniform(0), // a blast along a ray from the eye, m/s, same
  pokeFrom: uniform(new THREE.Vector3()),
  pokeDir: uniform(new THREE.Vector3(0, 0, -1)),
  time: uniform(0),
};

/** Each fan's level, 0 off, 1 the usual, and its puff: a burst in m/s on top of that. The page eases the one and lets the other die away. */
export const fanLevel = Array.from({ length: FANS }, () => uniform(0));
export const fanPuff = Array.from({ length: FANS }, () => uniform(0));
// the balloons (balloons.ts moves them): where each is, and in w how big. The cloth is kept out
export const BALLOON_SLOTS = 8;
export const balloonAt = uniformArray(Array.from({ length: BALLOON_SLOTS }, () => new THREE.Vector4(0, -99, 0, 0)), 'vec4');

const dt = uniform(STEP / SUBSTEPS);

/** ?tube=0 and there are no tubes: the box alone, or the drum alone. */
export const TUBE = new URLSearchParams(location.search).get('tube') !== '0';
/** The playground, which is what there is unless asked otherwise: the box over its fans, a second room beside it with a tub that turns in its lower half, a tube from the one's lid to the other's, and a long one with a spiral back. */
export const PARK = TUBE && !DRUM;
// The swing in the first room: a bar on two rods from the lid, going as a pendulum does. It minds nothing of the cloth,
// but a hand can take it (`swingHand`). `?swing=0` takes it away
export const SWING = PARK && new URLSearchParams(location.search).get('swing') !== '0';
export const SWING_AT = new THREE.Vector3(-0.3, HALF, 0.45); // the middle of its axle: to the front and the left, clear of the slide's mouth in the lid
export const SWING_LENGTH = 1.2;
export const SWING_HALF = 0.3; // half the bar, which lies along z
export const SWING_BAR = 0.03; // the bar's radius
export const SWING_ROD = 0.012; // and a rod's
export const SWING_ARC = 0.5; // how far it swings to each side, radians
export const SWING_RATE = Math.sqrt(9.8 / SWING_LENGTH);
export const SWING_MOST = [-0.6, 1.3]; // as far as it will go: to the wall on its left, and well up on its right
/** The page's hand on the swing: while it is `held`, the swing goes to `aim`, an angle from straight down. */
export const swingHand = { held: false, aim: 0 };
export const TUBE_RADIUS = 0.18;
const SLIDE_RADIUS = Number(new URLSearchParams(location.search).get('slide')) || TUBE_RADIUS / 2;
export const TUBE_FLOW = 5;
const WALL = HALF - MARGIN;

// The second room: a box like the first, `ROOM_X` to the right and half a metre lower, by `ROOM_Y`. In its own frame,
// above `DECK` it is a box; below, only the tub is room, a cone standing on its small end that turns about its own axis.
// On a screen that stands on end they are stacked, to be seen larger: the second under the first and half a room to
// the right of it, with air between the first one's plinth and its lid, so that it can still be looked into. Which it
// is is settled when the page is loaded (a phone turned on its side afterwards keeps the stack); ?stack=1 and
// ?stack=0 say so outright. Inside, each room is as it was, and its mouths where they were: only the tubes between
// them go another way
const stackAsked = new URLSearchParams(location.search).get('stack');
export const STACK = PARK && (stackAsked === null ? window.innerHeight > window.innerWidth * 1.25 : stackAsked !== '0');
const STACK_GAP = 0.5; // between the plinth under the first room, 0.34 high, and the second room's lid
export const ROOM_X = STACK ? 0.5 : 2.3;
export const ROOM_Y = STACK ? FLOOR - 0.34 - STACK_GAP - HALF : -0.5;
const ROOM = new THREE.Vector3(ROOM_X, ROOM_Y, 0);
// a mirror ball hangs in it, and the cloth goes round it
export const BALL_AT = new THREE.Vector3(ROOM_X - 0.5, ROOM_Y + HALF - 0.3, 0.5);
export const BALL = 0.13;
const SPLIT = ROOM_X / 2; // left of this is the first room's air, right of it the second's
const SPLIT_Y = (FLOOR + ROOM_Y + HALF) / 2; // and stacked, over this and under it
/** 1 where the air is that room's, the first (0) or the second (1), and 0 where it is the other's. */
const airOf = (p: any, room: number) => {
  const first = STACK ? p.y.greaterThan(SPLIT_Y) : p.x.lessThan(SPLIT);
  return select(room ? first.not() : first, float(1), float(0));
};
export const DECK = 0;
export const TUB_LOW = 0.3; // the tub's radius at its floor. Cloth going round at r climbs the wall once spin² r is over gravity / the slope, 15
export const TUB_RIM = 0.95; // and at the deck
const TUB_SLOPE = (TUB_RIM - TUB_LOW) / (DECK - FLOOR);

// The tubes. To the cloth a tube is one more place it may be: in a room, or within the tube's radius of its line.
// A line starts and ends a little inside the rooms it joins, so the mouths have no edge to it.
type Tube = {
  path: THREE.CatmullRomCurve3;
  from: THREE.Vector3; fromDir: THREE.Vector3; fromRoom: number; // where it takes the cloth in, which way, and in which room
  to: THREE.Vector3; toDir: THREE.Vector3; toRoom: number; // and where it lets it out
  draw?: number; // how much further than the others its mouth draws from
  blow?: THREE.Vector3; // which way the air leaves it, where that is not straight out of the wall
  radius: number; // of its bore
  funnel?: { wide: number; high: number }; // at the mouth it takes the cloth in by: that wide at the wall, the tube's own bore that far out
};
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const line = (points: number[][]) => new THREE.CatmullRomCurve3(points.map(([x, y, z]) => V(x, y, z)), false, 'centripetal');
// the long one leaves the second room by its right wall, just over the deck, climbs a spiral of one and three
// quarter turns, and goes round the back of both rooms into the first one's back wall, high up
const MOUTH = ROOM_Y + 0.4; // 0.4 over the deck: what the tub throws out hangs there, and has to be within reach
const TOP = 0.72; // where the spiral ends
// stacked it has three metres to climb, not one: a whole turn more
const TURNS = STACK ? 22 : 14; // eighths of a turn
const spiral: number[][] = [];
for (let k = 0; k <= TURNS; k++) {
  const a = -Math.PI / 2 + (k * Math.PI) / 4;
  spiral.push([ROOM_X + 1.65 + 0.42 * Math.cos(a), MOUTH + (k / TURNS) * (TOP - MOUTH), 0.42 + 0.42 * Math.sin(a)]);
}
// the slide twists up out of the first room's lid: one and a half turns of a corkscrew, its coils clear of each
// other. It begins a hand over the funnel's neck, so that the tube stands straight in the neck before it turns
const TWIST = 0.36;
const twist: number[][] = [];
for (let k = 1; k <= 12; k++) {
  const a = (-k * Math.PI) / 4;
  twist.push([0.3 + TWIST * Math.sin(a), 1.46 + (k / 12) * 0.56, -TWIST + TWIST * Math.cos(a)]);
}
// where the slide comes into the second room, in its back wall
const SLIDE_X = ROOM_X;
const SLIDE_Y = ROOM_Y + 0.45;
export const tubes: Tube[] = !TUBE
  ? []
  : DRUM
    ? [
        {
          // out by the door, over the top, back in at the back
          path: line([
            [0, 0, 0.8], [0, 0, 1], [0, 0, 1.35], [0.2, 0.4, 1.62], [0.3, 1, 1.5], [0.15, 1.42, 0.95], [-0.35, 1.5, 0.3],
            [0.3, 1.5, -0.4], [0.1, 1.42, -1.1], [0, 1, -1.55], [0, 0.4, -1.62], [0, 0, -1.35], [0, 0, -1], [0, 0, -0.8],
          ]),
          from: V(0, 0, HALF), fromDir: V(0, 0, 1), fromRoom: 0,
          to: V(0, 0, -HALF), toDir: V(0, 0, 1), toRoom: 0,
          radius: TUBE_RADIUS,
        },
      ]
    : [
        {
          // the slide: up through the first room's lid, a corkscrew over it, back over the long tube and down behind the second room,
          // then under the long tube and in through that room's back wall, half a metre over the deck: what comes
          // out is thrown across the tub. To the right of the middle, clear of the mirror ball and the stroboscope
          // Stacked, it comes down behind the first room, well behind the long tube's run there, and turns in
          path: line([
            [0.3, 0.8, 0], [0.3, 1, 0], [0.3, 1.1, 0], [0.3, 1.2, 0], [0.3, 1.3, 0], ...twist, [0.85, 2.02, -0.98],
            ...(STACK
              ? [[1.1, 1.62, -1.78], [1.12, 0.7, -2.2], [0.95, -0.5, -2.25], [0.7, -1.5, -2.15], [SLIDE_X, SLIDE_Y + 0.32, -1.98], [SLIDE_X, SLIDE_Y + 0.04, -1.7]]
              : [[1.3, 1.6, -1.75], [1.6, 0.8, -2.08], [SLIDE_X - 0.4, 0.2, -2], [SLIDE_X - 0.1, SLIDE_Y + 0.02, -1.75]]),
            [SLIDE_X, SLIDE_Y, -1.4], [SLIDE_X, SLIDE_Y, -1.2], [SLIDE_X, SLIDE_Y, -HALF], [SLIDE_X, SLIDE_Y, -0.8],
          ]),
          from: V(0.3, HALF, 0), fromDir: V(0, 1, 0), fromRoom: 0,
          to: V(SLIDE_X, SLIDE_Y, -HALF), toDir: V(0, 0, 1), toRoom: 1,
          blow: V(0, -0.75, 0.66), // down into the tub, not across it to the far wall
          draw: 1.25,
          radius: SLIDE_RADIUS, // half the long one's: the cloth goes through it as a rope
          funnel: { wide: 0.21, high: 0.15 }, // which a funnel on the lid gathers it into
        },
        {
          path: line([
            [ROOM_X + 0.8, MOUTH, 0], [ROOM_X + HALF, MOUTH, 0], [ROOM_X + 1.32, MOUTH, 0],
            ...spiral,
            // Stacked, the spiral stands nearer the first room, and the run behind that room is the shorter for it: it
            // goes straight back from the spiral first, and further back, so that there are two straight runs for
            // the cloths to lie in at the start
            ...(STACK
              ? [[ROOM_X + 1.23, TOP, -0.3], [ROOM_X + 1.23, 0.71, -0.8], [ROOM_X + 1.22, 0.69, -1.25], [ROOM_X + 0.9, 0.65, -1.72], [1, 0.57, -1.67], [0.6, 0.45, -1.52]]
              : [[3.53, TOP, -0.3], [3.55, 0.7, -0.95], [3.2, 0.64, -1.42], [2.5, 0.56, -1.45], [1.5, 0.46, -1.45], [0.6, 0.38, -1.45]]),
            [0, 0.33, -1.4], [-0.38, 0.3, -1.22], [-0.4, 0.3, -1], [-0.4, 0.3, -0.8],
          ]),
          from: V(ROOM_X + HALF, MOUTH, 0), fromDir: V(1, 0, 0), fromRoom: 1,
          draw: 1.6, // across half the room: what the tub's fan leaves hanging over its middle has to drift to this wall
          to: V(-0.4, 0.3, -HALF), toDir: V(0, 0, 1), toRoom: 0,
          radius: TUBE_RADIUS,
          funnel: { wide: 0.28, high: 0.16 }, // as the slide has: a funnel on the wall it leaves by
        },
      ];
// all their lines as one run of points, each tube's cut into pieces about 0.15 long; `joints` are where one tube's
// last point is followed by the next one's first, which is no piece of any tube
const tubePoints: THREE.Vector3[] = [];
const tubeBores: number[] = []; // and the bore of the tube each point is of
const joints: number[] = [];
for (const tube of tubes) {
  if (tubePoints.length) joints.push(tubePoints.length - 1);
  const points = tube.path.getSpacedPoints(Math.ceil(tube.path.getLength() / 0.15));
  tubePoints.push(...points);
  // a funnel is the bore narrowing over the first of the line's points past the wall. The bore of a piece runs
  // straight from the one at its first point to the one at its last, so the funnel is a cone to the cloth too
  const apart = tube.path.getLength() / (points.length - 1);
  tubeBores.push(...points.map((point, j) => {
    const { funnel } = tube;
    if (!funnel || j * apart > funnel.high + 0.5) return tube.radius;
    const out = point.clone().sub(tube.from).dot(tube.fromDir);
    return tube.radius + (funnel.wide - tube.radius) * THREE.MathUtils.clamp(1 - out / funnel.high, 0, 1);
  }));
}
const tubeNodes: any = tubes.length ? uniformArray(tubePoints) : null; // the typings lose the element type
const boreNodes: any = tubes.length ? uniformArray(tubeBores) : null;
/** The nearest tube to p: the nearest point of its middle line, which way it runs there, and its bore. Nearest is
 * by how far p is outside the bore, or a stitch in the wide tube could be given to the narrow one. Call inside a Fn. */
const onTube = (p: any) => {
  const best = float(1e9).toVar();
  const point = vec3(0).toVar();
  const bore = float(TUBE_RADIUS).toVar();
  const along = vec3(0, 1, 0).toVar();
  Loop(tubePoints.length - 1, ({ i }: { i: any }) => {
    const real = joints.reduce((all: any, j) => all.and(i.notEqual(int(j))), i.greaterThanEqual(int(0)));
    If(real, () => {
      const a = tubeNodes.element(i).toVar();
      const ab = tubeNodes.element(i.add(1)).sub(a).toVar();
      const h = clamp(dot(p.sub(a), ab).div(dot(ab, ab)), 0, 1).toVar();
      const q = a.add(ab.mul(h)).toVar();
      const wide = mix(boreNodes.element(i), boreNodes.element(i.add(1)), h).toVar();
      const d2 = length(p.sub(q)).sub(wide).toVar(); // not a square any more: how far outside its wall
      If(d2.lessThan(best), () => {
        best.assign(d2);
        bore.assign(wide);
        point.assign(q);
        along.assign(ab);
      });
    });
  });
  return { point, along: along.div(max(length(along), 1e-6)), bore };
};
/** Is p within reach of a mouth: the only stitches still in a room that have to ask about the tubes. */
const byMouth = (p: any) =>
  tubes
    .flatMap((tube) => [tube.from, tube.to])
    .reduce((any: any, m) => any.or(length(p.sub(vec3(m.x, m.y, m.z))).lessThan(TUBE_RADIUS + 0.08)), float(0).greaterThan(1));

/** The tub's wall at a height. */
const tubWall = (y: any) => y.sub(FLOOR).mul(TUB_SLOPE).add(TUB_LOW);
const inBox = (q: any) => max(max(abs(q.x), abs(q.z)), q.y).lessThanEqual(WALL + 1e-4);
const inSecond = (p: any) => {
  const q = p.sub(vec3(ROOM.x, ROOM.y, 0));
  return inBox(q).and(q.y.greaterThanEqual(DECK - 1e-4).or(length(q.xz).lessThanEqual(tubWall(q.y).sub(MARGIN - 1e-4))));
};
/** In no room: in a tube, since there is nowhere else out there. */
// The first room's box has no floor to it: nothing was ever under it. Stacked, the second room is, so there the box
// ends a little under its floor
const UNDER = FLOOR - 0.3;
const inFirst = (p: any) => (STACK ? inBox(p).and(p.y.greaterThan(UNDER)) : inBox(p));
const beyond = (p: any) => (DRUM ? max(abs(p.z), length(p.xy)).greaterThan(WALL + 1e-4) : PARK ? inFirst(p).or(inSecond(p)).not() : inBox(p).not());
/** The same for the page: 0 in the first room, 1 in the second, -1 in neither. `slack` is how far past a wall still counts as in. */
export const roomOf = (x: number, y: number, z: number, slack = MARGIN + 1e-4) => {
  const reach = HALF - MARGIN + slack;
  if (DRUM) return Math.max(Math.abs(z), Math.hypot(x, y)) <= reach ? 0 : -1;
  if (Math.max(Math.abs(x), Math.abs(z), y) <= reach && (!STACK || y > UNDER)) return 0;
  if (!PARK) return -1;
  const dx = x - ROOM_X;
  y -= ROOM_Y;
  if (Math.max(Math.abs(dx), Math.abs(z), y) > reach) return -1;
  return y >= DECK - slack || Math.hypot(dx, z) <= TUB_LOW + (y - FLOOR) * TUB_SLOPE - MARGIN + slack ? 1 : -1;
};

const pos = instancedArray(new Float32Array(TOTAL * 4), 'vec4');
const vel = instancedArray(TOTAL, 'vec4');
const pred = instancedArray(TOTAL, 'vec4');
// Which substep of the frame this is. The uniforms stand still for a whole frame, and the swing's bar must not:
// moved once a frame it would go its own thickness in one jump, and throw what it met at fifty metres a second
const clock = instancedArray(1, 'float');
const tock = Fn(() => {
  const k = clock.element(0);
  k.assign(k.add(1).mod(SUBSTEPS));
})().compute(1).setName('tock');
export const positions = pos;

const NI = int(N);
const NC = int(COUNT);
// `base` is where this vertex's own cloth starts in the buffers
const at = (buf: typeof pos, base: any, x: any, y: any) => buf.element(base.add(y.mul(NI)).add(x)).xyz;

// The ball. There is no ball: the cloth within CAP cells of its middle is held to the shape of a sphere, wrapped
// round it from the pole to well past the equator, and the sphere is wherever eight stitches on the rim of that
// wrap say it is. So it is sewn in by construction, it turns with the cloth, and the cloth pulls on it through the
// rim. Past the rim the cloth has far more width than the neck it comes out of, which is where the folds come from.
// Call inside a Fn; `read(x, y)` gives a vertex of the grid.
const MID = N >> 1;
const CAP = 16;
const DIAG = Math.round(CAP / Math.SQRT2);
export const headFrame = (read: (x: any, y: any) => any) => {
  const c = int(MID);
  const e = read(c.add(CAP), c).toVar();
  const w = read(c.sub(CAP), c).toVar();
  const s = read(c, c.add(CAP)).toVar();
  const n0 = read(c, c.sub(CAP)).toVar();
  const du = e.sub(w).toVar();
  const t1 = du.div(max(length(du), 1e-6)).toVar();
  const up = cross(t1, s.sub(n0)).toVar();
  const n = up.div(max(length(up), 1e-6)).toVar();
  const t2 = cross(n, t1).toVar();
  const r = max(params.head, 1e-4);
  const ring = e.add(w).add(s).add(n0).toVar();
  for (const [dx, dy] of [[DIAG, DIAG], [-DIAG, DIAG], [DIAG, -DIAG], [-DIAG, -DIAG]]) ring.addAssign(read(c.add(dx), c.add(dy)));
  // the rim sits CAP cells of arc from the pole: its own centre is that far along the axis from the ball's
  const centre = ring.mul(0.125).sub(n.mul(r.mul(cos(float(CAP * REST).div(r))))).toVar();
  return { centre, n, t1, t2 };
};
const capDistance = (x: any, y: any) => length(vec3(float(x.sub(int(MID))), float(y.sub(int(MID))), 0));
const inCap = (x: any, y: any) => capDistance(x, y).lessThanEqual(CAP + 0.5).and(params.head.greaterThan(0.001));

// The air. Not simulated, a formula: nine columns, one over each fan. A column is a Gaussian that widens as it rises
// and thins by as much, so nine of them side by side add up to an even wind and one alone fades quickly. All of them
// tire with height, so a cloth finds the height where the air under it is its own falling speed: the level of the
// fans is how high they carry, and more fans carry higher. Under the lid a column turns outward, by the floor it
// draws air in, and some cheap sines keep it all from repeating.
const air = Fn(([p]: [any]) => {
  const t = params.time;
  // the fans' own frame: y is away from their plate. By the drum the plate stands on its edge to the left, and blows across
  const q = DRUM ? vec3(p.y.negate(), p.x, p.z).toVar() : p;
  const h = max(q.y.sub(FLOOR), 0).toVar();
  const sigma = h.mul(params.jetSpread).add(params.jetWidth).toVar();
  const thin = params.jetWidth.div(sigma).pow2().div(h.div(params.jetReach).add(1)).toVar();
  // a column that kept going would pin the cloth to the ceiling
  const lid = float(1).sub(smoothstep(HALF - 0.45, HALF - 0.02, q.y)).toVar();
  const low = exp(h.div(0.35).negate()).toVar();
  const u = vec3(0).toVar();
  const running = float(0).toVar();

  for (let i = 0; i < FANS; i++) {
    const [cx, cz] = fanAt(i);
    // the column leans a little, each on its own clock
    const dx = q.x.sub(cx).sub(sin(t.mul(0.5).add(i * 1.7)).mul(h).mul(0.07)).toVar();
    const dz = q.z.sub(cz).sub(sin(t.mul(0.41).add(i * 2.3)).mul(h).mul(0.07)).toVar();
    const d2 = dx.mul(dx).add(dz.mul(dz)).toVar();
    const across = d2.div(sigma.mul(sigma)).toVar();
    const gust = sin(t.mul(0.37).add(i * 0.9)).mul(0.2).add(1);
    const blow = fanLevel[i].mul(params.jet).mul(gust).toVar();
    const w = blow.add(fanPuff[i]).mul(exp(across.negate())).mul(thin).toVar();
    u.y.addAssign(w.mul(lid));
    const out = w.mul(float(1).sub(lid)).mul(params.spill).div(d2.add(0.02).sqrt());
    const pull = blow.mul(params.draw).mul(exp(d2.div(0.4).negate())).mul(low);
    u.x.addAssign(dx.mul(out.sub(pull)));
    u.z.addAssign(dz.mul(out.sub(pull)));
    running.addAssign(fanLevel[i]);
  }
  // the fans are the first room's: none of their wind in the second
  if (PARK) u.mulAssign(airOf(p, 0));
  if (DRUM) {
    u.assign(vec3(u.y, u.x.negate(), u.z));
    // the drum and its ribs stir the air round with them. Cloth that goes round wants out: the centrifuge is nothing more
    u.addAssign(vec3(p.y.negate(), p.x, 0).mul(params.spin.mul(params.swirl)));
  }

  const k = 2.6;
  u.addAssign(
    vec3(
      sin(p.z.mul(k * 1.7).add(t.mul(1.3))).add(sin(p.y.mul(k * 2.3).sub(t.mul(0.9)))),
      sin(p.x.mul(k * 1.9).add(t.mul(1.1))).add(sin(p.z.mul(k * 2.9).sub(t.mul(1.7)))),
      sin(p.y.mul(k * 2.1).add(t.mul(0.7))).add(sin(p.x.mul(k * 1.3).sub(t.mul(1.9)))),
    ).mul(params.turbulence).mul(min(running.div(3), 1)),
  );

  const rel = p.sub(params.pokeFrom).toVar();
  const off = rel.sub(params.pokeDir.mul(dot(rel, params.pokeDir))).toVar();
  u.addAssign(params.pokeDir.mul(params.poke.mul(exp(dot(off, off).div(0.05).negate()))));

  if (PARK) {
    // the tub stirs its air round with it, and some way up over its rim
    const high = p.y.sub(ROOM_Y).toVar(); // in the second room's own frame
    const fade = float(1).sub(smoothstep(DECK, DECK + 0.5, high)).mul(airOf(p, 1));
    u.addAssign(vec3(p.z, 0, p.x.sub(ROOM_X).negate()).mul(params.spin.mul(params.swirl).mul(fade)));
    // and the fan in its floor. The tub is a barrel to it: the air has nowhere to go but up, so it does not tire
    // before the deck, and is spent a little way over it. That is where what it shoots out is left hanging
    const g = p.sub(vec3(ROOM_X, ROOM_Y + FLOOR, 0)).toVar();
    const span = tubWall(high.min(DECK)).add(max(high.sub(DECK), 0).mul(0.5)).toVar();
    const column = exp(g.x.mul(g.x).add(g.z.mul(g.z)).div(span.mul(span)).negate()).mul(float(1).sub(smoothstep(DECK + 0.1, DECK + 0.8, high)));
    u.y.addAssign(params.geyser.mul(column).mul(airOf(p, 1)));
  }

  const piped = float(0).toVar();
  for (const tube of tubes) {
    // in a room: air is drawn to a tube's one mouth from all round, and leaves its other as a jet that widens as a fan's does.
    // Each only in its own room: there is a wall between
    const here = (room: number) => (PARK ? airOf(p, room) : float(1));
    const mouth = tube.from.clone().addScaledVector(tube.fromDir, 0.05);
    const to = vec3(mouth.x, mouth.y, mouth.z).sub(p).toVar();
    const far = dot(to, to).toVar();
    const reach = params.tubeReach.mul(params.tubeReach).mul((tube.draw ?? 1) ** 2);
    u.addAssign(to.div(max(far.sqrt(), 1e-4)).mul(params.tube.mul(reach.div(far.add(reach))).mul(here(tube.fromRoom))));
    const blown = tube.blow ?? tube.toDir;
    const out = vec3(blown.x, blown.y, blown.z);
    const from = p.sub(vec3(tube.to.x, tube.to.y, tube.to.z)).toVar();
    const ahead = max(dot(from, out), 0).toVar();
    const aside = from.sub(out.mul(dot(from, out))).toVar();
    const wide = ahead.mul(0.3).add(TUBE_RADIUS).toVar();
    u.addAssign(out.mul(params.tube.mul(exp(dot(aside, aside).div(wide.mul(wide)).negate())).mul(float(TUBE_RADIUS).div(wide).pow2()).mul(here(tube.toRoom))));
  }
  if (tubes.length) {
    // in a tube: its air and nothing else
    If(beyond(p), () => {
      u.assign(onTube(p).along.mul(params.tube));
      piped.assign(1);
    });
  }
  return vec4(u, piped);
});

// Cloth against cloth, the cheap way. Each cloth is stood in for by a sparse 8 × 8 of its own stitches, each one
// the middle of a soft ball, and a stitch of any other cloth that comes inside one is eased back out. That makes
// a cloth a lumpy quilt as thick as the ball to the others, which in the tumble reads as cloth on cloth. It is
// not watertight: two that meet fast enough still pass through.
const MARKS = 8;
const MARK_STEP = Math.floor(N / MARKS);
const MARK_FIRST = (N - 1 - MARK_STEP * (MARKS - 1)) >> 1;

// How it begins: the cloths are not in the rooms but in the long tube, each rolled up to fit it and one behind the
// other on its straight run, held there. The page lets go of them one at a time (`letGo`), and the tube's air throws
// each out into the first room. `?intro=0` begins as it used to, with the cloths in the air of both rooms
export const INTRO = PARK && tubes.length > 1 && CLOTHS > 1 && new URLSearchParams(location.search).get('intro') !== '0';
const NEVER = 1e9;
const releases: any = uniformArray(new Array(CLOTHS).fill(INTRO ? NEVER : 0), 'float'); // the time each cloth is let go at
/** Is the cloth that begins at stitch `base` still held. */
const waiting = (base: any) => releases.element(base.div(NC)).greaterThan(params.time);
/** Let go of the cloths, the first `after` seconds from now and the rest `apart` after each other. */
export function letGo(after = 0.6, apart = 1.4) {
  for (let c = 0; c < CLOTHS; c++) releases.array[c] = params.time.value + after + c * apart;
}

const integrator = (touching: boolean) => Fn(() => {
  const i = int(instanceIndex);
  const base = i.div(NC).mul(NC).toVar();
  const ix = i.sub(base).mod(NI).toVar();
  const iy = i.sub(base).div(NI).toVar();
  const x = pos.element(instanceIndex).xyz.toVar();
  const v = vel.element(instanceIndex).xyz.toVar();

  const lo = int(0);
  const hi = int(N - 1);
  const edge = (v: any) => (clamp as any)(v, lo, hi); // the typings only know float clamps
  const xa = edge(ix.sub(1));
  const xb = edge(ix.add(1));
  const ya = edge(iy.sub(1));
  const yb = edge(iy.add(1));
  const c = cross(at(pos, base, xb, iy).sub(at(pos, base, xa, iy)), at(pos, base, ix, yb).sub(at(pos, base, ix, ya))).toVar();
  const n = c.div(max(length(c), 1e-9)).toVar();

  const wind = air(x).toVar();
  const w = wind.xyz.sub(v).toVar();
  const wn = dot(w, n).toVar();
  const a = vec3(0, params.gravity.negate(), 0).toVar();
  If(wind.w.greaterThan(0.5), () => {
    a.addAssign(w.mul(length(w).mul(params.tubeGrip).add(1)));
  }).ElseIf(inCap(ix, iy), () => {
    // a ball does not care which way it faces
    a.addAssign(w.mul(length(w).mul(params.headDrag).add(0.5)));
  }).Else(() => {
    a.addAssign(n.mul(wn.mul(params.dragN1.add(params.dragN2.mul(abs(wn))))));
    a.addAssign(w.mul(params.dragT));
  });

  v.addAssign(a.mul(dt));
  if (INTRO) v.assign(select(waiting(base), vec3(0), v)); // not let go of yet: it stays as it was laid
  vel.element(instanceIndex).assign(vec4(v, 0));
  const next = x.add(v.mul(dt)).toVar();
  if (touching) {
    If(params.touch.greaterThan(0.001), () => {
      const push = vec3(0).toVar();
      Loop(CLOTHS * MARKS * MARKS, ({ i: k }: { i: any }) => {
        const other = k.div(int(MARKS * MARKS)).mul(NC);
        If(other.notEqual(base), () => {
          const m = k.mod(int(MARKS * MARKS));
          const mark = at(pos, other, m.mod(int(MARKS)).mul(int(MARK_STEP)).add(int(MARK_FIRST)), m.div(int(MARKS)).mul(int(MARK_STEP)).add(int(MARK_FIRST)));
          const d = next.sub(mark).toVar();
          const len = max(length(d), 1e-5).toVar();
          If(len.lessThan(params.touch), () => {
            push.addAssign(d.mul(params.touch.sub(len).div(len)));
          });
        });
      });
      next.addAssign(push.mul(params.touchPush));
    });
  }
  if (INTRO) next.assign(select(waiting(base), x, next));
  pred.element(instanceIndex).assign(vec4(next, 0));
})().compute(TOTAL).setName(touching ? 'integrate, touching' : 'integrate');
const integrate = integrator(false);
const integrateTouching = CLOTHS > 1 ? integrator(true) : integrate;
/** The cloths look for each other on every so many substeps: it is the dear part, and the balls are soft enough to wait. */
const TOUCH_EVERY = 4;

const solve = Fn(() => {
  const i = int(instanceIndex);
  const base = i.div(NC).mul(NC).toVar();
  const ix = i.sub(base).mod(NI).toVar();
  const iy = i.sub(base).div(NI).toVar();
  const p = pred.element(instanceIndex).xyz.toVar();
  const corr = vec3(0).toVar();
  const weight = float(0).toVar();
  // a link moves its two ends by their inverse masses: a stitch of the cap gives way less than a stitch of cloth
  const light = (x: any, y: any) => select(inCap(x, y), float(1).div(params.headMass), float(1));
  const mine = light(ix, iy).toVar();
  const gathered = capDistance(ix, iy).lessThanEqual(params.gather.add(CAP)).and(params.gather.greaterThan(0)).and(params.head.greaterThan(0.001));

  const link = (dx: number, dy: number, k: any) => {
    const nx = ix.add(int(dx));
    const ny = iy.add(int(dy));
    const rest = REST * Math.hypot(dx, dy);
    // two stitches of the wrap have the ball between them to keep their distance: no link
    const loose = inCap(ix, iy).and(inCap(nx, ny)).not();
    If(nx.greaterThanEqual(0).and(nx.lessThan(NI)).and(ny.greaterThanEqual(0)).and(ny.lessThan(NI)).and(loose), () => {
      const d = at(pred, base, nx, ny).sub(p).toVar();
      const len = max(length(d), 1e-7).toVar();
      const share = mine.mul(2).div(mine.add(light(nx, ny)));
      // Coming out of the neck the cloth has several times the width the neck has. It cannot fold finer than a
      // cell, so there a link only refuses to stretch: squeezed, it stands for a gather too small to see.
      const pull = select(gathered.and(len.lessThan(rest)), float(0), float(1));
      corr.addAssign(d.mul(len.sub(rest).div(len)).mul(k).mul(share).mul(pull));
      // a slack link has no say either: the whole skirt hangs from these few stitches, and they need every bit of the step
      weight.addAssign(k.mul(pull));
    });
  };
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) link(dx, dy, float(1));
  for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) link(dx, dy, params.shear);
  for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) link(dx, dy, params.bend);

  // Body. There is no self collision, so nothing stops the cloth from folding flat onto itself and staying a wad.
  // Long struts over 4, 8 and 16 cells that only ever push: two points that far apart along the weave may come
  // no closer than `slack` of that. Folds become round tubes instead of creases, and the cloth keeps a volume.
  const strut = (dx: number, dy: number) => {
    const nx = ix.add(int(dx));
    const ny = iy.add(int(dy));
    const rest = params.slack.mul(REST * Math.hypot(dx, dy));
    // at the ball too: they do stretch a few stitches at the neck, but without them the skirt is a crumpled tissue
    If(nx.greaterThanEqual(0).and(nx.lessThan(NI)).and(ny.greaterThanEqual(0)).and(ny.lessThan(NI)), () => {
      const d = at(pred, base, nx, ny).sub(p).toVar();
      const len = max(length(d), 1e-7).toVar();
      If(len.lessThan(rest), () => {
        corr.addAssign(d.mul(len.sub(rest).div(len)).mul(params.body));
        weight.addAssign(params.body);
      });
    });
  };
  for (const [a, b] of [[4, 3], [8, 6], [16, 11]]) {
    for (const [dx, dy] of [[a, 0], [-a, 0], [0, a], [0, -a], [b, b], [-b, b], [b, -b], [-b, -b]]) strut(dx, dy);
  }

  // the weighted mean of what each link asks for, over the links this vertex really has: a corner converges as fast as the middle
  p.addAssign(corr.mul(params.omega.mul(0.5).div(max(weight, 1))));

  // the ball: the cap is held to its shape, everything else stays out of it
  If(params.head.greaterThan(0.001), () => {
    const { centre, n, t1, t2 } = headFrame((x, y) => at(pred, base, x, y));
    const gx = float(ix.sub(int(MID)));
    const gy = float(iy.sub(int(MID)));
    const g = capDistance(ix, iy).toVar();
    If(g.lessThanEqual(CAP + 0.5), () => {
      const theta = g.mul(REST).div(params.head).toVar();
      const round = t1.mul(gx).add(t2.mul(gy)).div(max(g, 1e-4));
      const where = centre.add(n.mul(cos(theta)).add(round.mul(sin(theta))).mul(params.head));
      p.assign(mix(p, where, params.headStiff));
    }).Else(() => {
      const rel = p.sub(centre).toVar();
      const d = max(length(rel), 1e-6).toVar();
      const skin = params.head.add(0.008);
      If(d.lessThan(skin), () => {
        p.assign(centre.add(rel.mul(skin.div(d))));
      });
    });
  });

  // the swing: a bar and two rods, where they are at this substep. In its own frame `along` is down the rods and
  // `side` the way it is going. Cloth is kept out of them, and what lies on them goes with them that way
  const seat = float(0).toVar();
  const way = vec3(1, 0, 0).toVar();
  const pace = float(0).toVar();
  if (SWING) {
    const angle = params.swing.add(clock.element(0).add(1).mul(dt).mul(params.swingRate)).toVar();
    const rate = params.swingRate;
    const sa = sin(angle).toVar();
    const ca = cos(angle).toVar();
    const q = p.xy.sub(vec2(SWING_AT.x, SWING_AT.y)).toVar();
    const along = q.x.mul(sa).sub(q.y.mul(ca)).toVar();
    const side = q.x.mul(ca).add(q.y.mul(sa)).toVar();
    const dz = p.z.sub(SWING_AT.z).toVar();
    If(abs(side).lessThan(0.12).and(along.lessThan(SWING_LENGTH + 0.12)).and(abs(dz).lessThan(SWING_HALF + 0.12)), () => {
      const onBar = vec3(SWING_LENGTH, 0, (clamp as any)(dz, float(-SWING_HALF), float(SWING_HALF))).toVar();
      const onRod = vec3((clamp as any)(along, float(0), float(SWING_LENGTH)), 0, select(dz.greaterThan(0), float(SWING_HALF), float(-SWING_HALF))).toVar();
      const here = vec3(along, side, dz).toVar();
      const bar = length(here.sub(onBar)).sub(SWING_BAR).toVar();
      const rod = length(here.sub(onRod)).sub(SWING_ROD).toVar();
      const on = select(bar.lessThan(rod), onBar, onRod).toVar();
      const thick = select(bar.lessThan(rod), float(SWING_BAR), float(SWING_ROD)).toVar();
      const rel = here.sub(on).toVar();
      const d = max(length(rel), 1e-6).toVar();
      If(d.lessThan(thick), () => {
        const out = on.add(rel.mul(thick.div(d))).toVar();
        p.assign(vec3(out.x.mul(sa).add(out.y.mul(ca)).add(SWING_AT.x), out.y.mul(sa).sub(out.x.mul(ca)).add(SWING_AT.y), out.z.add(SWING_AT.z)));
      });
      seat.assign(float(1).sub(smoothstep(thick.add(0.004), thick.add(0.04), d)));
      way.assign(vec3(ca, sa, 0));
      pace.assign(on.x.mul(rate));
    });
  }

  if (PARK) {
    const rel = p.sub(vec3(BALL_AT.x, BALL_AT.y, BALL_AT.z)).toVar();
    const d = max(length(rel), 1e-6).toVar();
    If(d.lessThan(BALL + 0.01), () => {
      p.addAssign(rel.mul(float(BALL + 0.01).div(d).sub(1)));
    });
  }

  if (!DRUM) {
    for (let b = 0; b < BALLOON_SLOTS; b++) {
      const ball = balloonAt.element(b) as any;
      const rel = p.sub(ball.xyz).toVar();
      const d = max(length(rel), 1e-6).toVar();
      If(d.lessThan(ball.w), () => {
        p.addAssign(rel.mul(ball.w.div(d).sub(1)));
      });
    }
  }

  // the container: the room this stitch is in or nearest to, and a tube where that is nearer still
  const inside = (clamp as any)(p, vec3(-WALL, FLOOR + NET + MARGIN, -WALL), vec3(WALL, WALL, WALL)).toVar();
  const touch = float(0).toVar();
  const riding = float(0).toVar(); // on a wall that is going somewhere: the drum's, the tub's
  if (DRUM) {
    // The drum: a cylinder along z, with three ribs standing in from its wall that turn with it. Where a stitch
    // is against the drum's own angle is cos 3φ, got from cos φ without asking for the angle
    const r = max(length(p.xy), 1e-6).toVar();
    const c = p.x.mul(cos(params.turn)).add(p.y.mul(sin(params.turn))).div(r).toVar();
    const rib = smoothstep(0.75, 1, c.mul(c).mul(c).mul(4).sub(c.mul(3)));
    const limit = float(WALL).sub(rib.mul(params.lifter)).toVar();
    inside.assign(vec3(p.xy.mul(min(limit.div(r), 1)), (clamp as any)(p.z, float(-WALL), float(WALL))));
    // not only what touches: the few centimetres of cloth lying on the wall go with it, and on a rib four times as surely
    riding.assign(smoothstep(limit.sub(0.08), limit.sub(0.01), r).mul(rib.mul(3).add(1)));
  }
  if (PARK) {
    // The second room, in its own frame: the same box, but under the deck only the tub. A stitch in the deck goes
    // the shorter way out of it, up onto the deck or in to the tub's wall
    const b = (clamp as any)(p.sub(vec3(ROOM.x, ROOM.y, 0)), vec3(-WALL, FLOOR + MARGIN, -WALL), vec3(WALL, WALL, WALL)).toVar();
    const carried = float(0).toVar();
    If(b.y.lessThan(DECK), () => {
      const r = max(length(b.xz), 1e-6).toVar();
      const limit = tubWall(b.y).sub(MARGIN).toVar();
      If(r.greaterThan(limit), () => {
        If(r.sub(limit).lessThan(float(DECK).sub(b.y)), () => {
          b.assign(vec3(b.x.mul(limit.div(r)), b.y, b.z.mul(limit.div(r))));
        }).Else(() => {
          b.y.assign(DECK);
        });
      });
      // the cloth lying on the tub's wall or on its floor goes round with it
      const onWall = smoothstep(limit.sub(0.08), limit.sub(0.01), r);
      const onFloor = float(1).sub(smoothstep(FLOOR + MARGIN + 0.01, FLOOR + MARGIN + 0.08, b.y));
      carried.assign(max(onWall, onFloor).mul(select(b.y.lessThan(DECK - 1e-5), float(1), float(0))));
    });
    const second = b.add(vec3(ROOM.x, ROOM.y, 0)).toVar();
    If(length(second.sub(p)).lessThan(length(inside.sub(p))), () => {
      inside.assign(second);
      riding.assign(carried);
    });
  }
  const off = length(inside.sub(p)).toVar();
  If(off.greaterThan(0), () => {
    touch.assign(1);
    if (tubes.length) {
      // only a stitch well out of every room, or at a mouth, has to look for the tubes: one on a floor does not
      If(off.greaterThan(0.02).or(byMouth(p)), () => {
        const { point, bore } = onTube(p);
        const rel = p.sub(point).toVar();
        const r = max(length(rel), 1e-6).toVar();
        const room = bore.sub(MARGIN).toVar();
        const held = point.add(rel.mul(min(room.div(r), 1))).toVar();
        If(length(held.sub(p)).lessThan(off), () => {
          inside.assign(held);
          riding.assign(0);
          touch.assign(select(r.greaterThan(room), float(0.3), float(0))); // glass, and the cloth is going its way
        });
      });
    }
  });
  p.assign(inside);

  const v = p.sub(pos.element(instanceIndex).xyz).div(dt).toVar();
  // a little loss everywhere, more where it rubs; and what it rubs on may be moving: the drum's wall takes the cloth with it
  v.mulAssign(float(1).sub(dt.mul(touch.mul(6).mul(float(1).sub(min(riding, 1))).add(0.3))));
  if (DRUM || PARK) {
    // round the axis only: along it the cloth slides freely, or the door could never pull it off the drum's wall, and it could never climb the tub's
    const hold = min(dt.mul(params.grip).mul(riding), 1).toVar();
    if (DRUM) v.assign(vec3(mix(v.xy, vec2(p.y.negate(), p.x).mul(params.spin), hold), v.z));
    else v.assign(vec3(mix(v.x, p.z.mul(params.spin), hold), v.y, mix(v.z, p.x.sub(ROOM_X).negate().mul(params.spin), hold)));
  }
  if (SWING) {
    // the way the swing is going it takes the cloth with it; along the bar and down the rods it only rubs, so the cloth rides for a while and is not kept
    v.assign(mix(v, way.mul(pace), min(dt.mul(params.swingRub).mul(seat), 1)));
    v.addAssign(way.mul(pace.sub(dot(v, way)).mul(min(dt.mul(params.swingGrip).mul(seat), 1))));
  }
  if (INTRO) {
    If(waiting(base), () => {
      v.assign(vec3(0));
      p.assign(pos.element(instanceIndex).xyz);
    });
  }
  vel.element(instanceIndex).assign(vec4(v, 0));
  pos.element(instanceIndex).assign(vec4(p, 0));
})().compute(TOTAL).setName('solve');

// How each cloth is doing, for the face on it: x how much of a ride it is having, y how dizzy it is, z how long it
// has lain still (0 … 1, three seconds to get there), w how startled. Read off five stitches round its middle,
// once a frame, and eased, so a face does not flicker. `sense` is what was read: pace, pace round the tub, climb
export const mood = instancedArray(CLOTHS, 'vec4');
const sense = instancedArray(CLOTHS, 'vec4');
const feel = Fn(() => {
  const base = int(instanceIndex).mul(COUNT);
  const p = vec3(0).toVar();
  const v = vec3(0).toVar();
  const pace = float(0).toVar();
  for (const [dx, dy] of [[0, 0], [14, 0], [-14, 0], [0, 14], [0, -14]]) {
    const i = base.add((MID + dy) * N + MID + dx);
    const w = vel.element(i).xyz;
    p.addAssign(pos.element(i).xyz.div(5));
    v.addAssign(w.div(5));
    pace.addAssign(length(w).div(5));
  }
  const was = mood.element(instanceIndex).toVar();
  // going round: in the tub, or anywhere in the drum
  const q = p.sub(vec3(ROOM.x, ROOM.y, 0));
  const inTub = PARK ? float(1).sub(smoothstep(DECK + 0.05, DECK + 0.25, q.y)).mul(float(1).sub(smoothstep(HALF, HALF + 0.05, max(abs(q.x), abs(q.z))))) : float(DRUM ? 1 : 0);
  const round = (DRUM ? length(v.xy) : length(v.xz)).mul(inTub).toVar();
  const whirl = smoothstep(params.dizzyFrom, params.dizzyFrom.add(1), round);
  // quick to come on, slow to wear off: it is still dizzy when it comes out
  const dizzy = was.y.add(whirl.sub(was.y).mul(select(whirl.greaterThan(was.y), float(STEP * 3), float(STEP * 0.6))));
  const slow = float(1).sub(smoothstep(0.12, 0.3, pace));
  const still = clamp(was.z.add(mix(float(-STEP * 2.5), float(STEP / 3), slow)), 0, 1);
  const startled = max(smoothstep(2.2, 3.4, v.y), was.w.sub(STEP * 1.4));
  const ride = was.x.add(smoothstep(0.8, 1.7, pace).sub(was.x).mul(STEP * 5));
  mood.element(instanceIndex).assign(vec4(ride, dizzy, still, startled));
  sense.element(instanceIndex).assign(vec4(pace, round, v.y, inTub));
})().compute(CLOTHS).setName('feel');

const frame: any[] = [];
for (let s = 0; s < SUBSTEPS; s++) frame.push(s % TOUCH_EVERY ? integrate : integrateTouching, solve, ...(SWING ? [tock] : []));
frame.push(feel);

params.swingRate.value = SWING_ARC * SWING_RATE; // it starts at the bottom, on its way
const SWING_PULL = 160; // how hard a hand pulls it to where it is held, 1/s²: stiff, and without overshoot
const SWING_KEEP = 1.2; // how fast it finds its own swing again, 1/s
/** The swing as the last frame left it. */
export const swingAngle = () => params.swing.value + params.swingRate.value * STEP;
/** A frame of the swing. Left alone it is a pendulum that something keeps at its own height: swung higher it loses
 * the extra, stopped it starts again by itself, slowly. Held, it follows the hand, and is let go with the speed it had. */
function swingStep() {
  const angle = swingAngle();
  let rate = params.swingRate.value;
  if (swingHand.held) rate += (SWING_PULL * (swingHand.aim - angle) - 2 * Math.sqrt(SWING_PULL) * rate) * STEP;
  else {
    const energy = (rate * rate + SWING_RATE * SWING_RATE * angle * angle) / (SWING_RATE * SWING_ARC) ** 2; // 1 at its own swing
    rate += (-SWING_RATE * SWING_RATE * angle - SWING_KEEP * (energy - 1) * rate) * STEP;
    if (energy < 1e-3) rate += 0.05 * STEP; // dead still it would stay so: a breath of a push
  }
  rate = THREE.MathUtils.clamp(rate, -6, 6);
  // it stops at what is in its way, and does not bounce
  rate = THREE.MathUtils.clamp(rate, (SWING_MOST[0] - angle) / STEP, (SWING_MOST[1] - angle) / STEP);
  params.swing.value = angle;
  params.swingRate.value = rate;
}

/** One 60th of a second. */
export function step(renderer: THREE.WebGPURenderer) {
  if (SWING) swingStep();
  params.time.value += STEP;
  renderer.compute(frame);
}

/** Lay the cloths out flat, each tilted its own way and off centre so the air catches one side first. */
export function reset() {
  const a = pos.value.array as Float32Array;
  const tilt = new THREE.Matrix4();
  const p = new THREE.Vector3();
  if (INTRO) {
    // rolled round the tube's own line, not quite closed, so every link is as long as it is at rest: nothing is
    // strained while they wait. The first is the nearest to the mouth
    const path = tubes[1].path;
    const long = path.getLength();
    const OPEN = 0.92; // of a full turn
    const roll = SIZE / (Math.PI * 2 * OPEN);
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3();
    const out = new THREE.Vector3();
    // how much the line turns over the length of a cloth lying with its middle that far back from the line's end
    const turns = (back: number) => {
      const way = (s: number) => path.getTangentAt(THREE.MathUtils.clamp(1 - s / long, 0, 1));
      const mid = way(back);
      return Math.max(mid.angleTo(way(back - SIZE / 2)), mid.angleTo(way(back + SIZE / 2)));
    };
    let back = 1.25; // metres back from the line's end
    for (let c = 0; c < CLOTHS; c++) {
      // each behind the one before, and where that is in a bend, on behind it to where the line is straight again:
      // rolled round a bend the far side of the roll would be stretched. Where there is no such place, where it was
      let middle = back;
      for (let tried = 0; turns(middle) > 0.2 && tried < 80; tried++) middle += 0.05;
      if (turns(middle) > 0.2) middle = back;
      back = middle + SIZE + 0.05;
      for (let y = 0; y < N; y++) {
        const at = 1 - (middle + (y / (N - 1) - 0.5) * SIZE) / long;
        const centre = path.getPointAt(at);
        const run = path.getTangentAt(at);
        out.copy(up).addScaledVector(run, -up.dot(run)).normalize();
        side.crossVectors(run, out);
        for (let x = 0; x < N; x++) {
          const turn = (x / (N - 1) - 0.5) * Math.PI * 2 * OPEN + c * 1.7;
          p.copy(centre).addScaledVector(out, roll * Math.cos(turn)).addScaledVector(side, roll * Math.sin(turn));
          a.set([p.x, p.y, p.z, 0], (c * COUNT + y * N + x) * 4);
        }
      }
    }
    releases.array.fill(NEVER);
  } else for (let c = 0; c < CLOTHS; c++) {
    tilt.makeRotationFromEuler(new THREE.Euler(0.5 + c * 0.9, 0.4 + c * 2.1, 0.25 - c * 0.6));
    // one alone starts where it always did; several stand round the middle at four heights
    const turn = c * 2.4;
    const [ox, oy, oz] = DRUM
      ? [Math.cos(turn) * 0.25, -0.3 + (c % 4) * 0.16, Math.sin(turn) * 0.4]
      : PARK && c % 2
        ? [ROOM_X + Math.cos(turn) * 0.2, ROOM_Y + 0.45 + (c % 4) * 0.1, Math.sin(turn) * 0.2] // every other one starts over the tub
        : CLOTHS > 1 ? [Math.cos(turn) * 0.35, -0.3 + (c % 4) * 0.28, Math.sin(turn) * 0.35] : [0.12, -0.25, -0.05];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        p.set((x / (N - 1) - 0.5) * SIZE, 0, (y / (N - 1) - 0.5) * SIZE).applyMatrix4(tilt);
        a.set([p.x + ox, p.y + oy, p.z + oz, 0], (c * COUNT + y * N + x) * 4);
      }
    }
  }
  pos.value.needsUpdate = true;
  (vel.value.array as Float32Array).fill(0);
  vel.value.needsUpdate = true;
}
reset();

/** Read the cloths back, for checks: centre of mass, bounds, how far the weave is from its rest length. `each` has them one by one. */
export async function probe(renderer: THREE.WebGPURenderer, deep = false) {
  const a = new Float32Array(await renderer.getArrayBufferAsync(pos.value));
  const moods = new Float32Array(await renderer.getArrayBufferAsync(mood.value));
  const senses = new Float32Array(await renderer.getArrayBufferAsync(sense.value));
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  type One = { headUp: number; spread: number; com: number[]; ymin: number; ymax: number; rmax: number; stretch: number; stretchMax: number; stretchAt: number[]; nan: number; piped: number; swung: number; rim: number; second: number };
  const each: One[] = [];
  for (let c = 0; c < CLOTHS; c++) {
    let cx = 0, cy = 0, cz = 0, rmax = 0, bad = 0, stretch = 0, smax = 0, links = 0;
    let ymin = Infinity, ymax = -Infinity;
    let worst = [0, 0];
    let piped = 0;
    let rim = 0; // stitches within a hand of the drum's wall
    let second = 0; // stitches in the second room
    let swung = 0; // stitches on the swing
    const angle = swingAngle();
    const o = c * COUNT * 4;
    for (let i = 0; i < COUNT; i++) {
      const x = a[o + i * 4], y = a[o + i * 4 + 1], z = a[o + i * 4 + 2];
      if (!Number.isFinite(x + y + z)) { bad++; continue; }
      cx += x; cy += y; cz += z;
      rmax = Math.max(rmax, Math.hypot(x, y, z));
      ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
      const room = roomOf(x, y, z);
      if (room < 0) piped++;
      else if (room === 1) second++;
      else if (SWING) {
        const qx = x - SWING_AT.x, qy = y - SWING_AT.y, dz = z - SWING_AT.z;
        const along = qx * Math.sin(angle) - qy * Math.cos(angle), side = qx * Math.cos(angle) + qy * Math.sin(angle);
        const bar = Math.hypot(along - SWING_LENGTH, side, dz - Math.max(-SWING_HALF, Math.min(SWING_HALF, dz)));
        const rod = Math.hypot(along - Math.max(0, Math.min(SWING_LENGTH, along)), side, Math.abs(dz) - SWING_HALF);
        if (Math.min(bar, rod) < 0.07) swung++;
      }
      else if (DRUM && Math.hypot(x, y) > WALL - 0.12) rim++;
      // the wrap round the ball is not at its rest length and is not meant to be
      const wrapped = params.head.value > 0 && Math.hypot((i % N) + 0.5 - MID, Math.floor(i / N) - MID) <= CAP + 1.5;
      if (i % N < N - 1 && !wrapped) {
        const j = o + (i + 1) * 4;
        const s = Math.hypot(a[j] - x, a[j + 1] - y, a[j + 2] - z) / REST;
        stretch += s; links++;
        if (s > smax) { smax = s; worst = [i % N, Math.floor(i / N)]; }
      }
    }
    // how open it is: rms distance from the centre of mass, 1 for the flat sheet, towards 0 for a wad
    let spread = 0;
    for (let i = 0; i < COUNT; i++) spread += (a[o + i * 4] - cx / COUNT) ** 2 + (a[o + i * 4 + 1] - cy / COUNT) ** 2 + (a[o + i * 4 + 2] - cz / COUNT) ** 2;
    each.push({
      // the pole of the ball against the centre of mass: above 0 the ghost is head up
      headUp: a[o + (MID * N + MID) * 4 + 1] - cy / COUNT,
      spread: Math.sqrt(spread / COUNT) / (SIZE / Math.sqrt(6)),
      com: [cx / COUNT, cy / COUNT, cz / COUNT], ymin, ymax, rmax,
      stretch: stretch / links, stretchMax: smax, stretchAt: worst, nan: bad, piped: piped / COUNT, swung: swung / COUNT, rim: rim / COUNT, second: second / COUNT,
    });
  }
  // how much the cloths are in each other: the share of stitches nearer than `near` to another cloth's marker
  const near = 0.035;
  let inside = 0;
  for (let c = 0; c < CLOTHS && deep; c++) { // slow: only when asked
    for (let i = 0; i < COUNT; i++) {
      const o = (c * COUNT + i) * 4;
      let hit = false;
      for (let k = 0; k < CLOTHS * MARKS * MARKS && !hit; k++) {
        const other = Math.floor(k / (MARKS * MARKS));
        if (other === c) continue;
        const m = k % (MARKS * MARKS);
        const j = (other * COUNT + (Math.floor(m / MARKS) * MARK_STEP + MARK_FIRST) * N + (m % MARKS) * MARK_STEP + MARK_FIRST) * 4;
        hit = Math.hypot(a[o] - a[j], a[o + 1] - a[j + 1], a[o + 2] - a[j + 2]) < near;
      }
      if (hit) inside++;
    }
  }
  const mean = (f: (e: One) => number) => r3(each.reduce((sum, e) => sum + f(e), 0) / CLOTHS);
  const tightest = each.reduce((w, e) => (e.stretchMax > w.stretchMax ? e : w));
  return {
    headUp: mean((e) => e.headUp),
    spread: mean((e) => e.spread),
    com: [mean((e) => e.com[0]), mean((e) => e.com[1]), mean((e) => e.com[2])],
    ymin: r3(Math.min(...each.map((e) => e.ymin))), ymax: r3(Math.max(...each.map((e) => e.ymax))), rmax: r3(Math.max(...each.map((e) => e.rmax))),
    stretch: mean((e) => e.stretch), stretchMax: r3(tightest.stretchMax), stretchAt: tightest.stretchAt,
    nan: each.reduce((sum, e) => sum + e.nan, 0),
    inside: r3(inside / TOTAL),
    moods: Array.from(moods, r3), senses: Array.from(senses, r3),
    each: each.map((e) => ({ y: r3(e.com[1]), spread: r3(e.spread), headUp: r3(e.headUp), stretchMax: r3(e.stretchMax), piped: r3(e.piped), swung: r3(e.swung), rim: r3(e.rim), second: r3(e.second) })),
  };
}
