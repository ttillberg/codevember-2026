// Shared mobile/coarse-pointer detection so every subsystem agrees.
// ?mobile forces the mobile fast path on desktop; ?desktop forces desktop quality on tablets.
const q = new URLSearchParams(location.search);
export const COARSE =
  q.has('mobile') ||
  (!q.has('desktop') &&
    (matchMedia('(pointer: coarse)').matches ||
      (navigator.maxTouchPoints > 0 && Math.min(innerWidth, innerHeight) < 1024)));
