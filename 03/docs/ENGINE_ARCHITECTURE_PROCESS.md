# Day 03 · Melt v2 — Optimal Engine Architecture & Implementation Process

A systematic, performant engineering blueprint for rebuilding the melting popsicle as a **general, orientation-aware, multi-material simulation engine** where **layers, coatings, and embedded/melting particles** are declarative models plugged into shared physical fields.

> **Core Proof Invariant (Gravity-Vector Independence):**
> No solver may hardcode "down" as `-Y` or "drip anchor" as `stickBottomY`. Every thermal runoff, liquid film flow, pendant pool, capillary release, fracture hinge, and particle trajectory operates against the **live popsicle-local gravity vector** $\mathbf{g}_{\text{local}} = \mathbf{Q}_{\text{body}}^{-1}\,\mathbf{g}_{\text{world}}$. Tilting the popsicle by $35^\circ$, $90^\circ$, or $180^\circ$ automatically shifts rivulets, pools, drop break-off locations, and fruit trajectories without a single special case.

---

## 1. Architectural Shift: Why Separate Models from Solvers

In v1, popsicle geometry (`shape.ts`), fluid film (`liquidFilm.ts`), ice optics (`popsicleIce.ts`), inclusions (`fruits.ts`), and drips (`waterDrops.ts`) share hardcoded assumptions:
- Fixed cylindrical UV topology (cannot open cavities, expose an inner chocolate core, or split into islands).
- Scalar-only liquid film (cannot mix melted strawberry juice with dark melted chocolate streaks).
- Hardcoded `-Y` gravity and stick-tip anchor (`yBotLive`, `STICK_BOT_ARCH_Y`).
- Per-topping custom branches (`if (kind === 'tajin') ... else if (kind === 'chocolate') ...`).

In v2, the engine owns **four universal physical substrates**, and every edible element is simply a **data-driven model** declaring material properties and couplings to those substrates:

```mermaid
flowchart TD
    G["World Gravity g_world & Body Orientation Q_body"] --> GL["g_local = Q_body⁻¹ · g_world"]
    P["3D Pointer Raycast + Heat Brush"] --> TH["1. 3D Thermal & Phase Grid (T, solidFraction, materialWeights)"]
    GL --> FILM["2. Surface Multi-Pigment Thin-Film Solver (h, RGB, viscosity, wetMem)"]
    TH -->|"phase change mass + pigment + viscosity"| FILM
    TH -->|"iso-surface & SDF + ∇SDF"| ISO["Surface Extractor / Volumetric Raymarcher"]
    TH -->|"local T & solid support"| COAT["3. Coating Models (Powder · Glaze · Brittle Voronoi Shell)"]
    TH -->|"local T & 6-point grip"| PART["4. Particle & Inclusion Models (Rigid · Soft · Melting · Granular)"]
    GL --> COAT
    GL --> PART
    FILM -->|"surface shear & pigment bleed"| COAT
    FILM -->|"surface drag & capillary grip"| PART
    PART -->|"melting chip pigment + mass bleed"| FILM
    COAT -->|"softened shell pigment bleed"| FILM
    FILM -->|"pooling where dot(N, g_local) > 0"| DRIP["Detached Droplet & Filament Pool (3D Metaballs / Particles)"]
    GL --> DRIP
```

---

## 2. Flexible Model Schemas (Data-Driven Composition)

Everything on or inside the popsicle is authored as a composable `PopsicleBlueprint`:

### 2.1 Material Registry (`MaterialDef`)
Every substance (water ice, condensed milk, dark chocolate ganache, brittle magic shell, chocolate chip, berry flesh, Tajín powder) shares one physical/optical descriptor:

```ts
export interface MaterialDef {
  id: string;
  // Thermal & phase-change physics
  meltTempC: number;          // e.g. -2°C water ice, -5°C cream, 30°C chocolate chip, 33°C shell
  latentHeat: number;         // thermal inertia (controls how stubbornly it resists melting)
  conductivity: number;       // heat diffusion speed inside this material
  // Liquid phase rheology (when melted into surface film)
  viscosity: number;          // 1.0 watery juice .. 12.0 thick ganache
  surfaceTension: number;     // controls pinning threshold h_pin & pendant drop radius
  liquidPigment: [number, number, number];
  // Solid mechanics (for shells / inclusions)
  density: number;
  brittleness: number;        // 0 = plastic/softens, 1 = fractures cleanly (magic shell)
  adhesion: number;           // capillary cling to wet surfaces
  // Volumetric optics
  opacity: number;            // 0 = crystal clear Beer-Lambert .. 1 = opaque SSS cream/chocolate
  sigma: [number, number, number];
  albedo: [number, number, number];
  sssColor: [number, number, number];
  roughnessFrozen: number;
  roughnessWet: number;
  microShards?: number;       // frozen sugar/ice crystal sparkle intensity
}
```

