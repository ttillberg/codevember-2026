# Day 03 · Melt — Current Rules & Edge-Case Reference

Complete specification of all simulation, optical, physics, interaction, UI, and platform rules currently implemented across the entire `03/` codebase (`19,994` lines across 13 files).

---

## 1. File Coverage Index

| File | Responsibility |
| --- | --- |
| `03/src/rng.ts` | Deterministic Mulberry32 PRNG, 2D/3D hash, value noise, fBm, `clamp`, `smoothstep` |
| `03/src/noise3d.ts` | Shared periodic `Data3DTexture` (`48³` desktop / `32³` compact) + CPU `sampleFastFbm3` |
| `03/src/recipe.ts` | Bases (`water`, `coconut`), 10 flavors, 7 toppings, 9 presets, normalization & optical palette resolution |
| `03/src/shape.ts` | Parametric popsicle geometry, melt bounds, local pointer heat field, containment SDF, exact surface sampler |
| `03/src/textures.ts` | Procedural PBR textures (strawberry, blueberry, birch wood, raspberry, chocolate, lemon zest, kaksmulor), cache, studio env map |
| `03/src/liquidFilm.ts` | 2D cylindrical (`64×64`) viscous glaze PDE, hoarfrost rime grid, wetting memory, pointer frost rubbing, stick wetness |
| `03/src/popsicleIce.ts` | Multi-pass optical ice shader, internal air micro-bubbles, camera-relative fp16 depth materials, dirty-skip mesh rebuilds |
| `03/src/fruits.ts` | Embedded topping layout, procedural 3D meshes, stick mesh, pre-release peel, 4-substep rigid-body + flow-riding + Tajín physics, pointer grab/toss, debug stage |
| `03/src/waterDrops.ts` | Pass 6a/6b/6c: screen-space metaball surface droplets, capillary berry-ice seam blur, bottom pearls, Rayleigh-Plateau pendants, stick glaze/streams/tip filament & final drops |
| `03/src/customizeIcons.ts` | Offscreen studio baker for 3D Water/Milk cubes, 20 ingredient-aware textured taste orbs, and 7 topping icons |
| `03/src/main.ts` | WebGL2 multi-pass compositor, WebGL2 FBO blit & fallback, wireframe boot loader, camera/orbit/touch/grab routing, unified bottom bar + frameless stacked popovers, URL flags, `localStorage`, `__day03` test API |
| `03/src/style.css` & `03/index.html` | Title plate, unified bottom dock, multi-item slot compositions, frameless spring-in / gravity-fall stacks, frosted pill labels, responsive mobile rules, `?clean` mode |

---

## 2. Deterministic Math & Procedural Noise (`rng.ts`, `noise3d.ts`)

### Rules
- **PRNG**: All geometry, fruit placement, droplet populations, and textures use `mulberry32(seed)` (`seed >= 1`, integer). No `Math.random()` in simulation state.
- **`smoothstep(edge0, edge1, x)` edge case**: Guards against `Math.abs(edge1 - edge0) < 1e-12` (returns `0` if `x < edge0`, else `1`) so degenerate intervals never yield `NaN`.
- **Shared 3D Volume Texture (`noise3d.ts`)**:
  - Baked once lazily on first access and cached globally (`cachedTexture`, `cachedCpuData`), disposed via `disposeSharedNoise3D()`.
  - Resolution adapts to device: `48³` on desktop, `32³` when `(pointer: coarse)` or `min(innerWidth, innerHeight) <= 820`.
  - Channel layout (all `RepeatWrapping`, linear filtered):
    - `R`: 2-octave smooth periodic 3D fBm (period `6` + `12`) — mirrored into `Float32Array` for `sampleFastFbm3` (~15× faster than JS `fbm3`).
    - `G`: independent offset 2-octave periodic 3D fBm (period `6` + `12`).
    - `B`: periodic `8×8×8` 3D Voronoi cell height (`1.0` at center → `0.0` at cell wall).
    - `A`: high-frequency periodic detail noise (period `12` + `24`).
- **Negative coordinate modulo edge case**: `sampleFastFbm3` wraps negative indices via `let x0 = ix0 % SIZE; if (x0 < 0) x0 += SIZE;` to avoid JS negative remainder bugs.

---

## 3. Recipes, Palettes & Presets (`recipe.ts`)

### Rules
- **Bases (`BaseKind`)**:
  - `'water'`: Translucent backlit Beer-Lambert fruit ice (`opacity` derived from flavor `waterCloudiness`, `0.0` for Strawberry up to `0.66` for Chocolate).
  - `'coconut'` (UI label: *Concentrated Milk*): Fully opaque (`opacity = 1.0`), velvety matte-satin condensed-milk paleta with organic cream-pocket marbling.
