# 25 / Veil

2026-11-25

Four scraps of cloth, each its own colour, loose in a playground of glass. Two rooms side by side. The first has nine fans in its floor, three by three, each yours to run: together they carry the cloths, and where one is off they come down. A swing hangs in it, and now and then takes a cloth along. A tube in the lid, the slide, takes them over to the second room and drops them in a tub that spins. Every seven seconds the tub runs away and the fan in its floor goes off, and what was riding in it is shot up into the room, where a second, longer tube has its mouth: down a spiral, round the back, and into the first room again.

| | |
| --- | --- |
| the pad, bottom centre | the nine fans from above. A click turns one on or off, a held press (or `Shift` click) is a puff from it |
| `1` … `9` | a puff from that fan, laid out as a number pad: `7 8 9` the far row. With `Shift`, on or off |
| the slider, `↑` `↓` | how hard the running fans blow, which is how high they carry |
| `Space`, the Puff button | a puff from all nine, running or not, and from the fan in the tub |
| a click on the scene | a blast of air along the ray under the pointer |
| the button top right | all fans on or off |
| the Tube button, `T` | the tubes draw air or not |
| the Spin slider, `←` `→` | how fast the tub turns. With `?drum`, the drum: under about 3.1 rad/s it tumbles, over it it is a centrifuge |
| `R` | lay the cloths out again |

`?drum` is the other machine, a tumble dryer: a drum on its side that turns, the nine fans beside it, a tube from the door round to the back. `?tube=0` is the first room alone, as it began: no tubes, no tub, no swing. `?swing=0` takes only the swing away, `?spin=5` sets the tub's or the drum's speed. `?cloths=1` … `8` is how many cloths (four as it comes), `?fan=1.3` sets the level, `?fans=110110110` which fans run (pad order), `?puff=2` puffs every 2 s: for clips.

A test on top: a small ball sewn into the middle of each cloth, and a face on it, so they fly as little ghosts, white with a breath of their colour. It is behind `?ball`; `?ball=0.09` is a bigger head.

```sh
pnpm -C 25 dev
```

## How

There is no cloth engine for WebGPU to pull in. The physics engines that have soft bodies (Jolt, Ammo, Rapier) solve on the CPU, and the GPU cloth that exists is research code or demos: three.js's own `webgpu_compute_cloth` (springs as forces, pinned cloth), `jspdown/cloth` (XPBD in raw WGSL). So this is three.js's `WebGPURenderer` for the drawing and a solver of its own in TSL compute, in `src/sim.ts`:

- **The grid is implicit.** 88 × 88 vertices in three storage buffers (position, velocity, prediction). A vertex finds its neighbours from its own index, so there are no spring lists to build or upload.
- **Two passes per substep, 24 substeps a frame**, all in one compute pass. `integrate`: gravity and air drag, then a predicted position. `solve`: one Jacobi sweep of the distance constraints (weave, shear, bend), the six walls, and the velocity that follows from where the vertex ended up. Small steps instead of many iterations.
- **The air is a formula, not a simulation.** Nine columns, one over each fan. A column is a Gaussian that widens as it rises and thins by as much, so nine side by side add up to an even wind and one alone fades quickly. All of them tire with height, so the cloth finds the height where the air under it is its own falling speed: the level is how high the fans carry, and more fans carry higher. Under the lid a column turns outward, and a few sines keep it from repeating. The cloth feels the air through its normal: drag is strong against the face and weak along it.
- **Body instead of self collision.** Nothing stops a cloth without self collision from folding flat onto itself and staying a wad. Long struts over 4, 8 and 16 cells that only push keep two points from coming closer than 82 % of their distance along the weave: folds become round tubes, and the cloth keeps a volume. Measured as rms spread against the flat sheet, 0.38 without them, 0.8 with.
- **The ball is not a body.** The cloth within 16 stitches of the middle is pulled onto a sphere, each stitch to its own place on it, and where the sphere is and which way it faces is read off eight stitches on the rim of that wrap. So it is sewn in by construction and turns with the cloth. Those stitches are three times as heavy and take the wind as a ball does, the same from every side; the rest of the cloth collides with the sphere and drapes from it.
- **More cloths are more of the same buffer.** They lie one after the other in it, and a vertex finds which cloth it is in from its index, as it finds its neighbours. Same air, same walls.
- **Cloth against cloth, the cheap way.** Each cloth is stood in for by a sparse 8 × 8 of its own stitches, each the middle of a soft ball of radius 0.07 (the box is 2 across), and a stitch of another cloth that comes inside one is eased back out. To the others a cloth is a lumpy quilt, which in the tumble reads as cloth on cloth. Looked for on every fourth substep only: it is the dear part, about half again on top of the solver. Stitches inside another cloth went from 1.6 % to none. Not watertight: two that meet fast enough still pass through.
- **The tube is one more place the cloth may be.** A stitch is in the box, or within the tube's radius of a line of 40 segments; pushed out of both, it goes back to the nearer. Only a stitch past a wall ever looks for the line. In the box the air is drawn to the one mouth from all round and leaves the other as a jet; in the tube it runs along the line at 5 m/s, and the cloth takes it from every side, as a plug does and a sail does not. A cloth 0.72 across goes through a tube 0.36 across because the struts let it roll up, not wad.
- **The drum is a wall that is going somewhere.** A cylinder with three ribs, their place got from cos 3φ. The few centimetres of cloth lying on the wall take the wall's speed round the axis, on a rib four times as surely, and not along the axis, or the door could never pull a cloth off it. The fans are the same formula turned a quarter: they blow across. And the air in the drum goes round with it, at 70 % of its speed: that is all the centrifuge is. Cloth carried round wants out, and at 8 rad/s three quarters of it lies flat on the wall.
- **The tub is the drum stood on end.** A cone on its small end under a deck with a round hole in it. A stitch in the deck goes the shorter way out, up onto it or in to the wall. What lies on the wall or the floor goes round with it, and the air in it too.
- **The fan in the tub is a cannon.** The others' columns tire as they rise, which is what makes their slider a height. In the tub the air has nowhere to go but up, so this one keeps its speed to the deck and is spent just over it: that is where it leaves the cloth hanging, at the height of the long tube's mouth.
- **The swing keeps its own time.** A bar on two rods, going as a pendulum does and minding nothing. The uniforms stand still for the 24 substeps of a frame, and the bar must not: moved once a frame it goes its own thickness in one jump. So one float in a buffer of its own counts the substeps, in a compute pass of one element between the others, and the solver puts the bar where it is right then. The way the swing is going it takes the cloth with it; along the bar and down the rods the cloth only rubs, so it rides for a second or three and slides off.
- **Drawn from the same buffer.** The vertex stage reads positions straight from the simulation and takes its normal from the neighbours.