### 2.2 Volumetric Layers (`LayerModel`)
Layers define the initial 3D material field `M(x, y, z)` at boot by evaluating an ordered stack of CSG/field primitives into the 3D grid:
- **`ShellBodyLayer`**: Base molded popsicle volume (Water Ice or Concentrated Milk).
- **`CoreLayer`**: Inner SDF primitive (e.g., cylindrical/capsule **chocolate ganache core** or caramel core centered around the stick — written with higher priority into `materialWeights`).
- **`GradientSplitLayer`**: Vertical/angled dual-flavor blend (`Flavor A` / `Flavor B`) with domain-warped interface.
- **`SwirlPocketLayer`**: 3D warped fBm pockets (condensed-milk marbling or fudge ribbons) baked directly into the voxel material weights.
- **`ProceduralSeedLayer`**: Volumetric inclusions like Kiwi seeds evaluated cheaply in the fragment shader when `w_kiwi > 0`.

> Because layers bake into one unified 3D material texture at build time, **rendering cost is O(1) regardless of how many layers or cores are stacked.**

### 2.3 Coatings (`CoatingModel`)
Coatings wrap the initial iso-surface (`sdf == 0`) and choose one of three physical behaviors:
1. **`GranularPowderCoating` (e.g., Tajín, crushed nuts, cocoa dust)**:
   - Dual representation: procedural shader tint (modulated by cumulative surface wash-off) + instanced 3D grains (`fine` / `coarse` size spectrum).
   - Releases when underlying `solidFraction < releaseThreshold` or `filmThickness > washThreshold`; transitions into `SurfaceAdvectedParticle` driven by the live surface liquid velocity field $\mathbf{v}_{\text{film}}$.
2. **`BrittleShellCoating` (e.g., Magnum dark-chocolate shell / magic shell)**:
   - Pre-fractured Voronoi shell (`48–80` shards with welded seam normals while intact).
   - Each shard tracks `3–4` inner anchor points querying `sampleSolidFraction(anchor)` and `sampleTemp(anchor)`:
     - `support > 0.65 && T < meltTempC`: locked rigid, seams invisible.
     - `0.25 < support <= 0.65`: micro-hinge separation reveals hairline cracks with wet ice glinting underneath.
     - `support <= 0.25`: detaches into a rigid-body shard that slides/tumbles along $\mathbf{g}_{\text{local}}$.
     - `T >= meltTempC` (direct pointer warmth): softens (`softness += dt`), sags locally along $\mathbf{g}_{\text{local}}$, and bleeds dark chocolate `(mass, pigment, viscosity)` into the surface liquid film.
3. **`GlazeFrostCoating` (e.g., freezer hoarfrost rime, sugar glaze)**:
   - Lives directly as a scalar coverage channel on the surface film mesh/grid; clears thermally from ambient air, pointer warmth, or passing liquid waves.

### 2.4 Embedded & Surface Particles (`ParticleModel`)
Every fruit, chunk, chip, crumb, or speck runs through **one unified state machine** parameterized by traits (no per-flavor `if` trees):

| Trait | Heavy Rigid (Blueberry, Chunky Chocolate, Wafer Chunk) | Soft-Thaw Flat (Strawberry Slice) | Melting Inclusion (Melting Chocolate Chip) | Light Flow-Riding (Fine Choc Bit, Lemon Zest, Crumbs, Tajín) |
| --- | --- | --- | --- | --- |
| `gripSamples` | 6-point surface SDF support | 6-point SDF + peel torque | 6-point SDF + thermal soften | Exact iso-surface clearance `signedOut` |
| `thermalDeform` | `none` | `curl + wet thaw` | `slump along g_tangent + bleed pigment into film` | `wet gloss` |
| `postReleaseMode` | Rigid body (`g_local`, bounce, domino knock) | Rigid body + anisotropic flat aero lift | Smears/shrinks while bleeding, remnant slides | Advected by surface film $\mathbf{v}_{\text{film}}$ & drip stream |

---

## 3. Core Engine Subsystems & Performance Budget

Target budget: **<= 8 ms/frame on desktop (120 Hz capable), <= 13 ms/frame on mid-range mobile (60 FPS locked)**.