- **Flavors (`FLAVOR_LIST`, 10 items)**: `mango`, `lemon`, `orange`, `kiwi`, `watermelon`, `strawberry`, `raspberry`, `blueberry`, `banana`, `chocolate`.
  - Maximum **2 distinct flavors** per recipe. Selecting a 3rd flavor shifts out the oldest (`cur.shift()`).
  - **Water base empty-flavor guard**: `normalizeRecipe` enforces at least 1 flavor on `'water'` (defaults to `'strawberry'`). On `'coconut'`, **0 flavors is valid** and resolves to `PURE_COCONUT_SPEC` (warm golden-ivory condensed milk).
  - **Dual-flavor optics (`isDual = true`)**: Flavor A occupies top/primary zone, Flavor B occupies bottom/secondary zone; runoff stain, drop tint, and stick stain bias toward Flavor B (`t = 0.58–0.62`).
  - **Kiwi rule**: Whenever Flavor A or B is `'kiwi'`, `kiwiMaskA` / `kiwiMaskB = 1` automatically embeds volumetric dark kiwi seeds inside the green shader zone (and inside the Kiwi taste orb icon for both Water & Milk).
- **Toppings (`TOPPING_LIST`, 7 items)**: `blueberry`, `chocolate`, `shaved-lemon`, `strawberry`, `tajin`, `raspberry`, `kaksmulor`. Any subset (`0..7`) may be active simultaneously.
- **Presets (`POPSICLE_PRESETS`, 9 items)**:
  1. `berry-classic` (seed 1): Water · Strawberry · Strawberry + Blueberry
  2. `mango-sunrise` (*Mango Tajín*, seed 4): Water · Mango · Tajín
  3. `pink-lemonade` (seed 7): Water · Raspberry + Lemon · Raspberry + Shaved lemon
  4. `blueberry-ice` (seed 9): Water · Blueberry · Blueberry + Shaved lemon
  5. `watermelon-rush` (seed 12): Water · Watermelon · Strawberry + Chocolate
  6. `cookies-milk` (seed 3): Milk · Pure Milk (0 flavors) · Kaksmulor
  7. `berry-cream` (seed 6): Milk · Strawberry · Strawberry + Raspberry
  8. `choco-banana` (seed 11): Milk · Banana + Chocolate · Chocolate + Kaksmulor
  9. `dark-fudge` (seed 14): Milk · Chocolate · Chocolate + Raspberry
- **Preset matching (`recipesMatch`)**: Flavors are order-sensitive (`[A, B]` ≠ `[B, A]` because A is top and B is bottom); toppings are order-insensitive (set comparison). Clicking an already-active preset increments `currentSeed + 1` for a fresh random mix.

---

## 4. Parametric Shape, Melt Timeline & Local Heat Field (`shape.ts`)

### Constants & Phase Gates
- **Unmelted dimensions**: `yTop = 1.12`, `yBottom = -1.02`, `domeStartNorm = 0.735`, `halfWidthTop = 0.545`, `halfWidthBottom = 0.625`, `halfDepth = 0.215`, twin flutes at `±0.165` (`width = 0.036`, `depth = 0.024`).
- **Birch stick dimensions**: `stickWidth = 0.215`, `stickDepth = 0.042`, bevel thickness `stickDepth * 0.19`, `stickTopY = 0.54`, `stickBottomY = -1.48`, `stickEdgeX = 0.1131`.
- **Default initial melt**: `DEFAULT_INITIAL_MELT = 0.035` (freezer-fresh with hoarfrost intact).
- **Two-phase structural melt (`getStructuralMelt`)**:
  - **Phase 1 (`melt <= FROST_CLEAR_MELT = 0.18`)**: Structural melt `m = 0`. Global silhouette holds crisp while freezer hoarfrost thaws first.
  - **Phase 2 (`melt > 0.18`)**: `m` eases smoothly `0 → 1`.
- **Endgame collapse & stick slide (`getMeltBounds`)**:
  - `collapse = smoothstep(0.40, 0.975, m)` shrinks width/depth (`radialCollapseW`, `radialCollapseD`) toward a narrow slush collar around the embedded stick (`yFinal = -0.46`).
  - `slideT = smoothstep(0.64, 0.90, m)` slides the remaining ice sleeve rigidly downward along the wet stick (`slideY = -0.88 * slideT²`).
  - `iceAmount = 1 - smoothstep(0.78, 0.885, m)`; `iceGone = m >= 0.895 || (yTop - yBot) < 0.014`. At `iceGone`, ice/backZ/bubble meshes hide completely so no phantom collar lingers.

