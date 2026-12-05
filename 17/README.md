# 17 / Kelp

2026-11-17

A clear soda cup with a lid and a striped straw, and a small sea in it: a sand bed, a mossy stone with a tuft of green hair algae on it, five tufts of bladderwrack that sway, two clumps of water-milfoil reaching for the surface, two fish playing hide and seek among them, a turban shell, a clam that peeks out and shuts when you come near, a third fish hiding under the sand, bubbles, caustics on the bottom. Kawaii on purpose.

```sh
pnpm -C 17 dev
```

## How it is drawn

WebGPU, one fullscreen raymarch (`src/scene.wgsl`), then bloom and a neutral tonemap (`src/post.wgsl`). No meshes. `src/lib.wgsl` is the handful of helpers both shaders share.

- **The cup** is one signed distance field: a tapered body and a lid with a rolled edge. Its wall has no thickness. Water fills it below `WY`, air above.
- **A ray through the cup** is bent at the wall where there is water behind it (not where there is air: that is the broken straw at the waterline), marched through the inside, mirrored under the water surface when it meets it too flat, and bent again on the way out. Up to five legs.
- **Inside**: the sand is a height field, the stone and the shell are blended ellipsoids and beads, a fish is a handful of ellipsoids in its own space. The straw leans five degrees: everything about it is worked out in its own upright space, a turn about the point where it goes through the lid.
- **The bladderwrack** (*Fucus vesiculosus*) is three flat fronds from one holdfast. A frond forks three times by folding space, with paired bladders along the rib and lobed tips. It is flat, so its outline, its thickness and its colour are drawn once at start into a 1024² atlas of four variants (`src/bake.wgsl`); in the march a frond is one texture read, pushed out of its plane by a bend the water works on.
- **The hair algae** on the stone (*Cladophora*, grönslick) is not a surface. Its threads are finer than a pixel, so it is a haze: a density and a colour at each point (noise drawn out along the flow, few threads at the edge, a thick dark heart), gathered in 24 jittered samples along each wet leg of the ray, inside a squeezed ball round the tuft.
- **The milfoil** (*Myriophyllum spicatum*, axslinga) is not marched either. Each stem is a card that turns to face the ray: where the ray passes the stem nearest, a whorl of feathered leaves is drawn as lines, as wide as a pixel at least. A whorl has two pairs of leaves at right angles, and each whorl is turned from the last, so as the camera goes round one pair shortens while the other opens.
- **The fish** are not animated in the shader. `src/fish.ts` moves them, a few numbers a frame: each steers toward a place it wants to be, round the straw and the stone and off the wall, points where it goes, curls into its turns and beats its tail as fast as it swims. A small game sets the places: they stroll among the plants, one hides between a bladderwrack and the wall while the other counts with its nose in the milfoil and then looks behind the wrong plants first; found, it bolts and they chase round the straw, and then it is the other's turn.
- **The water moves.** `src/water.ts` is a coarse grid of velocities over the inside of the cup, 12 × 14 × 12 cells, solved on the CPU the way Jos Stam's stable fluids are: the flow is carried along itself, then what would pile up is taken out. A stir becomes a swirl that turns for ten seconds or so. The wall is not cut out of the cells (a round wall in square cells is a staircase): each step the flow near it is just told it may not go outward. Half a millisecond a step.
- **The plants lean with the water.** Each has a spring, pulled by the flow read at three heights of it, and the shader bends the plant by that much, the top the most, the root not at all. The fish do not touch the plants: a fish drags the water round it along, and the plant feels the water.
- **A finger stirs.** A drag that starts on the water (its ray meets the water's cone between the sand and the surface) does not turn the cup: the water a little way in from the front of the glass is dragged where the finger goes, so a stroke across the front sets it turning, and a circle from above stirs it like a spoon. The fish are carried with the flow while they keep swimming where they meant to.
- **Blowing down the straw** (`src/straw.ts`, hold the straw where it stands out of the water). The air comes out where the leaning straw stands in the sand: a cascade of up to 160 bubbles, mostly small and a few big, each a point with a size, rising at its size's speed on its own wavering way, carried by the water. The air takes the water up with it, so the grid gets an upward push over the straw's foot and makes the rest itself: up in the column, out under the surface, down the wall, back in along the sand. A bubble sits at the surface a moment before it breaks, and where they break the surface gets rings and a chop, fading when they stop. The first bubbles give the fish a fright.
- **A bubble is not marched.** There are too many and nothing about them is solid. Each is looked at once along a wet leg of the ray, where the ray passes it nearest, in a space where the bubble is a unit ball: so it can be wider than tall, flatter underneath the bigger it is, rocking and breathing, for the price of a few multiplications. Big enough to see, it gets a dark skin, a bright crescent in its crown and a glint; smaller than that it is a white speck, never thinner than a pixel. Rays that pass the column by (a test in plan) do not ask at all.
- **The clam** (`src/clam.ts`) is two hollow scalloped domes on a hinge, a soft body and two eyes in the gap. Left alone it opens now and then: a peek, then wide, the eyes coming forward. A pointer within reach, held or not, and it is shut within a tenth of a second; so it is when the bubbles start. It stays shut a while, then peeks again. The pointer's ray is bent at the glass the way the shader bends it, so "near" is near where the clam is seen, not where it is.
- **The fish under the sand** (`src/sandfish.ts`) lies on its side against the base of the cup. Turn the cup far enough to look from underneath (from below the floor is not drawn) and it shows through the base: the sand there is sand in section, and the fish is painted into it as a slice through its own distance field. Touch the sand over it, from above or below, and it wriggles loose, comes up through the sand, takes one turn round the water and dives back in. The other two get a fright.
- **Sand in the water.** Where that fish goes through the bed it throws up a few clouds: points with a size that grow, slow down and sink back. In the shader a cloud is another haze on the wet legs, thick while small and gone by the time it is wide, broken into grains by a fine noise so it reads as sand and not as smoke.
- **Light**: one sun with soft shadows and occlusion from the same field, a tileable caustic (after Dave Hoskins) projected down the sun's direction with its red and blue a little apart. The water's own colour lies thick on the water and thin on the things in it, so they keep their colours.
- **The glass** mirrors tall light panels that turn with the camera, so it has its streaks from every side. The shadow on the floor is the colour of the water, but not right at the cup: light that lands there came in low, through the sand, so the sand's shadow is plain and the colour starts beyond it.

## The pixel look

The page opens in it: the scene is drawn half as wide and as high (`?px=3`, `4`: coarser) and the browser scales it up hard-edged. Nothing else: the same light, the same colours, on a quarter of the pixels, so it runs where the full frame does not. `?px=1` is the full frame, every pixel.

- **Thin things keep a pixel.** The milfoil's threads and stems fade out below a pixel's width in the soft frame; here they hold. The hair algae's samples are not staggered, so it has no grain.
- `&pal` cuts the colours down to 35 (`toPalette` in `src/post.wgsl`), every one flat. They are the scene's own: most came out of frames of it (ffmpeg's `palettegen` over crops of the inside of the cup, a little more saturated than they are), the rest are by hand for what is small but matters: the room's one pink, the straw's reds, the fish, the bladderwrack's ochre.
- `&pal=dither` nudges each pixel by an ordered dither before the choice, so a slope between two colours becomes a weave.