## Learned

- It started in a sphere with one fan, the air a Hill's spherical vortex (up the middle, down the wall, tangent to the wall). A box is simpler to collide with, and nine columns need no vortex: gravity brings the cloth down wherever a fan is off.
- Columns narrower than the gap between them leave dead ground, and the cloth beds down in it as a rope. They have to be wide enough to close ranks.
- A column that neither thins nor tires gives two states, on the floor or on the ceiling. The tiring is what makes the slider a height.
- One fan alone blows the cloth off itself and then has nothing to blow on. Carrying takes neighbours.
- The ghost hangs head up only in a light wind: the head is the heavy end and the skirt the sail. Blow harder and it tumbles like any rag, which is half the charm.
- The struts that give the cloth body fight the gathering at the neck and stretch a few stitches there to 2.5 times their length. Turning them off round the neck cured that and left the skirt a crumpled tissue. The stretch stays: it is under the folds.
- Over the drum the tube runs straight above it, and there "past an end of the drum" was not "in the tube": cloths stopped in the top of the tube for seconds, in still air. Past the wall counts too.
- Cloth that only rides the wall where it touches slides back down: it never left the bottom of the drum. With the layer on the wall carried along it is in the upper half 53 % of the time, and goes through the tube about once every twenty seconds.
- A wall that only takes along what touches it is no centrifuge: at 8 rad/s 7 % of the cloth was at the wall, the rest hung in the middle in still air. With the air turning too it is 74 %, and the tumble at 2.6 rad/s is as it was.
- The tub's fan was first a column like the nine. It lifted the cloths halfway up the tub and held them there, for a minute on end: a column that tires is a shelf, not a throw.
- The mouth of the long tube takes what comes within a hand of it and nothing else. It sits just over the deck, where the cannon leaves the cloth.
- A swing that holds what lies on it in every direction never lets go: a cloth sat on it for as long as anyone looked. One that holds only the way it is going is brushed past. Holding that way, rubbing the others, is the swing.
- The swing under the slide's mouth knocked the cloths away from it: five rides in a minute and a half against thirteen. Moved to the front of the room, and the mouths drawing from a little further (half strength at 0.4, not 0.3), it is seventeen, and as many back through the spiral.
- Cost per frame, headless, four cloths: 6.4 ms, with the tube 8.8, the drum and tube 9.3. One cloth alone is 3.8.
- WGSL's `smoothstep` with the edges the wrong way round is undefined, not reversed.

## Not yet

Self collision (a cloth passes through itself), the moment a cloth is half in the tube and held by the drum (a few stitches stretch to several times their length), the bar of the swing now and then getting between two stitches of a cloth it hits hard, the ghosts in the playground (`?ball` runs there, but their necks stretch badly in the tubes), shadows, anything but a flat look. `window.veil` in the console has `params` (all the uniforms), `setFans('101010101')`, `run(seconds)` and `probe()`.