### Local Pointer Heat & Carving Rules
- **`HeatSpot`**: `{ x, y, z?, heat }` (`heat ∈ [0, 1.35]`), capped at `MAX_HEAT_SPOTS = 12` (mobile) / `20` (desktop), merging spots within `dx² + dy² + 0.45·dz² < 0.032` and replacing the weakest spot when full.
- **`sampleLocalHeat(x, y, state, z?)`**:
  - Asymmetric vertical gravity-runoff kernel: `dy = dyRaw < 0 ? dyRaw * 0.46 : dyRaw * 1.05` so heating a side wall tapers and melts the ice beneath it, preventing overhanging base shelves/feet.
  - Normalized front/back directional weighting (`zNorm = z / halfDepth`, `sideW ∈ [0.52, 1.0]`) so curved edges, base bevels, and center all carve cleanly while weighting toward the warmed face.
  - Branchless rational bell curve `u = 1 / (1 + 9.5·d²)`, `kernel = u²` (zero `Math.exp()` calls for mobile CPU speed).
- **Vertex carving (`evaluatePopsicleVertex`) & matched containment (`sampleIceContainment`)**:
  - Engages immediately without waiting for global `FROST_CLEAR_MELT`.
  - `carve = min(0.64, localHeat * 0.44) * iceAmount`.
  - Horizontal taper: `x *= 1 - carve * 0.56`.
  - Depth hollowing: `z *= 1 - carve * 0.86`, clamped outside the birch stick (`|z| >= stickDepth * 0.5 + 0.010`) within the stick footprint so the carved ice never clips inside the wooden stick.
  - Boundary-respecting vertical melt: dome melts downward (`-0.26 * carve * smoothstep(0.54, 0.96, hNorm)`), base melts gently upward (`+0.14 * carve * smoothstep(0.28, 0.02, hNorm)`) — eliminating mid-body vertex folding onto the base rim.
  - Bottom pooling/swell calming: `heatCalm = 1 - clamp(localHeat * 0.78, 0, 0.82)` reduces `rawSag` and `lipSwell` where locally melted so heated corners never bulge outward.
- **Porous crystalline erosion**: Activates after ~1/3 melt (`erodeScale = smoothstep(0.30, 0.52, rawMelt)`), suppressed by `84%` on the bottom liquid pouch (`botProximity`) so hanging pools stay glassy smooth.
- **Exact rendered surface query (`sampleExactIceSurface`)**: Solves the exact parametric vertex `(vNorm, theta)` via 1-step refined search against `evaluatePopsicleVertex`, returning exact `{ sx, sy, sz, nx, ny, nz, signedOut, iceGone }` used by Tajín and small flow-riding toppings so they never sink into opaque milk/fudge.

---

## 5. Procedural Textures & Environment (`textures.ts`)

### Rules & Edge Cases
- **Resolution scaling**: Compact/mobile devices use `512×170` carve textures (`IS_COMPACT_TEX`), desktop uses `1024×340`.
- **Seed texture cache**: `getCached*Textures(seed)` caches generated `CanvasTexture` sets per seed and exposes `disposeSeedTextureCache()` to avoid leaking GPU memory when cycling seeds/recipes.
- **Strawberry**: Procedural beveled slice contour (`strawberryBoundaryRadius`), translucent bright vascular core, deep crimson outer cortex, and recessed perimeter achenes.
- **Blueberry**: Deep midnight-indigo rubbed skin (`rgb(9..18, 12..23, 24..42)`) paired with matte dusty slate-blue epicuticular waxy bloom (`#344a72 → #566e98`) and 5-pointed star calyx shading.
- **Birch wood**: Vertical grain fibers, warm honey-birch undertones, and dynamic wetness/flavor staining driven via shader uniforms (`uStickWetness`, `uStainCol`).
- **Other toppings**: Raspberry drupelets, dark chocolate chunk roughness/bump, bright citrus lemon zest oil-gland pores, and Kaksmulor (`dark` cocoa wafer + `butter` biscuit variants).
- **Macro studio environment (`createMacroStudioEnv`)**: Built via `PMREMGenerator` asynchronously during wireframe boot (or synchronously when `?paused`), shared by `solidScene.environment` and `surfaceScene.environment`.

---

## 6. 2D Liquid Film & Hoarfrost PDE (`liquidFilm.ts`)

