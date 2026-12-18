# 30 / Dissolve

2026-11-30

An interactive 3D WebGPU Navier-Stokes bathtub in a Nordic sea-glass studio — clear glossy acrylic on the front camera-facing wall, anisotropic brushed stainless steel on the back basin, porous 3-color bath bombs that carve from the outside in, iridescent soap bubbles, pure-white overflowing foam, a clickable inline tap valve, a hinged drain plug feeding a clear spiral drain tube, and a brushed-steel floor drain (*golvbrunn*).

```sh
pnpm -C 30 dev
```

## What's in the bath

- **Two-material pill bathtub & raymarched WebGPU renderer** (`src/render.wgsl`, `src/common.wgsl`): front wall shifts dynamically to crystal-clear acrylic so you see right into the colored water volume, while the back and inner bowl render as anisotropic brushed stainless steel catching underwater Voronoi caustics.
- **3D Navier-Stokes fluid, high-res surface marbling & 131K fizz particles** (`src/fluid.wgsl`, `src/particles.wgsl`): 128×48×64 3D velocity/pressure/dye grid paired with a 256×128 surface marbling buffer, 2D heightfield waves, a 128×128 wet-room studio floor puddle & foam-overflow solver sloped toward the circular floor drain, and a 1D colored-liquid advection buffer flowing through the 128-point spiral drain tube.
- **7 porous pressed-powder bath bombs & rubber duckie**: fixed 1:1 bomb-local 3D pores, sea-salt grain, and outside-in dissolution cavities; dye emits directly from whichever stripe or exposed inner layer of the tumbling ball touches the water (shared `evalBombColorSrgb`). **Cloud Foam** (`7`) builds creamy micro-foam crowned with transparent iridescent 3D soap bubbles inside the tub and billows pure-white whipped foam over the rim onto the studio floor.
- **Interactive plumbing & audio** (`src/main.ts`, `src/sound.ts`): starts calm with shallow water, a clickable squeaking yellow rubber duckie, a pullable stainless-steel beaded plug chain draped over the left rim (keeping the plug and pull-ring accessible even in deeply colored water), and 3D-tracked onboarding tips for the ceiling tap valve and rim pull-ring. Real ElevenLabs Sound Effects v3 audio loops for faucet filling (pitch-shifting up as the tub fills) and hand swishing, plus depth-aware drop variations for an empty stainless-steel tub (metallic resonance & reverb), shallow water, and a deep bath — layered with Web Audio fizz, drain vortex, and duck squeaks.

## Controls

- **Click / drag inside the bath**: drop the hovered bath bomb, swirl water with your hand, or squeeze the rubber duckie
- **Drag outside the bath / pinch / wheel**: orbit and zoom around the tub
- **Click the 3D tap valve** or press **`F`**: turn the ceiling water tap on/off (leave it running to overflow onto the floor)
- **Click or pull the rim chain pull-ring / drain plug** or press **`D`**: lift/close the plug to drain colored bathwater through the spiral pipe
- **`1`–`7` / `Space`**: select and drop bath bombs (paginated with arrows & swipe on mobile; Drop button matches the selected bomb's gradient)
- **`=`** (or top-right settings wheel): switch render DPR between `1×`, `1.5×`, and `2×` (defaults to `2×` on HiDPI displays, with half-resolution volumetric water/steam and pre-baked caustics)
- **`V`** (or bottom-right icon): cycle camera views (`Perspective`, `Side`, `Top`)
- **`W`**: toggle architectural ink wireframe mode on millimeter drafting paper
- **`M` / `R`**: toggle sound / reset to a fresh bath