## Controls

- **Hold the straw**: blow down it. **Drag on the water**: stir it. **Drag anywhere else**: turn the cup, all the way round to underneath. **Wheel / pinch**: come closer.
- **Come near the clam** and it shuts. **Touch the sand** over the fish that hides in it (look from below to find it) and it comes out.
- `?still` no idle turn, `?yaw= &pitch= &dist= &t=` a fixed shot, `?px=1` the full frame instead of the pixel look (below; `&dpr=1` makes that one lighter), `?clean` no title.
- `?study` one plant alone on white (`&seed=` picks it), `?study=slick` the stone and its tuft, `?study=milfoil` a clump of milfoil, `?ty=` the height the camera looks at, `?fps` the frame rate in the corner, `?stir` a spoon goes round the cup for a few seconds at the start, `?blow` somebody blows down the straw (`?blow=on`: and never stops), `?clam=open` / `?clam=shut` holds the clam that way, `?poke` wakes the fish under the sand a second in (`?poke=3`: three seconds in).

## Learned

- A march that stops at "close enough for this distance" leaves the entry point outside the solid, and the step inside then exits at once: bands of bare backdrop across the water. The first hit has to be tight.
- Baking the frond into a texture did not make the frame faster. The cost was never the shape: it is the number of steps a ray takes past thin leaves, times the plants it has to ask at each one.
- Things finer than a pixel should not be marched or sampled at all. Sampling a thin sheet at random gave stipple; one look at the nearest point of a card that faces the ray gave clean lines for nothing.
- Behaviour does not belong in the shader. A fish that has to decide where to go next is twenty lines of state on the CPU and a vec4 on the GPU; the same thing as a function of time alone would have been a circle.
- A fluid does not need the GPU or a fine grid to be worth having. Each plant can only lean as a whole, so two thousand cells already say more than the plants can show.
- Cutting each channel down to a few steps is not a palette: it dotted the flat pink wall and turned the water green. A pixel look wants few colours that are the right ones, and the cheapest way to find them was to ask ffmpeg for the palette of a few screenshots, then add by hand the small things it averaged away.
- Sand met at the wall is sand in section: it wants the wall's normal and no shadow, not the bed's.
- Many small things that are not solid do not want a distance field. Sixteen bubbles in the march were dear and looked like beads; a hundred and sixty looked at once each along the ray cost a tenth of the frame and can be any shape a formula in the unit ball gives.
- A thing hidden inside a solid cannot be marched to, but it can be painted on the cut: the fish under the sand is a slice of its own field drawn where the ray meets the base.