### Rules & Edge Cases
- **Grid**: `64 × 64` cylindrical UV grid (`FILM_U = 64`, `FILM_V = 64`) wrapping periodically in `u` (`& 63`).
- **Fields**:
  - `h`: liquid film thickness `[0..1.48]`, packed into `uFilmTex` (`R = h`, `G/B = Sobel dh/du, dh/dv`, `A = wetMem`).
  - `wetMem`: persistent wet-trail memory `[0..1]` that lowers the pinning threshold `hPin` by up to `45%` so subsequent glaze waves follow pre-wetted rivulets.
  - `rime`: freezer hoarfrost coverage `[0..1]`, packed into `uRimeTex`. Tracks `avgRime` across front/sides.
  - `stickWetness`: scalar `[0..1]` fed by bottom-row (`iv = 0`) runoff near the stick, exported to `fruits.ts` (stick stain) and `waterDrops.ts` (stick glaze/overflow).
- **Nonlinear Huppert roll-wave lubrication flow**:
  - Downward flux `qDown ∝ max(0, h - hPin)^2.30 * gravSlope * (1 + 0.9·wetMem)`, clamped to `0.44 * hC` per substep for unconditional stability.
  - Lateral meandering splits flux across `(iu-1, iu, iu+1)` steered by `wetMem` gradient and static micro-roughness `roughGradU`.
- **Pointer & heat-spot coupling**:
  - Uses 3D pointer-side check (`cosFilmU[iu] * pointerZ > -0.04`) so warming works from any 360° orbit angle.
  - Precomputes a per-frame AABB (`heatMinX..heatMaxY`) over active `heatSpots` so untouched rows/columns skip `sampleLocalHeat` in O(1).
  - `meltFrostSegment(..., packFilmNow = true)` stamps melted hoarfrost along a swipe segment (handling UV seam wrap when `|u1 - u0| > 0.35`), returns `FrostMeltSample[]` for instant droplet beading, and skips redundant `packTexture()` when called from `tick()` (`packFilmNow = false`) right before `liquidFilm.update()`.
- **Scrubbing edge case (`syncRimeToMelt`)**: Directly jumping `melt` resets `rime` deterministically and seeds realistic mid/late glaze waves when jumping past `FROST_CLEAR_MELT`, or restores dry premelted film when scrubbing back to frosted state.

---

## 7. Multi-Pass Optical Ice & Micro-Bubbles (`popsicleIce.ts`)

### Rules & Edge Cases
- **Camera-relative fp16 depth (`createCameraDepthMaterial`)**:
  - Writes `vCamDepth = viewMatrix[3].z - mvPos.z` (centered near `0` around world origin instead of `~7.0`), giving ~32–64× finer fp16 precision and eliminating depth-banding contours on opaque milk paletas.
  - Supports `#ifdef USE_INSTANCING` so instanced meshes work with depth override if needed.
- **Optical shading (`createOpticalIceMaterial`)**:
  - Computes exact front-layer ice distance (`frontIceDist = interiorZ - vCamDepth`) and slab thickness (`backIceZ - vCamDepth`). Fruits right behind the front skin render razor-sharp; deeper fruits frost smoothly across the 4-level Gaussian blur pyramid (`bgRT`, `bgBlur1..3`) with rotated 4-tap scatter disk + chromatic dispersion.
  - **Water vs. Milk branch (`isMilkBase = smoothstep(0.76, 0.98, uOpacity)`)**:
    - Water: Beer-Lambert transmittance (`exp(-sigma * depth)`), backlit core-to-deep gradient, crystal facets, twin flute specular ridges, transparent crystal-clear hanging bottom lips (`hangClear`).
    - Concentrated Milk: Truly opaque velvety condensed milk with organic marbled cream-pocket swirls, crisp faceted sugar/ice micro-shards that fade as it melts, matte cold surface warming to micro-grain-broken wet satin (never plastic wrap, never crystal-clear glass edges).
  - **Live pointer optical response (`uPointer`)**: `ptrSpot = uPointer.w * exp(-|vWorldPos - uPointer.xyz|² / 0.068)` immediately clears frost (`-88%`), raises `glazeCover`, turns cold matte milk glistening wet (`milkWetness`), and accelerates Tajín powder wash-off right under the pointer.
  - **Superficial Tajín powder tint (`uTajinCoat`)**: Procedural guajillo-paprika granular dusting on the upper/mid surface that washes off in coherent vertical melt streaks (`meltWash * filmWash`).
  - **Post-ice alpha channel tag (`postIceRT.a`)** — CRITICAL contract with Pass 6b:
    - `0.00`: studio backdrop air
    - `0.25`: open ice & superficial Tajín flakes (exempt from capillary seam blur)
    - `0.55`: contact-zone ice hugging an emerging embedded fruit (`frontIceDist < 0.15` or blurred solid alpha `> 0.02`)
    - `1.00`: solid opaque interior fruits & wooden stick
