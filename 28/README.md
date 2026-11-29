# 28 / Hive

2026-11-28

A honeybee worker, modelled in code and posed with morph targets only: no skeleton in the file, the page mixes
47 targets (legs, wings, abdomen, head, antennae, mouth, a load of pollen).

```sh
pnpm -C 28 dev                                                             # http://localhost:5128, sliders in dev or with ?settings
/Applications/Blender.app/Contents/MacOS/Blender -b -P 28/model/bee.py     # rebuild public/bee.glb
... -- render                                                              # and process/bee-*.png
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
  abdomen, down it the six plates. The shell first (band, mottling, the lip at the rear), then some thirty
  thousand hairs, each a thin stroke lying backwards, the rearmost first so each row lies over the roots of the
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
  order, so drawing the first so many is a thinner coat: no second model, no step to see. All 82 000 triangles
  when a cm is 330 pixels, 13 000 (the body alone) under 22. `?far=` stands the camera so many cm away, `?lod=`
  says how many pixels a cm is whatever the camera says.
- The chitin is black and polished (clearcoat) and stays so under the fine hair. Only under plush is it matt, or
  a highlight shines up through the fur like a wet patch.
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
`mandibles_open`, `tongue_out`. Per vertex: `COLOR_0` (the shell, linear), `_FUR`, `_FURCOL`, `_COMB` and `_SOFT` (the hair), `TEXCOORD_0` (the wings' pictures).

`... -- ref` renders only the three views that match the reference photographs (`process/bee-*-ref*.png`).

In dev, images dropped in `process/ref/` (not in the repo, never in a build) get a `ref` button each on the bench:
the photograph in the left half of the window, the bee in the right. Named `1`, `2`, `3` they also pose the bee
and stand the camera where the photographer stood. The bench folds away to one button.
