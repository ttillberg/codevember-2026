# 28 / Hive

2026-11-28

A honeybee worker, modelled in code and posed with morph targets only: no skeleton in the file, the page mixes
47 targets (legs, wings, abdomen, head, antennae, mouth, a load of pollen).

```sh
pnpm -C 28 dev                                                             # http://localhost:5128, sliders in dev or with ?settings
/Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py     # rebuild public/bee.glb
... -- render                                                              # and process/bee-*.png
... -- low                                                                 # public/bee-low.glb, the sparse bee of ?hive
... -- tiny, ... -- speck                                                  # public/bee-tiny.glb, bee-speck.glb: sparser still
```

## How

- `model/bee.py` builds the bee from overlapping closed shells (lofts), each rigid on one bone of a rig that only
  exists in the script. A target is that rig posed, and the difference written down per vertex.
- A target is linear and a rotation is not: halfway to a 60 degree target a limb is 13 % short. So what swings both
  ways has a target each way (`fwd` / `back`, `up` / `down`), and wing twist is a shear so it can go negative.
- The fur is three layers, coarse to fine, all made on the page when it opens. The file only says where: `_FUR`
  how long, `_FURCOL` what colour, `_COMB` which way it lies (back and down on the body, along a leg towards the
  foot), `_SOFT` what kind: plush that hides the shell (the flanks, rear and underside of the thorax, the first
  plate of the abdomen, the head) or a thin stand of fine hair the polished shell shows through (the back of the
  thorax, the rest of the abdomen, the legs). `?nofur` leaves only the first layer.
- First the ground, painted: where the camera looks straight at a surface, hair standing on end reads as nothing,
  so there it is drawn. The abdomen wears a picture of its coat (`abdomenCoat`): across it is once round the
  abdomen, down it the six plates. A plate is mostly dark and polished, with a narrow stripe of amber hair across
  its front, a quarter of it (the first plate is all hair, under the plush). The shell first (band, mottling, the
  lip at the rear), then some twenty thousand hairs, each a thin stroke lying backwards, the rearmost first so each row lies over the roots of the
  one behind, hanging over the band's edge as a fringe. The same strokes in white are the relief, and where the
  shell is not polished. The thorax and the head wear the plush's ground the same way (`plushGround`): locks of
  a dozen hairs with their tips drawn together and the dark between them. Both are laid on by where a point is
  (which part and which plate the file says, in the texture coordinate; the angle round is worked out), so the
  mesh needs no seam. The back of the thorax gets a dusting of gold and green glints.
- Then quads, close to the body, where most of the coat is: a few thousand, each wearing one of four painted
  tufts (`tuftSheet`), a lock from a broad root to a drawn-out tip.
- Then real hairs, for the detail and the outline: ribbons of three bits, twisted so none is edge on all the way
  up, in tufts that draw together at their tips.
- The layers must be one colour or they show. So each is a hair's own tone times the same scale from root to
  tip, dark and red at the root, the tone itself from halfway: the two pictures hold only that scale, and the
  hairs carry it in their vertex colours. Dark towards the body: it is the dark between the locks that makes
  them locks.
- Quads and hairs must follow the targets, and a target only knows the skin's vertices: so for the triangle one
  stands on, each target is read as the turn and move it gives that triangle, and it gets the same. They are
  grouped by which targets move their ground, a mesh a group, so the thorax's (most of them) carry none at all.
- It began as shell fur (the body drawn 48 times, each a little further out) and then as 29 000 hairs. Both were
  too much for what they showed: a painted ground, 2 500 quads and 9 000 hairs do more.
- The bee is seldom seen as large as the bench shows it, so the coat has a level of detail, by how many pixels a cm
  of bee is. A hair is never drawn thinner than a pixel and a half, a tuft never narrower than seven: where they
  would be, there are fewer, each as much wider, so the coat covers what it did. Smaller still and they go, first
  the hairs, then the tufts, and the painted ground takes the pale of their tips. Each mesh's strands are in no
  order, so drawing the first so many is a thinner coat: no second model, no step to see.