- **Internal air micro-bubbles**: Instanced sphere pool (`760` desktop, scaled by `simParams.bubbles`) culled via `iceContainmentDepth`, hidden completely when `iceGone` or opaque coconut milk (`opacity >= 0.92`), with `bubbles.mesh.count` compacted to skip dead instances.
- **Mobile dirty-skip throttling**:
  - Mesh + normal rebuilds throttled to `minMeshDt = 32ms` (~30 Hz) on coarse/mobile, `18ms` (~55 Hz) on desktop (bypassed immediately on `forceMesh` or seed change).
  - Bubble matrix rebuilds throttled to `minBubbleDt = 55ms` (~18 Hz) on mobile, `32ms` (~30 Hz) on desktop.

---

## 8. Embedded Toppings, Tajín & Rigid-Body / Flow Physics (`fruits.ts`)

### Placement & Composition Rules (`buildFruitLayout`)
- Deterministic placement per `seed` respecting flute valleys (`fluteIndent`), dome taper (`domeIndent`), and base material:
  - On **opaque Milk (`isCoconut`)**, ~68% of fine inlays seat close to the front creamy skin so chips/crumbs/zest read clearly on frame 0, while ~32% sit deeper to emerge organically mid-melt.
  - **Strawberry**: Mix of beveled slices, cut wedges, and small pieces (`variant 0..3`) with organic bend/curl.
  - **Blueberry**: Plump & gently squashed variants (`variant 0..2`) with recessed calyxes.
  - **Raspberry**: Procedural multi-drupelet clusters with Day-19 side-lit carnelian-ruby translucency (`RASPBERRY_LIGHT_UNIFORMS` synced to grazing side light `-112°`).
  - **Chocolate 50/50 split**:
    - 50% chunky rounded drops & pearls (`r = 0.028–0.056`) → exceed flow-riding threshold (`0.023`), so they **fall under gravity** once freed.
    - 50% finely divided bits (`baseR / 2, 3, or 4`, `r = 0.006–0.022`) → satisfy `isSmallFlowBit` (`<= 0.023`), so they **ride the melt flow** down the ice, stick, and drip filament to the floor.
  - **Kaksmulor**: 80% dark cocoa wafer chunks (`r = 0.058–0.096`, falling) + fine crumbs (`r = 0.018–0.042`, flow-riding), 20% golden butter biscuit.
  - **Shaved lemon**: Curled citrus zest ribbons (`r = 0.031–0.045`), all flow-riding.
  - **Superficial Tajín (`surfaceGroup`)**: Single `InstancedMesh` (`3,400` desktop / `1,700` mobile) spawned uniformly across X via superellipse inversion on the exact frozen skin (`rideOut = sz * 0.85 + 0.009`). **80% fine powder specks** (50% smaller scale) + **20% coarse chili flakes, sea-salt crystals & dark toasted specks**. Rendered post-ice in `surfaceScene` with `gl_FragColor.a = 0.25` (`createTajinMaterial(true)`) so Pass 6b's capillary seam blur never blurs flakes over the buried wooden stick; thumbnail specimens use `createTajinMaterial(false)` (`a = 1.0`).

### Lifecycle & Physics Rules (`update`)
1. **Frozen & Pre-Release Peel**:
   - **Large fruits**: `evaluateFruitGrip` = `rawGrip + seatHold - knockAccum`. As `exposure` rises (`0 → 1`), fruits thaw (`uThaw`), creep downward, tip over their cavity lip, and flat slices curl/peel (`bendUniform`). Hovering a loosened fruit (`exposure >= 0.28`) adds a subtle micro-wiggle.
   - **Small flow-riding bits (`isSmallFlowBit`)**: `shaved-lemon`, `chocolate <= 0.023`, `kaksmulor <= 0.056`, `raspberry <= 0.056`, `strawberry <= 0.072`. Evaluated via `evaluateSmallBitGrip` against `sampleExactIceSurface` (requiring BOTH protrusion outside live surface AND real surface retreat from frame-0 seat `baseSignedOut0`) — stay completely still until genuinely freed outside the skin.
   - **Release gate**: `shouldRelease = iceGone || (melt > (smallBit ? 0.10 : 0.14) && grip <= 0)`. On `dt === 0` (scrub), already-released fruits hide cleanly instead of freezing mid-air.
