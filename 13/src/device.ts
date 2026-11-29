/**
 * Lightweight device & GPU tier profile for Day 13 Sphere Labyrinth.
 * Keeps desktop visuals 100% full-spec while aggressively cutting VRAM, fillrate,
 * shadow texels, GTAO cost, volumetric smoke overdraw, and audio-unlock latency on mobile GPUs.
 */
export interface DeviceProfile {
  isMobile: boolean;
  isTouch: boolean;
  maxPixelRatio: number;
  hudPixelRatio: number;
  shadowMapSize: number;
  scratchWidth: number;
  scratchHeight: number;
  scratchAnisotropy: number;
  matteGrainSize: number;
  tapeScale: number;
  msaaSamples: number;
  aoScale: number;
  aoSamples: number;
  aoPdSamples: number;
  smokeMaxPuffs: number;
  smokeOctaves: number;
  reverbSeconds: number;
  shellSegsW: number;
  shellSegsH: number;
  ballSegsW: number;
  ballSegsH: number;
}

function detectDeviceProfile(): DeviceProfile {
  const hasWindow = typeof window !== 'undefined';
  const params = hasWindow ? new URLSearchParams(window.location.search) : null;
  const forcedMobile = params?.get('mobile');

  const coarsePointer =
    hasWindow && typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)').matches : false;
  const uaMobile =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(navigator.userAgent);
  const touchCapable =
    hasWindow && (('ontouchstart' in window) || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));
  const smallScreen = hasWindow && Math.min(window.screen.width || window.innerWidth, window.screen.height || window.innerHeight) <= 920;

  const isMobile =
    forcedMobile === '1' || forcedMobile === 'true'
      ? true
      : forcedMobile === '0' || forcedMobile === 'false'
        ? false
        : uaMobile || (coarsePointer && smallScreen);

  const isTouch = isMobile || coarsePointer || touchCapable;

  if (isMobile) {
    return {
      isMobile: true,
      isTouch: true,
      maxPixelRatio: 1.25,
      hudPixelRatio: 1.5,
      shadowMapSize: 1024,
      scratchWidth: 2048,
      scratchHeight: 1024,
      scratchAnisotropy: 4,
      matteGrainSize: 256,
      tapeScale: 0.66,
      msaaSamples: 2,
      aoScale: 0.42,
      aoSamples: 5,
      aoPdSamples: 4,
      smokeMaxPuffs: 96,
      smokeOctaves: 3,
      reverbSeconds: 2.2,
      shellSegsW: 64,
      shellSegsH: 44,
      ballSegsW: 36,
      ballSegsH: 28,
    };
  }

  return {
    isMobile: false,
    isTouch,
    maxPixelRatio: 1.5,
    hudPixelRatio: 2,
    shadowMapSize: 2048,
    scratchWidth: 4096,
    scratchHeight: 2048,
    scratchAnisotropy: 8,
    matteGrainSize: 512,
    tapeScale: 1,
    msaaSamples: 4,
    aoScale: 0.65,
    aoSamples: 8,
    aoPdSamples: 6,
    smokeMaxPuffs: 220,
    smokeOctaves: 4,
    reverbSeconds: 4.8,
    shellSegsW: 96,
    shellSegsH: 64,
    ballSegsW: 48,
    ballSegsH: 36,
  };
}

export const DEVICE: DeviceProfile = detectDeviceProfile();
