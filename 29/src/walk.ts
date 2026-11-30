// How he walks, by the year of the place you stand in. Monet is 59 in 1899 and 82 in 1922.
//
// At 59 a brisk man's walk, and half again for the sake of the visit: 2.3 m/s, metre-long steps, two a second. The eye rides over each
// step like a weight on a stick (an inverted pendulum): highest over the foot, lowest as the other heel lands,
// with a small give in the knee at that moment, and it sways once a stride toward the foot it stands on.
// At 82, one eye all but blind with cataract and the other going: two thirds of the speed, shorter steps, slower
// to get going and to stop. Less up and down, more side to side, the head down to watch the ground. One side lags. And now
// and then he stops for a moment, as if unsure of the next step, then goes on.

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type Stride = {
  /** metres to move this frame, forward and to the right, in the direction you face */
  forward: number;
  right: number;
  /** the eye off its rest, in metres: up, and to the right */
  up: number;
  sway: number;
  /** radians: the head tipped down, rolled to the right */
  nod: number;
  roll: number;
};

export function createGait() {
  let speed = 0, side = 0; // m/s now
  let phase = 0; // one step per π: 0 is a heel landing
  let dip = 0, dipV = 0; // the knee giving at each heel strike
  let walking = 0; // 0 standing … 1 under way, eased
  let pauseIn = 5, pausing = 0, pauseLong = 1, halted = 0; // the hesitations
  let lastStep = 0;
  let running = 0; // 0 walking … 1 running, eased
  const out: Stride = { forward: 0, right: 0, up: 0, sway: 0, nod: 0, roll: 0 };

  /** how fast he walks at this age (0 = 1899, 1 = 1922), m/s */
  const topSpeed = (age: number) => lerp(2.3, 1.6, age ** 1.15);

  /**
   * One frame. `fwd` and `strafe` are what you ask for, −1…1. `age` 0 = 1899 … 1 = 1922.
   * `wheel`: metres asked for by the scroll wheel, walked at his pace; returns what is left of it.
   * `hold`: what holds you back, 1 nothing (the picture as you step into it). `run`: shift held.
   */
  function step(dt: number, fwd: number, strafe: number, age: number, wheel: number, hold = 1, run = false) {
    // running: twice the pace at 59, a hurried shuffle at 82; it takes a moment to break into it
    running += ((run && fwd > 0 ? 1 : 0) - running) * Math.min(1, dt * lerp(4, 2, age));
    const top = topSpeed(age) * hold * (1 + lerp(1, 0.55, age) * running);
    const late = ease(age, 0.5, 1); // the hesitant years
    // the wheel walks too, at his pace
    let wheelLeft = wheel;
    if (Math.abs(wheel) > 1e-3 && !fwd) {
      fwd = Math.sign(wheel) * Math.min(1, Math.abs(wheel) * 3);
    }
    // he stops now and then, late: the next step looked for before it is taken
    if (late > 0 && walking > 0.7) {
      pauseIn -= dt;
      if (pauseIn <= 0 && pausing <= 0) {
        pauseLong = lerp(0.4, 0.9, Math.random()) * lerp(0.6, 1, late);
        pausing = pauseLong;
        pauseIn = lerp(14, 7, late) * (0.6 + 0.8 * Math.random());
      }
    } else if (walking < 0.2) pauseIn = Math.max(pauseIn, 1.5); // not as soon as he sets off
    if (pausing > 0) pausing -= dt;
    const held = pausing > 0 ? Math.sin(Math.PI * (1 - pausing / pauseLong)) : 0; // in and out of it
    halted += (held - halted) * Math.min(1, dt * 6);

    // where he is in the stride: one side is weaker late, so every other step is shorter and slower
    const s = phase % Math.PI;
    const foot = Math.floor(phase / Math.PI) % 2;
    const limp = 1 - 0.12 * late * foot;
    // the push off the back foot, a little surge in each step, less of it late
    const surge = 1 + lerp(0.1, 0.04, late) * Math.cos(2 * s);
    const back = fwd < 0 ? 0.45 : 1; // backwards, carefully
    const want = fwd * top * back * limp * surge * (1 - 0.75 * halted);
    const wantSide = strafe * top * 0.55 * (1 - 0.75 * halted);
    // slow to get going late, and to stop
    const tau = Math.abs(want) > Math.abs(speed) ? lerp(0.22, 0.5, age) : lerp(0.22, 0.35, age);
    const k = 1 - Math.exp(-dt / tau);
    speed += (want - speed) * k;
    side += (wantSide - side) * k;
    if (Math.abs(speed) < 1e-4 && !fwd) speed = 0;
    if (Math.abs(side) < 1e-4 && !strafe) side = 0;

    let forward = speed * dt;
    if (Math.abs(wheel) > 1e-3) {
      // the wheel's metres, no more
      forward = Math.sign(wheel) * Math.min(Math.abs(wheel), Math.abs(forward));
      wheelLeft = wheel - forward;
      if (Math.abs(wheelLeft) < 0.01) wheelLeft = 0;
    }
    const right = side * dt;
    const moved = Math.hypot(forward, right);

    // the stride goes with the ground covered: shorter steps late
    const stepLength = lerp(1.0, 0.75, age) * (1 + lerp(0.4, 0.15, age) * running);
    phase += (moved / stepLength) * Math.PI;
    const pace = moved / Math.max(dt, 1e-4);
    walking += (Math.min(1, pace / (0.35 * top)) - walking) * Math.min(1, dt * 5);

    // a heel lands: the knee gives, less late (he puts the foot down rather than lands on it)
    const now = Math.floor(phase / Math.PI);
    if (now !== lastStep) {
      dipV -= lerp(0.16, 0.08, age) * walking;
      lastStep = now;
    }
    dipV += (-dip * 170 - dipV * 19) * dt;
    dip += dipV * dt;

    const s2 = phase % Math.PI;
    // over the foot, highest at mid-stance; lowest as the other heel lands
    const rise = Math.sin(s2) ** 2 - 0.5;
    out.up = rise * lerp(0.03, 0.012, age) * (1 + lerp(1.3, 0.5, age) * running) * walking + dip * 0.012 * (1 + running);
    // toward the foot he stands on, once a stride; wider late, the feet further apart
    out.sway = Math.sin(phase) * lerp(0.011, 0.028, age) * walking;
    out.roll = Math.sin(phase) * lerp(0.003, 0.011, age) * walking;
    // the head down, late, to see where the feet go; more so when he stops to look
    out.nod = lerp(0, 0.075, late) * walking + 0.06 * late * halted + Math.sin(2 * s2) * 0.004 * walking;
    out.forward = forward;
    out.right = right;
    return { stride: out, wheel: wheelLeft };
  }

  return { step, topSpeed, get walking() { return walking; }, get pausing() { return halted; } };
}