2. **Viscous Melt-Flow Riding (Small Bits & Released Tajín)**:
   - Decoupled `flowTime` from `detachTime` so slow-gliding bits never hit the 5-second despawn timer mid-slide.
   - Four sequential zones:
     1. **Popsicle body**: Downward surface tangent `t = g - (g·N)N` + meandering rivulet drift + flute valley pull + bottom-zone stick funnel + stick-slip squared pulses + live 3D pointer warmth boost, projected strictly outside `sampleExactIceSurface` (`signedOut >= rideOut`).
     2. **Sticky underside rim (`py <= yBotLive + 0.032 || ny <= -0.62`)**: Never falls off outer bottom corners while ice remains; creeps smoothly inward (`clamp((targetX - x) * 14, -1, 1)`) toward the wooden stick collar.
     3. **Wet birch stick (`py <= yBotLive + 0.014`, `|px| < STICK_HALF_W + 0.024`, `|pz| < STICK_HALF_D + 0.036`)**: Smooth `dt`-scaled meniscus hug (`1 - exp(-dt * 5.5)`, capped at `0.22 * dt` — no multi-frame snap!), gentle upper-stick lateral drift (`0.14`), tightening around the semicircular bottom arch (`STICK_BOT_ARCH_Y`) into `(0, 0)`.
     4. **Below stick tip (`py <= stickBottomY + 0.008`)**: Pulls cleanly inside/along the swaying vertical drip filament (`filRad` `0.022 → 0.010`) and streams downward off-screen until `y < -4.2` (Tajín) / `-5.2` (bits).
   - If `iceGone` while still on the body, transitions cleanly into gravity fall (`flowRiding = false`, `detachTime = 0`).
3. **4-Substep 3D Rigid-Body Falling Physics (Heavy Fruits/Chunks)**:
   - **Birth-cavity mask (`cavityDepth`, `stickCavity`)**: Captured at detachment and faded exponentially by distance from `detachOrigin` so newly freed berries glide out of their pocket with zero outward pop.
   - **Aerodynamics**: Anisotropic broadside drag + lift/flutter pitching torque on flat slices (`flatAero > 0`); linear + quadratic drag + Magnus spin curve on plump berries/chunks.
   - **Contact 1 (Live wet ice)**: Soft Baumgarte projection, velocity-gated restitution, wet-ice shear drag, no-slip rolling torque (`ω_roll = (N × v_t) / r`), and brief capillary suction (`~0.15–0.35s`) that breaks on overhang, speed, or shear.
   - **Contact 2 (Birch stick)**: Crisp wood clack-bounce (`restitution + 0.14`), tangential friction spin, and impact bend-squish.
   - **Contact 3 (Domino knock-loose)**: Falling fruit collides with protruding embedded fruits (`exposure >= 0.06`), imparts damped spring recoil (`jostleVel`), and increments `knockAccum` when `exposure > 0.65 && impactSpeed > 0.55` to knock nearly-free berries loose. (Skips first `0.05s` if originally closely packed to avoid frame-0 kicks.)
   - **Pairwise falling ↔ falling**: Mass-weighted separation, normal impulse, tangential spin exchange, impact squish (skips `flowRiding ↔ flowRiding` pairs).
   - **Despawn**: `y < -5.2 || (!flowRiding && detachTime > 5.0)`.
4. **Pointer Grab / Peel / Toss (`beginGrab`, `moveGrab`, `endGrab`)**:
   - Grabbable if detached in view or `exposure >= 0.28`.
   - Tugging an attached fruit stretches/peels it toward the pointer; pulling past peel threshold or ice melting frees it smoothly into air with velocity-tracked toss on release.

---

## 9. Separate Water Drops, Capillary Seam & Stick Overflow (`waterDrops.ts`)

### Rules & Edge Cases
- **Drop modes (`?drops=minimal|full|off`)**: Default is `'off'` (persisted in `localStorage` `v2`). When `hasDropField()` is false, Pass 6a is skipped completely for GPU savings.
- **Pass 6a/6b (Surface droplets + capillary seam)**:
  - Additive instanced metaball potential splats (`dropFieldRT`) resolved in fullscreen Pass 6b over `postIceRT` with Beer-Lambert drop tint (`dropSigma` / `dropCreamColor`), specular catchlights, and rim darkening.
  - Surface beads grow with `localHeat` + `liveHeat` (pointer proximity), break free past `breakFreeRadius`, leave a continuous wet rivulet trail ring buffer, and accept instant micro-beads from pointer frost-rubbing (`spawnFrostMeltDrops`).
  - **Berry-ice capillary seam blur**: Pass 6b blends a subtle wet meniscus blur strictly across `postIceRT.a` boundaries between `0.55` (fruit-contact ice) and `1.00` (emerging solid fruit) — ignoring `0.00` (air) and `0.25` (open ice & Tajín flakes) so mid-air falling berries and Tajín never halo.
