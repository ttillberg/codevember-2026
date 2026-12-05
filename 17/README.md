# 17 / Kelp

2026-11-17

A clear soda cup with a lid and a striped straw, and a small sea in it: a sand bed, a mossy stone with a tuft of green hair algae on it, five tufts of bladderwrack that sway, two clumps of water-milfoil reaching for the surface, two fish playing hide and seek among them, a turban shell, bubbles, caustics on the bottom. Kawaii on purpose.

```sh
pnpm -C 17 dev
```

## How it is drawn

WebGPU, one fullscreen raymarch (`src/scene.wgsl`), then bloom and a neutral tonemap (`src/post.wgsl`). No meshes. `src/lib.wgsl` is the handful of helpers both shaders share.

- **The cup** is one signed distance field: a tapered body and a lid with a rolled edge. Its wall has no thickness. Water fills it below `WY`, air above.
- **A ray through the cup** is bent at the wall where there is water behind it (not where there is air: that is the broken straw at the waterline), marched through the inside, mirrored under the water surface when it meets it too flat, and bent again on the way out. Up to five legs.
- **Inside**: the sand is a height field, the stone and the shell are blended ellipsoids and beads, a fish is a handful of ellipsoids in its own space.
- **The bladderwrack** (*Fucus vesiculosus*) is three flat fronds from one holdfast. A frond forks three times by folding space, with paired bladders along the rib and lobed tips. It is flat, so its outline, its thickness and its colour are drawn once at start into a 1024² atlas of four variants (`src/bake.wgsl`); in the march a frond is one texture read, pushed out of its plane by a bend the water works on.
- **The hair algae** on the stone (*Cladophora*, grönslick) is not a surface. Its threads are finer than a pixel, so it is a haze: a density and a colour at each point (noise drawn out along the flow, few threads at the edge, a thick dark heart), gathered in 24 jittered samples along each wet leg of the ray, inside a squeezed ball round the tuft.
- **The milfoil** (*Myriophyllum spicatum*, axslinga) is not marched either. Each stem is a card that turns to face the ray: where the ray passes the stem nearest, a whorl of feathered leaves is drawn as lines, as wide as a pixel at least. A whorl has two pairs of leaves at right angles, and each whorl is turned from the last, so as the camera goes round one pair shortens while the other opens.
- **The fish** are not animated in the shader. `src/fish.ts` moves them, a few numbers a frame: each steers toward a place it wants to be, round the straw and the stone and off the wall, points where it goes, curls into its turns and beats its tail as fast as it swims. A small game sets the places: they stroll among the plants, one hides between a bladderwrack and the wall while the other counts with its nose in the milfoil and then looks behind the wrong plants first; found, it bolts and they chase round the straw, and then it is the other's turn.
- **The water moves.** `src/water.ts` is a coarse grid of velocities over the inside of the cup, 12 × 14 × 12 cells, solved on the CPU the way Jos Stam's stable fluids are: the flow is carried along itself, then what would pile up is taken out. A stir becomes a swirl that turns for ten seconds or so. The wall is not cut out of the cells (a round wall in square cells is a staircase): each step the flow near it is just told it may not go outward. Half a millisecond a step.
- **The plants lean with the water.** Each has a spring, pulled by the flow read at three heights of it, and the shader bends the plant by that much, the top the most, the root not at all. The fish do not touch the plants: a fish drags the water round it along, and the plant feels the water.
- **A finger stirs.** A drag that starts on the water (its ray meets the water's cone between the sand and the surface) does not turn the cup: the water a little way in from the front of the glass is dragged where the finger goes, so a stroke across the front sets it turning, and a circle from above stirs it like a spoon. The fish are carried with the flow while they keep swimming where they meant to.
- **Blowing down the straw** (`src/straw.ts`, hold the straw where it stands out of the water). The air comes out where the straw stands in the sand: sixteen bubbles at most, points the shader draws as beads in a column round the straw, each rising at its size's speed, wobbling, carried by the water. The air takes the water up with it, so the grid gets an upward push along the straw and makes the rest itself: up in the middle, out under the surface, down the wall, back in along the sand. Where bubbles break the surface it gets rings and a chop, fading when they stop. The first bubbles give the fish a fright.
- **Light**: one sun with soft shadows and occlusion from the same field, a tileable caustic (after Dave Hoskins) projected down the sun's direction with its red and blue a little apart. The water's own colour lies thick on the water and thin on the things in it, so they keep their colours.
- **The glass** mirrors tall light panels that turn with the camera, so it has its streaks from every side. The shadow on the floor is the colour of the water.

## The pixel look

`?px=3` draws the same scene a third as wide and as high (`?px=4`, `5`: coarser) and lets the browser scale it up hard-edged. Nothing else: the same light, the same colours, on a ninth of the pixels, so it runs where the full frame does not.

- **Thin things keep a pixel.** The milfoil's threads and stems fade out below a pixel's width in the soft frame; here they hold. The hair algae's samples are not staggered, so it has no grain.
- The camera starts closer, so a fish is more than a handful of pixels.
- `&pal` cuts the colours down to 35 (`toPalette` in `src/post.wgsl`), every one flat. They are the scene's own: most came out of frames of it (ffmpeg's `palettegen` over crops of the inside of the cup, a little more saturated than they are), the rest are by hand for what is small but matters: the room's one pink, the straw's reds, the fish, the bladderwrack's ochre.
- `&pal=dither` nudges each pixel by an ordered dither before the choice, so a slope between two colours becomes a weave.

## Controls

- **Hold the straw**: blow down it. **Drag on the water**: stir it. **Drag anywhere else**: turn the cup. **Wheel / pinch**: come closer.
- `?still` no idle turn, `?yaw= &pitch= &dist= &t=` a fixed shot, `?dpr=1` a lighter frame, `?px=3` the pixel look (below), `?clean` no title.
- `?study` one plant alone on white (`&seed=` picks it), `?study=slick` the stone and its tuft, `?study=milfoil` a clump of milfoil, `?ty=` the height the camera looks at, `?fps` the frame rate in the corner, `?stir` a spoon goes round the cup for a few seconds at the start, `?blow` somebody blows down the straw.

## Learned

- A march that stops at "close enough for this distance" leaves the entry point outside the solid, and the step inside then exits at once: bands of bare backdrop across the water. The first hit has to be tight.
- Baking the frond into a texture did not make the frame faster. The cost was never the shape: it is the number of steps a ray takes past thin leaves, times the plants it has to ask at each one.
- Things finer than a pixel should not be marched or sampled at all. Sampling a thin sheet at random gave stipple; one look at the nearest point of a card that faces the ray gave clean lines for nothing.
- Behaviour does not belong in the shader. A fish that has to decide where to go next is twenty lines of state on the CPU and a vec4 on the GPU; the same thing as a function of time alone would have been a circle.
- A fluid does not need the GPU or a fine grid to be worth having. Each plant can only lean as a whole, so two thousand cells already say more than the plants can show.
- Cutting each channel down to a few steps is not a palette: it dotted the flat pink wall and turned the water green. A pixel look wants few colours that are the right ones, and the cheapest way to find them was to ask ffmpeg for the palette of a few screenshots, then add by hand the small things it averaged away.
- Sand met at the wall is sand in section: it wants the wall's normal and no shadow, not the bed's.