- Between the strands and the bare ground the coat is shells (`shellsOn`): from 320 pixels to a cm down to 240
  the hairs go and shells come, the plush parts of the body drawn again a few times, each a little further out
  and bent the way the hair lies, each showing only where a hair would be cut at that height (space is cut in
  cells by where the skin was at rest, a hair a cell, thick at the root, thin at the tip, the strands' colours).
  One instanced draw, a shell every five pixels of hair, ten at most, three at least, and under 38 pixels none.
  A few thousand hairs a pixel wide read as bristle and noise; shells read as plush. A third of the tufts stay
  as the fringe at the outline.
- The bench's readout says what is drawn: pixels to a cm, hairs, tufts, shells, and the triangles of the frame
  (a thing drawn twice counts twice, as everything is while the wings let light through). The `scale` slider
  stands the camera in steps (x1 to x0.05), `?scale=0.25` opens at one; `?far=` is so many cm away, `?lod=` says
  how many pixels a cm is whatever the camera says.
- The wings let light through (transmission), and for that the renderer draws everything behind them a second
  time, every frame. Under 240 pixels to a cm they are plain see-through film, and that drawing is not done.
- The body has levels too, the same bee built four times by `model/bee.py` with the same 47 targets, and the
  geometry is swapped under the same meshes: whole (13 000 triangles) while it has hairs, `-- low` (4 000) from
  240 pixels to a cm, `-- tiny` (720) from 90, `-- speck` (304) from 28. The painted coats lie on all of them:
  they are laid on by where a point is, not by the mesh. Tufts only on the whole one. `?level=2` holds one level.
- What must not change from one level to the next is the outline of abdomen, thorax and head, from above and from
  the side: a change of level is seen there or nowhere, and the rest (legs, antennae, eyes) is the least that
  will do. So a sparse body shell has a count of sides with a vertex at each side and at top and bottom (twelve,
  eight, or six made as much taller: five gave a bee wider on one side than the other); its rings are put where
  its shape turns, with one on the widest (a ball's rings are odd in number); and the abdomen of the two sparsest
  is one smooth shell, not six plates with a saw's edge, each ring on its own plate's bone, so it bends as the
  plates do. The sparsest keeps the rear of the thorax, or a gap opens at the waist.
- Quality, `1x`, `2x`, `4x` on the bench or `?q=`: everything above is decided as if the bee were quality/4 as
  large as it is. At 4 a bee has its hairs from 320 pixels to a cm; at 1 it never has them on a screen. The crowd
  wears one level of body, by the bee in the middle of it: two hundred bees, each with its three shells of coat, are
  1.32 million triangles at 4 (low), 0.32 million at 2 (tiny), 0.16 million at 1 (speck).
- `?hive` (or `?hive=500`) is not the one bee but two hundred on a floor (`src/hive.ts`). All of them are three
  draws, body, wings and eyes, instanced: a bee is a row in two tables, where it stands and how much of each
  target it wears, so each has its own pose. It walks, wandering, round the others and out of a crowd; stops and
  looks about, or cleans its face; puts its head down as into a cell; now and then fans. Its legs turn by the
  ground it has covered, not by the clock. They are on white, with no floor to see and no shadows, as a
  photograph on a light table, and seen from straight above as the page opens. The bench has the same scale slider
  as the one bee's, and says how many pixels a cm of the bee in the middle is.
- A bee in a crowd is a hundred pixels long, and is the sparse bee: `model/bee.py -- low` builds the same shells
  with half the rings and half the sides, the same 47 targets, into `bee-low.glb` (3 950 triangles for 13 000).
  Two hundred of them are 0.84 million triangles and 7.5 ms a frame where the whole bee was 3 million and 18.
  What the bees do costs nothing (0.6 ms): `pause`, the space bar or `?pause` holds them still to see. `?hive&full`
  is the crowd of whole bees.
- The crowd's coat is three shells a bee over the painted ground, the same shells as the one bee's. To the
  renderer a shell is one more bee, with its bee's row in both tables, and it knows which shell it is from its
  number: so the whole crowd's coat is one more draw. Half as many triangles again (1.25 million for two hundred),
  and about a quarter more time. `?hive&nofur` is the crowd without.
- The hair as modelled is a clean yellow gold, and a bee's is deeper, amber and honey, and dark at the root. So
  one grade goes over everything that is hair (painted coats, shells, tufts, hairs): how much of its colour it
  keeps, how bright, how far towards amber (`?grade=0.85,0.62,0.2`). Grey it and it is dull: what makes a bee
  golden is light through the hair at the edge of the coat, so the hair glows where it is seen edge on, a rim of
  gold (`?glow=0.8`). The abdomen's bands are the most amber. And the file carries a baked shade, `_AO`: `occlusion()` in `model/bee.py` sends 32 rays
  from every vertex against the bee itself, a hit counting less the further off, and darkens a little downwards.
  Dark where shell meets shell (neck, waist, the roots of the legs, between the plates) and underneath. The page
  multiplies the shell, the coats and the hair that grows there by it; a hair's tip sees more light than its root.
- Fur is soft at its edge, and neither shells nor strands are. So the picture is drawn into a buffer, and one
  pass over all of it, however many bees, lets fur spread onto what is beside it and nothing else spread: freely
  onto the paper, by half within the coat, hardly onto an eye or a leg. The buffer's fourth number says what a
  pixel is (0 paper, 1 something, 2 fur) and, being multisampled, how much of it is covered, so the paper is left
  out of the tone mapping and stays exactly its white. `?fluff=0` draws straight to the window, `?fluff=2`
  spreads twice as far. Three ms a frame on the crowd.
- Seen large (scale 0.75 or more) the one bee names its parts: the pointer over one, or a finger on it, and a card
  says what it is and what it is for. The file says which part each vertex is of (`_PART`, by the bone it is on).
- The chitin is black and shines, but it is not glass: it is finely pitted, and that breaks the shine into a
  rough glitter. So a soft clearcoat, a grain in the relief and in the roughness wherever hair does not cover it
  (gone where a pit would be smaller than a pixel), and here and there a pit that catches the light, green or
  gold. Under plush it is matt, or a highlight shines up through the fur like a wet patch.
- Held against a photograph from above: the thorax is a dark dome down nearly to the wings, and wears a short
  dusky pile all of a length, like velvet, with the long plush round it; the head is dark, its hair short and
  dusky, with a fringe of yellow fluff round the back of it and paler low on the face; the abdomen is a long oval
  with a blunt end, not a leaf with a point. Short hair is a pile, even and tidy (strands and shells both); only
  the long plush is ragged.
- The wings are painted, not modelled: `wing_maps()` in `model/bee.py` draws three pictures of both blades laid
  flat. The veins are a honeybee's net of named points (costa and radius into the stigma, the marginal cell, three
  submarginal cells, the discoidal cells, no veins in the outer fifth), each point nudged by `SEED`, so another
  seed is another bee's wings. `bee-wing.png` is the colour, `bee-wing-n.png` the relief as a normal map (veins
  stand up, the film climbs to them, wrinkles along the span), `bee-wing-m.png` how clear, how rough, and how
  thick the film is where it shimmers. The page wears them as a film that lets light through (transmission).