- **Pass 6c (3D Pendants, Bottom Pearls, Stick Glaze & Tip Filament)**:
  - **Rayleigh-Plateau bottom-rim pendants**: Dynamic lathe meshes (`updatePendantLatheGeometry`) anchored to live accumulation lows on the bottom rim; couple elastic recoil & stretch back into `meltState.pendantPull[0..3]` for `shape.ts` bottom lobes.
  - **Bottom-rim crystal pearls**: Single instanced draw call, merge-aware, clamped inside rim bounds (zero corner overhang).
  - **Stick glaze overlay & flow streams**: Visible `melt ∈ (0.16, 0.90)`, driven by `stickWetness`.
  - **Bottom-stick overflow filament lifecycle**:
    - `m < 0.21` or `wetOverflowGate < 0.04`: hidden & reset.
    - `m ∈ [0.22, 0.67]`: continuous glossy syrup filament stretches smoothly off-screen (`targetReach = overflowAmt * 2.45`).
    - `m ∈ [0.66, 0.74]`: filament necks and pinches off (`tipFilamentTailDrop`).
    - `m ∈ [0.71, 0.875]`: emits up to `TIP_FINAL_DROPS_MAX` slow lingering drops (`growing → pinching → recoiling`) with falling drop pool.
    - `m >= 0.88`: stops completely.
    - **Scrubbing edge case (`scrubbed = dt === 0 || |m - prevTipMelt| > 0.04`)**: Immediately snaps filament reach & final-drop preview pose deterministically without ghost trailing drops.

---

## 10. Multi-Pass Rendering, Boot Loader & Input Arbitration (`main.ts`, `customizeIcons.ts`, `style.css`)

### Multi-Pass Pipeline (`renderPicturePasses`)
1. **Lighting lock**: `solidLights.rotation.y = camAzimuth` so the backlit softbox and key lights stay studio-consistent across full 360° orbit; grazing side key light locks at `camAzimuth - 112°` (or world-anchored in topping debug mode).
2. **Pass 1**: Back-face ice depth → `backIceZRT` (`HalfFloat`).
3. **Pass 2**: Solid fruits + wood stick depth → `interiorZRT` (`HalfFloat`).
4. **Pass 3 / 3b**: Lightbox backdrop + solids → `bgRT`; internal bubbles → `bubblesRT` (skipped when hidden/coconut/melted; clears once via `bubblesRtHasContent`).
5. **Pass 4**: 3-level separable 9-tap Gaussian blur pyramid (`bgBlur1RT` 1/2, `bgBlur2RT` 1/4, `bgBlur3RT` 1/8).
6. **Pass 5**: Blit `bgRT` → `postIceRT` (color + depth), render optical `iceScene`, then render `surfaceScene` (Tajín) with hardware depth test.
7. **Pass 6a/6b/6c**: `dropFieldRT` → fullscreen resolve into `compositeRT` → blit depth & render 3D pendants / stick flow / tip filament.
8. **Pass 7**: Fullscreen display composite (ACES/photographic film curve, wireframe loader crossfade `reveal`, optional `?mask` alpha view).
- **WebGL2 FBO Blit edge case (`tryBlitRT`)**: Uses `gl.blitFramebuffer` to avoid 5 redundant scene re-renders (~35–45% GPU speedup), with automatic runtime verification and seamless fallback to full re-render if `blitEnabled` is false or dimensions mismatch.
- **WebGL context loss edge case**: `webglcontextlost` pauses rendering (`contextLost = true`); `webglcontextrestored` rebuilds all RTs and marks `renderDirty = true`.

### Boot & Loader Rules
- **Normal interactive boot**: Shows an instant hidden-line wireframe drawing (`createWireLoader`, with soft X-ray embedded stick pass) on frame 0 while building studio env, textures, ice, fruits, and drops asynchronously in staggered frames, then crossfades over `REVEAL_DURATION = 1.6s` and disposes `wireRT` + wireframe geometries (`endWire()`).
- **Paused boot (`?paused`)**: Synchronous frame-0 ready render (`reveal = 1`), no wireframe animation, ideal for deterministic headless captures.
- **Loader hold (`?loader`)**: Freezes on the wireframe drawing for inspection.

### Camera, Orbit, Touch & Grab Arbitration
- **Framing**: Desktop `(0, -1.56, 7.09) → (0, -0.22, 0)`; Portrait mobile (`w <= 860 && h > w`) `(0, -1.58, 6.52) → (0, -0.35, 0)`. Smooth telephoto dolly-back (`MELT_ZOOM_OUT_MAX = 1.15`) as `melt` progresses from `0.05 → 0.77`.
- **Polar tilt band**: `minPolarAngle = π/2 - 0.35`, `maxPolarAngle = π/2 + 0.31`; full 360° azimuth spin; `minDistance = 3.2` (`1.35` in topping debug mode), `maxDistance = 9.8`.
- **Capture-phase input routing**:
  - **Touch**: 1 finger grabs loose fruit (priority 1) or melts/rubs frost (keeping `orbit.enabled = true` with `touches.ONE = null` so OrbitControls seamlessly catches a 2nd finger!); 2 fingers immediately cancel melting and perform `DOLLY_ROTATE`.
  - **Mouse/Pen**: Left-drag on loose fruit grabs/peels/tosses; left-drag on ice melts & wipes frost (`orbit.enabled = false`); left-drag outside ice or right-drag anywhere orbits 360°.
  - **Event coalescing**: `pointermove` stores latest `(x, y)` and processes at most one raycast per animation frame.
  - **Recovery**: `pointercancel` and window `blur` call `clearTransientInput()` to prevent stuck presses, stuck grabs, or locked orbit controls.