### 3.1 3D Thermal & Multi-Material Grid (Compute / Ping-Pong 3D Texture)
- **Resolution**: `48 × 72 × 24` (`82,944` voxels) on desktop; `32 × 48 × 16` (`24,576` voxels) on mobile.
- **Storage** (2 compact `RGBA16F` / `RGBA8` 3D textures):
  - `StateTex`: `R = solidFraction [0..1]`, `G = temperature T`, `B = sdf (re-distanced every N steps)`, `A = surfaceWash`.
  - `MaterialTex` (static after recipe build, 4-channel blend weights or `matIdA, matIdB, blend, seedNoise`).
- **Update step (1 lightweight shader/compute pass at 30 Hz)**:
  1. 6-neighbor 3D heat diffusion ($\nabla^2 T$) weighted by per-material `conductivity`.
  2. Boundary warming where `solidFraction ∈ (0, 1)` (air contact) + pointer 3D spherical heat brush at `pointerHitLocal`.
  3. Phase transition: when `T > T_melt(mat)`, reduce `solidFraction` proportional to `(T - T_melt) / latentHeat`, and record `dMass` (melted mass emitted this tick) to feed directly into the surface liquid film!
  4. **Tilt-aware gravity advection of soft molten cores**: If an exposed core material is molten (`viscosity` moderate, `solidFraction == 0` outside), advect a small molten-core fraction along $\mathbf{g}_{\text{local}}$ so warm ganache visibly oozes out in whichever direction gravity points!

### 3.2 Iso-Surface Extraction & Volumetric Optics
- **Surface Nets (recommended for mobile + WebGL2/WebGPU parity)**:
  - Runs on the `32×48×16` / `48×72×24` grid at `20–30 Hz` (in a Web Worker or WebGPU compute shader, `< 1.2 ms` for `24k` cells).
  - Produces a clean, watertight, topology-free quad/triangle mesh that automatically handles **caves, holes, exposed chocolate cores, asymmetric pointer scoops, and separated ice islands** with zero UV seam distortion!
  - Smooth normals come directly from central differences of the 3D `sdf` field (eliminating jagged mesh facets!).
- **Multi-Material Optical Fragment Pass**:
  - Samples the 3D `MaterialTex` + `StateTex` along a short 4–6 step interior ray march (`vWorldPos → refract(-V, N)`) to accumulate Beer-Lambert transmittance through **multiple layers**:
    - Translucent outer strawberry ice naturally reveals a dark opaque chocolate core sitting inside it!
    - As the outer ice thins over the core, transmittance rises smoothly until the core itself becomes the live surface mesh with its own roughness and SSS!
  - Keeps our proven **half-res separable blur pyramid** + **WebGL2 FBO blit** + **camera-relative fp16 depth** for embedded solid fruits.

### 3.3 Orientation-Aware Surface Thin-Film Solver (Mesh-Native, Zero UV Pole Bias)
Instead of a cylindrical UV grid that assumes vertical `-Y` flow, run the thin-film solver directly on **surface cells / tangent-projected 3D boundary voxels** (or dual-graph of the live iso-surface):
- **State per active surface voxel**: `(h, pigment_R, pigment_G, pigment_B, viscosity, wetMem)` — stored in a compact sparse list of active boundary voxels (`~3,000–6,000` cells instead of a dense 3D grid!).
- **Gravity-driven flux along ANY tilt angle**:
  - For each surface cell $i$ with outward normal $\mathbf{N}_i$:
    $$\mathbf{g}_{\parallel, i} = \mathbf{g}_{\text{local}} - (\mathbf{g}_{\text{local}} \cdot \mathbf{N}_i)\,\mathbf{N}_i$$
    - Flux flows to neighbor cells $j$ weighted by $\max(0, \hat{\mathbf{d}}_{ij} \cdot \mathbf{g}_{\parallel, i})$!
    - Speed scales inversely with local `viscosity` and nonlinearly with Huppert excess $\max(0, h_i - h_{\text{pin}})^{2.2}$!
    - **Pigment & viscosity advect conservatively** with mass: when a melting chocolate chip or exposed chocolate core injects dark high-viscosity mass into cell $i$, it streams down along $\mathbf{g}_{\parallel}$ and mixes naturally with strawberry juice below!