- The shell is dark nearly everywhere. The gold of a bee is its hair.
- Blender 5.2 adds a shape key at value 1, not 0: forty-seven of them at once is a very small bee.
- The exporter writes target positions sparse but target normals in full (most of 5.1 MB). `slim()` rewrites the
  normals sparse: 1.4 MB.
- `pollen` is a ball that is not there at rest: every vertex of it sits at its middle, and the target opens it.
  A target only moves, it does not turn, so the ball is laid along the shin as it hangs in flight.

## Targets

`leg_{f,m,h}{l,r}_{fwd,back,lift}`, `legs_tuck`, `pollen`, `wing_{l,r}_{up,down,twist,fold}`,
`abdomen_{down,up,left,right,stretch}`, `head_{left,right,up,down,tilt_l,tilt_r}`, `antenna_{l,r}_{up,down,out}`,
`mandibles_open`, `tongue_out`. Per vertex: `COLOR_0` (the shell, linear), `_FUR`, `_FURCOL`, `_COMB` and `_SOFT` (the hair), `_AO` (baked shade), `_PART` (which part of a bee), `TEXCOORD_0` (the wings' pictures).

`... -- ref` renders only the three views that match the reference photographs (`process/bee-*-ref*.png`).

In dev, images dropped in `process/ref/` (not in the repo, never in a build) get a `ref` button each on the bench:
the photograph in the left half of the window, the bee in the right. Named `1`, `2`, `3` they also pose the bee
and stand the camera where the photographer stood, and so does `top` (from above, wings out). The photograph shrinks and grows with the bee as the camera
moves off or in (the scale slider, or the wheel), so the two are the same size at every level of detail. The bench folds away to one button.