- **Fall time-dilation (`?fall=pause|slow|off`, default `'off'`)**: Optionally slows/pauses melt while a detached fruit is falling through frame.

### Unified Bottom Dock, Popovers & Baked Icons (`main.ts`, `customizeIcons.ts`, `style.css`)
- **Dock structure**: `9 preset thumbnails | Ingredient (cube) · Tastes (textured circles) · Toppings (3D toppings)` inside `#preset-dock` (`z-index: 6`).
  - Auto-hides on desktop into `.is-peeking` lip after `1.1s` idle (disabled on mobile/touch, while hovered/focused, when paused, or while any popover is open).
  - Stays steady (`scale(1)`) when `.has-popover` is active so anchored stacks never jump under the cursor.
  - **Multi-item slot layouts (`data-count`)**: `0` (dashed `+` ring or pure-milk drop), `1` (centered hero), `2` (diagonal pair), `3` (triangular trio), `4+` (2×2 cluster + dark `+N` counter badge).
- **Baked icons (`customizeIcons.ts`)**: Offscreen WebGL studio renders (cached once on first reveal/open):
  - 2 cubes (`Water`, `Concentrated Milk`),
  - 20 taste orbs (all 10 flavors × both `water` translucent ice & `coconut` creamy marbled textures via one shared `ShaderMaterial`, with Kiwi seeds in both),
  - 7 3D topping specimens.
- **Frameless stacked popovers (portaled to `document.body`, `z-index: 5`)**:
  - Portaled outside `#preset-dock` so dock `transform` and mobile `overflow-x: auto` never clip them.
  - Zero card background/border/header: Ingredient = 2 big stacked cubes, Tastes = 2×5 big textured orbs, Toppings = 1×7 tall vertical berry stack (`clamp(62px, 8.6vh, 84px)`).
  - **Animations**: Opening springs upward bottom-to-top from behind the frosted dock (`stack-pop-in`, `440ms`) into gentle out-of-phase levitation (`stack-float`, disabled on hover & `prefers-reduced-motion`). Closing releases bottom-to-top under gravity (`stack-fall-out`, `420ms`, tumbling behind the dock) and hides after `620ms`.
  - **Selection**: Ring-free — purely via scale (`1.22×` vs `0.86×`), full saturation/opacity, and deeper drop shadow.
  - **Labels**: Full-rounded (`9999px`) frosted-glass pills (`6px 13px` padding), counter-rotated level to the side of stacked items on desktop hover, hidden on mobile `<= 860px`.
  - **Persistence & closing**: Clicking options keeps the stack open; clicking outside (drag `< 8px` so orbit drags never accidentally dismiss!), clicking the active slot again, pressing `Escape`, or picking a preset triggers the fall-down close. Ambient melting pauses (`dt = 0`) while a stack is open.

### Shortcuts, Persistence, URL Flags & Test Hooks
- **Keyboard shortcuts** (ignored when meta/ctrl/alt held or inside inputs): `Space` pause/resume, `R` reset melt, `N` next seed, `C` toggle customize stack, `1–9` select preset, `Escape` close stack.
- **URL query flags**: `?clean`, `?seed=N`, `?melt=0..1`, `?paused`, `?loader`, `?drops=minimal|full|off`, `?fall=pause|slow|off`, `?turntable=0..1`, `?toppings=outside|both|inside`, `?topping=<id>`, `?air_raspberry`.
- **`localStorage` (`codevember-03-melt-settings-v2`)**: Persists `speed`, `turntable`, `frost`, `bubbles`, `drops`, `onFall`, and `dropDebug` with bounds validation (`readFinite`) and silent migration from `v1` (resetting legacy turntable to `0`).
- **Inspection API (`window.__day03`)**: Exposes `setMelt`, `step`, `warmAt`, `setSeed`, `setRecipe`, `getRecipe`, `applyPreset`, `getPresets`, `setMaskMode`, `setDropMode`, `setFallMode`, `setDropDebug`, `getDropDebug`, `setCamera`, `getCamera`, `getGrabbableFruits`, `setToppingDebug`, `setDockPeeking`, `setCustomizeOpen`, `getState`.