- **Universal Drip Detachment Rule (Works at ANY Tilt!)**:
  - Define the **overhang / downward-facing factor**:
    $$\alpha_{\text{hang}} = \operatorname{smoothstep}\!\left(0.35,\; 0.85,\; \hat{\mathbf{g}}_{\text{local}} \cdot \mathbf{N}_i\right)$$
    (Notice: $\hat{\mathbf{g}}_{\text{local}} \cdot \mathbf{N}_i > 0$ means the surface normal points *with* gravity — i.e., it is an **underside** relative to the current tilt!)
  - Wherever $\alpha_{\text{hang}} > 0$ AND $h_i > h_{\text{drip}}(\text{surfaceTension}, \text{viscosity})$:
    1. Mass transfers smoothly from the film into a **Dynamic Pendant Anchor** at that exact 3D point (not hardcoded to bottom corners or the stick!).
    2. When the popsicle is upright ($\theta = 0^\circ$), $\hat{\mathbf{g}}_{\text{local}} \cdot \mathbf{N}$ peaks on the bottom rim and stick tip → drops hang from the bottom rim and stream down the stick, matching v1!
    3. **When tilted $40^\circ$ right**, $\hat{\mathbf{g}}_{\text{local}} \cdot \mathbf{N}$ peaks along the **entire right flank and lower-right corner** → rivulets curve diagonally across the face toward the right edge, pool along the tilted right side, and **pinch off directly from the tilted right edge and fall straight down along $\mathbf{g}_{\text{world}}$** (missing the stick completely)!
    4. **When tilted $90^\circ$ horizontal**, drops form along the entire lower horizontal side and drip off in a row of Rayleigh-Plateau pendants!
    5. **When inverted $180^\circ$**, liquid flows *toward the dome* and drips off the rounded top tip!

### 3.4 Detached Droplets, Filaments & Stick Contact
- **Unified Stick SDF + Body SDF**: The birch stick is simply a non-melting rigid SDF (`meltTempC = ∞`) participating in the exact same surface film & contact solver.
- **Filament vs. Pendant Drop**: Determined physically by the local **Ohnesorge / capillary flow rate** $Q_{\text{in}}$ into an anchor:
  - High $Q_{\text{in}}$ + high `viscosity` → stretches a continuous **viscous filament** along $\mathbf{g}_{\text{world}}$ (built as a dynamic verlet ribbon/tube aligned with $\mathbf{g}_{\text{world}}$ + gentle sway).
  - Low $Q_{\text{in}}$ → forms discrete Rayleigh-Plateau **pendant drops** that grow, neck, pinch off, and fall straight along $\mathbf{g}_{\text{world}}$ while carrying the exact mixed `pigment_RGB` from their source pool!

### 3.5 Rigid/Soft/Melting Particle Solver
- **Substepped (2–4 substeps)** in popsicle-local space using $\mathbf{g}_{\text{local}}$ while attached/sliding, transitioning to world space with $\mathbf{g}_{\text{world}}$ (plus body angular velocity $\boldsymbol{\omega}_{\text{body}} \times \mathbf{r}$ if actively tilting!) once detached:
  - **Attached → Released**: 6-point solid-fraction support test against `StateTex` + tangential gravity shear vs. `adhesion`. Tilting the popsicle increases tangential shear on the downward-facing face so exposed berries on the underside peel loose sooner than berries resting on the upward-facing face!
  - **Melting chocolate chips**: Track `chip.softness ∈ [0, 1]`. While `T > chip.meltTempC`, deform chip vertices along $\mathbf{g}_{\parallel}$ (elongating teardrop smear), shrink solid radius slowly, and inject `(dMass, chocPigment, chocViscosity)` into the nearest surface film cell.
  - **Surface-riding small bits & Tajín**: Advect directly along surface film velocity $\mathbf{v}_{\text{film}}$; if the cell they ride enters a pendant drop or filament (`alpha_hang > 0.7 && dropPinch`), transfer the particle straight into that falling drop/filament!

---

## 4. Systematic Implementation Roadmap

Build strictly in **6 verifiable vertical slices** — never adding visual polish to layer $N+1$ until layer $N$ passes its physical invariant tests:

