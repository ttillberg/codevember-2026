// The clam on the sand. Left alone it opens now and then: a peek first, then wide, its two eyes out in the
// mouth. Anything that comes near and it is shut at once, and it stays shut a while before it dares again.

/** where it sits, as in scene.wgsl */
export const CLAM_AT: [number, number, number] = [-0.19, 0.232, 0.27];

// held: for looking at it, open or shut and no life of its own
export function createClam(held: number | null = null, seed = 3) {
  let n = seed;
  const rnd = () => {
    n = (n * 16807) % 2147483647;
    return n / 2147483647;
  };
  const range = (a: number, b: number) => a + (b - a) * rnd();

  let open = 0;  // 0 shut, 1 wide
  let want = 0;
  let wait = 2;  // seconds until it changes its mind
  let shy = 0;   // seconds it stays shut after a fright
  let clock = 0;

  return {
    open: () => open,
    step(dt: number, near: boolean) {
      clock += dt;
      if (held !== null) {
        open = held;
        return;
      }
      if (near) shy = Math.max(shy, range(1.4, 2.8));
      if (shy > 0) {
        shy -= dt;
        want = 0;
        wait = range(0.3, 1.2);
      } else {
        wait -= dt;
        if (wait <= 0) {
          if (want === 0) {
            want = 0.3;
            wait = range(0.8, 1.6);
          } else if (want < 1) {
            want = 1;
            wait = range(4, 8);
          } else {
            want = 0;
            wait = range(2, 4.5);
          }
        }
      }
      // shutting in a fright is a snap, shutting by itself is slow, opening is careful
      const rate = want < open ? (shy > 0 ? 45 : 4) : 1.8;
      open += (want - open) * (1 - Math.exp(-dt * rate));
    },
    // how far open, breathing a little while it is
    value: () => open * (1 + 0.07 * Math.sin(clock * 2.3)),
  };
}