| Phase | Deliverable | Key Engineering Gate |
| --- | --- | --- |
| **Phase 1: Volumetric Kernel & Tilt Rig** | `32×48×16` / `48×72×24` 3D thermal/SDF grid + Surface Nets extractor + interactive body tilt control (`Q_body`) + pointer 3D heat brush | Zero-artifact asymmetric pointer cavities; smooth normals; `< 2 ms` update on mobile |
| **Phase 2: Multi-Material Layers & Cores** | `MaterialDef` registry + CSG layer baker (water ice, milk cream, inner chocolate ganache core, swirled pockets) + 4–6 step volumetric fragment raymarch | Outer vanilla/berry layer melts away to expose crisp chocolate core with distinct `meltTempC` & optics |
| **Phase 3: Orientation-Aware Color Thin-Film** | Sparse boundary-cell thin-film solver driven by $\mathbf{g}_{\parallel}$, carrying `(h, RGB, viscosity, wetMem)` + dynamic pendant anchors where $\hat{\mathbf{g}}_{\text{local}} \cdot \mathbf{N} > 0.35$ | **Tilt Proof Gate #1** (see Section 5): tilting shifts rivulets, pooling, and drop break-off automatically |
| **Phase 4: Unified Particle Engine & Melting Chips** | Unified particle state machine (rigid berries, soft slices, flow-riding crumbs, **melting chocolate chips** bleeding dark streaks into film) + stick SDF coupling | **Tilt Proof Gate #2**: underside berries peel first; melting chips smear along $\mathbf{g}_{\parallel}$ and tint drips brown |
| **Phase 5: Coatings (Powder & Voronoi Shell)** | `GranularPowderCoating` (Tajín advected by $\mathbf{v}_{\text{film}}$) + `BrittleShellCoating` (Voronoi fracture shards with anchor support + direct-heat softening) | Cracking shell reveals wet core underneath; shards hinge/drop along $\mathbf{g}_{\text{world}}$; warm pointer melts shell locally |
| **Phase 6: Optical Compositing & UI Polish** | Screen-space metaball drop resolve + capillary seam meniscus + studio lighting + frameless bottom-bar recipe builder | Locked 60 FPS on mobile (`390×844`) & 120 FPS desktop; `0` console/WebGL errors |

---

## 5. Verification Proof Protocol: The "Tilt Test" Suite

To prove the engine is genuinely physically driven (rather than scripted for an upright popsicle), automate the following **5 deterministic Playwright + `__engine` verification proofs**:

1. **Proof 1 — Upright Baseline ($\theta = 0^\circ$):**
   - Film rivulets stream straight down `-Y`, converge onto the bottom rim and birch stick, and >90% of detached droplets originate at `y ≈ yBotLive` or `stickBottomY`.
2. **Proof 2 — $40^\circ$ Tilt Shift (Drop Relocation Proof):**
   - Tilt the popsicle `40°` right (rotating `Q_body` around Z while keeping `g_world = (0, -9.81, 0)`).
   - **Pass criteria**:
     - Film velocity vectors on the front face rotate by `~40°` toward the lower-right edge (`meanAngleError < 8°`).
     - Dynamic pendant anchors spawn along the **tilted right flank & lower-right corner** (zero drops spawning on the now-upward-facing left edge!).
     - Detached drops fall straight vertically in world space (`|vx_world| < 0.08`), cleanly missing the tilted wooden stick.
3. **Proof 3 — $90^\circ$ Horizontal Drip Row:**
   - Tilt `90°` sideways.
   - **Pass criteria**: Multiple pendant drops form along the full horizontal lower side of the popsicle body and pinch off vertically along `-Y_world`; stick overflow drops to `0` since the stick is horizontal and dry on its upper edge.
4. **Proof 4 — Melting Chocolate Chip Pigment Trail & Core Breach:**
   - Place a chocolate chip on a white condensed-milk popsicle tilted `30°`, warm it above `30°C`.
   - **Pass criteria**: Chip mesh elongates along $\mathbf{g}_{\parallel}$; film cells directly down-gradient from the chip darken (`luminance drop > 35%`); the first droplet pinching off down-gradient carries tinted brown `pigment_RGB`.
5. **Proof 5 — Brittle Shell Fracture Under Tilt:**
   - Coat a berry popsicle in `BrittleShellCoating`, tilt `35°`, and warm the lower side.
   - **Pass criteria**: Shards on the downward-facing heated flank crack and detach under gravity first, tumbling vertically in world space, while cold supported shards on the upper flank remain intact.

---

## 6. Performance Guardrails (Mobile-First Engineering)

- **Fixed-timestep decoupled frequencies**:
  - Render & camera/pointer: `60–120 Hz`
  - Thin-film & particle physics: `60 Hz` (clamped `dt <= 0.033`, `2–4` rigid substeps)
  - 3D thermal grid & Surface Nets iso-surface rebuild: `20–30 Hz` (mobile) / `40–60 Hz` (desktop)
- **Zero per-frame allocations**: Pre-allocate all `Float32Array` grids, sparse boundary index lists, scratch vectors, and `InstancedMesh` pools.
- **No `Math.exp()` in CPU inner loops**: Use rational bell curves (`1 / (1 + k·d²)²`) or 1D LUTs for thermal/adhesion kernels.
- **Sparse active sets**: Only integrate film cells on the current iso-surface boundary (`~4,000` cells) and only evaluate `MaterialDef` optics inside the single screen-space/mesh fragment pass.
- **Hardware framebuffer blits (`gl.blitFramebuffer`)**: Reuse depth & color targets across passes with automatic runtime fallback, and bake procedural 3D noise once at `32³` (mobile) / `48³` (desktop).
