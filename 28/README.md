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
  large as it is. At 4 a bee has its hairs from 320 pixels to a cm; at 1 it never has them on a screen. In the
  crowd each bee wears the body its own distance asks for (below), so how many triangles it is depends on where
  the camera stands: two hundred bees, seen at 204 pixels to a cm, 2.7 million at 4, 0.86 at 2, 0.37 at 1.
- The page opens on the hive: 2000 bees (`?hive=500` for another number; `?detail` is the one bee on its bench, `hive →` and `← one bee` go between). All of them are three
  draws, body, wings and eyes, instanced: a bee is a row in two tables, where it stands and how much of each
  target it wears, so each has its own pose. It walks, wandering, round the others and out of a crowd; stops and
  looks about, or cleans its face; puts its head down as into a cell (its wings stay folded: only the demo's bar of open wings fans them). Its legs turn by the
  ground it has covered, not by the clock. They are on white, with no floor to see and no shadows, as a
  photograph on a light table, and seen from straight above as the page opens. The bench has the same scale slider
  as the one bee's, and says how many pixels a cm of the bee in the middle is. On the hive it goes in no further
  than four times (nearer, a few bees fill the picture and it is no longer a hive).
- A second ball inside the first (`?balls=1` for one): half its radius, its own bees (dealt out by how much surface
  each ball has, 160 and 40 of two hundred), neighbours found on the same ball only, its own cells. The outer ball's
  cells are tubes with no floor (a state of their own: the floor is discarded), so the inner shows through them.
- The lens: a slider of the field of view in degrees with the focal length it would be on a 35 mm camera, 8 to 90
  (`?fov=`). It moves the camera as it changes (a dolly zoom, so that the subject stays as large and only the
  perspective changes; `?nodolly` leaves the camera where it is and zooms), and the scale, the distances and the
  levels of detail follow. A crowd (the hive) opens at 30, 45 mm, the ball put at a distance that fills the
  viewport, not dollied, which would put the camera a centimetre from the comb (the flower lab looks through the
  same lens). The depth of field follows the lens too: the blur on the sensor is as the focal
  length, so a wide lens at a subject the same size is in focus much deeper (at 90, 0.27 times the blur of 30).
- The hive is bees climbing all over a ball of comb: a flat floor has little depth to it, and a ball has curved edges,
  every direction up, and a front and a back. A bee has a place on the ball (a point at radius R) and a way it faces along it (a vector in the tangent
  plane); a turn is that vector about the ball's way out, a step is along it and back onto the ball, neighbours are
  found in a 3D grid and measured along the ground, not through the ball. Its matrix is its left (up cross forward),
  its up (out of the ball) and forward, so it stands on the surface at any angle; the rest (wandering, giving way,
  leaning out of a crowd, the pose) is the plane's. The radius is that of a ball with 1.6 cm2 a bee on it (5 cm for two
  hundred; `?radius=` in cm). The cells are on an icosphere: a hollow hexagon at every vertex, turned so that a flat faces its first
  neighbour, so all but twelve sit true to the others. A cell is a hollow hexagon tube (`cellGeometry`), 1.1 cm deep, a bee
  about 2.75 cells long (`CELLS_PER_BEE`), walls 0.9 mm thick; all of them are one instanced mesh. What fills a tube is
  its floor, moved up it: empty, honey to some height, or wax at the mouth. A rough wax grain, orange at the mouth of a
  wall and dark down in it. The camera is outside the ball, and its lamp is in the middle.
- The room is dark and brown, with a warm lamp under the bees and the cells themselves glowing.
  The lamp, the sun and the fill go round with the camera (`aimLights`): they stand where they stood for a camera
  in front of the ball (the lamp a little under the camera's way, the sun up to the right, the fill low left), turned
  to wherever the camera is about the ball: its way out from the ball's middle (from the flowers' sphere, not a
  lamp on the camera), the picture's up and right about that, eased (`LIGHT_FOLLOW`) so a camera close in turning
  fast does not swing them. The ball is lit the same from any side.
  Light off (the bench's button, `?light=0`) it eases to dim and cold: blue grey cells, a cold sun, the fur's own
  glow gone to a third and its colour to grey and dark, as in the third reference. The fur's rim glow, its self
  glow and its grade all follow one number (`lightOn`).
- The reference photographs for the hive are named `hive-1`, `hive-2`, ... in `process/ref` (not in the repo, never
  in a build) and show as buttons in the hive's bench.
- After the scene, one chain of passes (`src/post.ts`): the scene is drawn into a multisampled buffer with colour,
  an alpha that says what a pixel is (0 nothing, 1 something, 2 fur) and depth; then
  - the occlusion (SSAO): sixteen points in a hemisphere over each pixel, with the pixel's normal from its
    neighbours' depths and a turn different in each 4 by 4 block, which a second pass then averages away with four
    taps between the pixels, and how many of the points lie behind what is seen is how dark the pixel is
    (a radius of 0.4 cm: the creases between cells, between bees, under a bee's feet);
  - the fluff: fur let to spread at its edge, the page's tone mapping done by hand (three would leave it out in
    a target), the occlusion laid on, and how far away each pixel is put in the alpha, as the nearest of it and its
    four neighbours: the multisampling gives a pixel on the edge of a bee the background's depth, and it would
    be a far, much blurred, bee, in a fringe of its own colour round the whole crowd;
  - the lens: depth of field, the thin lens's blur of a pixel by how far it is from the focus, a sample counting
    only if its own blur reaches the pixel so that a sharp bee in front does not bleed into a blurred one behind;
    a little bloom; a colour grade in display space (an S curve, shadows to blue or, with the light on, to brown,
    highlights to amber, saturation, a vignette, grain), which follows the room's light.
  In a crowd all of it, `?dof=`, `?ssao=` and `?look=` are how much (0 off, 1 as it is; the hive starts at dof 1,
  ssao 1.8, grade 0.2: a little blur, a lighter grade); on the one bee, on its paper (which may not be graded), only
  the fluff unless asked. The focus is the target, and on a ball the near side of it: the hive's ball and the bees on it always sharp. `?debug=1` shows each pixel's blur, `?debug=2` its distance.
- Each bee in the crowd wears the body its own distance from the camera asks for: low, tiny or speck, by how many
  pixels to a cm it is, times the quality over four, against the same 90 and 28 as the one bee, with eight per cent
  of give each way so a bee at a boundary does not flicker. So the crowd is drawn in buckets: for each layer and each
  level its own instances (the bodies, wings and eyes, and the coat of shells), filled afresh each frame with the
  bees at that level and a count to say how many, a bee being copied (its pose row, its matrix and its shells') to
  the bucket of its level. A level whose geometry has not come yet is the nearest that has. The bench says how
  many bees wear each. `?level=N` holds one level for all.
- Only the low bees wear the coat of shells; the tiny and the speck have none (a hair there is under a pixel, and shells
  seen from the side were a field of dots), the painted ground is their coat. The crowd's coat is shells, and close up that is dots. So the nearest
  bees are heroes: taken out of the crowd (a hero is in no bucket) and drawn as the one bee is, the
  whole body with its strands and tufts (`buildHeroes`, `placeHeroes`): a group of the whole bee's meshes and hairs
  put where the bee is and given its pose each frame. A bee is a hero when it is at least 600 / quality pixels to a
  cm, as many of the nearest as 3, 10 or 20 (quality 1, 2, 4) allow, so about 80 000 triangles each. The whole bee
  is loaded for them (`bee.glb`) beside the low one the crowd is made of. On the abdomen a hero's strands are only
  the outline: the coat there is its picture (`abdomenCoat`, an impostor the chitin wears, a hero and the crowd
  alike), and a strand goes, drawn no wider than nothing, as the skin it grows from turns to face the camera
  (`PIC_FACE`). From above a bee becoming a hero, or going back, does not change there. The one bee on its bench
  keeps them all. On the thorax that does not do: its plush is seen at a slant all round the bare back. There the crowd
  is given what a hero has instead, a halo (`haloPicture`, `HALO`): a card a low bee, square on to the camera at the
  thorax and brought a little towards it, a painted ring of hair tufts with nothing in the middle, so the bare back
  shows through and the fringe stands out past the outline. Turned the way the bee faces, lit as its back is, only on
  bees nearly as large as a hero (190 to 280 pixels to a cm) and only looked down on (seen at a slant its hairs get
  shorter from the tip, to none). A hero's hairs come as its halo goes, grain by grain. `?nohalo` for none,
  `?hide=halo` to see what it costs. The faces sit 2.2 cm apart now and the
  combs 2.3 cm thick (two cells' depth and a hair).
- Shells further apart than a few pixels are not fur but balloons round the body (a head with a sphere of dots
  round it). So in a crowd the coat is as long as its shells can cover at the spacing the one bee uses (5 pixels a
  shell), for the bees near the camera: 3 shells at 437 pixels to a cm are 0.04 cm long, and far off up to the
  full 0.2 (`shellU.uLong`, set each frame).
- A shell shows only the cross-section of each hair, so edge on it is dots, and the shells are further apart than
  a hair is wide: dots in rows (and, at an edge, a string of pearls). So the hair is made thicker as the surface is
  turned from us (up to 2.6 times), and its pale tips and pale hairs fainter, and the dots run into strands. A
  crowd's bees have three shells whatever the quality (the quality picks their body): `?shells=6` for more, and a
  cost of that many body draws of every bee.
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

## The ball's comb, and the air

- Each ball cell is as wide as the distance to its neighbours on the icosphere (they are not all one) and turned to the
  mean of where they lie, a little over, so that the rims meet and no crack is left. The mouth is a rounded hexagon
  (0.8) inside a sharp one outside: round holes, thick at the corners, as in the photographs.
- The light is in the middle (`inside`): the comb is lit from behind, all round, and the wax glows where it goes
  through it (subsurface scattering by hand: more the more the eye looks along the light, thin wax and the walls
  nearer the lamp more). On the outer ball three in ten cells are filled, honey mostly, a few capped; the rest are tubes.
- Half of the bees is always in the air (`?away=0.5`, 0 for none; the readout says how many), the rest on the one ball (`?balls=2` for a second inside it):
  one lands as another leaves. Out, a bee chases a point that goes round the ball on a great circle of its own, for
  7 to 15 s; it then picks a place on the ball, goes to just above it and comes down. Wings open and beating, legs
  trailing, nose up. A flying bee has the heading a walking one has (along the ground, a vector in the tangent plane,
  eased toward where it goes and kept when it goes straight down or up) and is then pitched by how it climbs or sinks,
  levelling out as it gets down: so one that comes straight down lands without a spin, as one that comes across.
  On its round it chases a point a little ahead of itself and goes as fast as the point does once near it. No two
  take the same turn: a round is no circle (it breathes in and out and leans, each bee at its own rates), each bee
  wanders about the point it chases (sums of sines at its own rates, less as it nears its place or flower), turns
  quicker or slower than the next, and comes home down a glide of its own. The inner ball's bees stay.
- The opening: the page opens close over the backs a little short of the hole at the top of the ball (the one that
  stays put as the ball turns), looking straight down, and scans slowly over it: the hole comes up the picture and
  passes under the camera 4 s in (`OPEN.before`, `OPEN.crawl`, half a cm a second), a dozen bees put down it coming up
  one by one, each off the mouth before the next. Past it the scan quickens over 4 s, along over the backs from
  straight above, its way wandering left and right and its height breathing (`OPEN.turn`,
  `OPEN.breathe`), 14 s in all (`OPEN.scan`). Then it pulls straight out to the drift over 9 s (`OPEN.out`), quick at
  first and slowing to a stop (a quartic ease out: 15 cm the first second, the whole ball by the fifth), so the bees
  close under it go from whole to their lower levels while it rushes past them, not under a slow look; from where it
  was looking, the picture's up as the scan had it (no roll on the way) and the focus as the last frame had them
  (`catchCamera`), so there is no cut; the tap's scan eases in from them too.
  (It used to dip low over the backs and ride a bee taking off.)
  A hand on it, or `f`, ends it; `?far` (or `?out=`, `?scale=`) opens out there instead.
- Left alone, the camera drifts: it looks at the ball's middle, turning slowly about its own axis, gliding over the
  ball from one place to another, as far out as scale 0.72 (the ball, the bees in the air and the meadow round them in
  the picture). `?out=N`: it opens instead a bee's length over their backs and rises out there in N s. A hand on it
  takes over; let go, it eases back into the drift from where it was left.
- `f` (or `?ride&far`, `?ride=N` for N cm off): ride a bee. The camera goes some six centimetres off the bee in the
  air nearest it, and always over it (over as the ball has it: out from the ball), out to a flower, back to the comb
  and round again; as it lands its back is what is seen. Every 3.5 to 7.5 s it takes a new place about it at random
  (straight behind, off to a side, higher, lower, nearer, further, but over it) and eases into it over a few seconds.
  Its way (where it moved, or its heading when it hovers or walks) is eased; the camera follows on a stiff spring
  (it lags a touch when the bee speeds off and swings past a little when it stops; never faster than 12 cm a second,
  `RIDE.fastest`, so it falls behind a bee in full flight and catches it up as it slows), the look a touch behind that,
  banks a little into a turn and sways a touch; its up is the way out of the ball, so it is never upside down. A bee
  that goes into a hole is left for another. `f` again lets go to the drift.
- A tap (a press that does not drag, `TAP` and `tap` in `main.ts`): on a bee, the camera rides it as `f` does, for
  20 s, then the drift; on the ball, it goes in close where it was tapped, 4.5 cm over the backs, and scans on over
  them as the opening does (from straight above, the way it goes up the picture, wandering, its height breathing),
  eased into over 3 s, till the ball is tapped again: then the drift eases out from there (6 s). A bee counts within
  16 css px of where it is drawn, or as large as it is drawn close up, the nearest, never one behind the ball or in
  it; from out there only one in the air (the ones on the ball are the ball), close in any.
- `g` (or `?field`): the field, the meadow unwrapped (`src/field.ts`). The same species in the same patches, as thick,
  laid flat on the ground, and grass between them all over (16000 tufts of a dozen blades a hand tall, scattered, in
  no patches: `GRASS`, the `grass` form no species of the meadow has; deep green, each tuft a green of its own, olive,
  blue-green, a little dry, in shade: `GRASS_TINTS`). Out in the sun the plants glow less from inside than round the
  hive, and stand in a lawn instead of fading into the paper at their root (`FIELD_GLOW`; the lawn a square as wide
  as the tile under the camera, deep green, mottled by where in the field, fading into the paper far off as the
  plants do: `FIELD_LAWN`), so the greens are deep,
  not pale: a tile of it 6 m square, drawn again and again round the camera (the vertex shader moves
  each plant into the copy of the tile nearest the camera, the `FIELD` define in `flowers.ts`; the CPU's sort does the same sum
  for its culling), so it never ends; from a fifth of the tile away it fades into the paper, here a pale blue sky
  (`FIELD.sky`, `?sky=` another hex), so far off is a haze. It is not as even as the meadow: it lies in 14 drifts to
  the tile, a couple of metres across (a second or two of the flight), each its own, mostly grass, thin, as thick as
  the meadow or thick, two thirds of its patches led by one species and fewer strays in a patch; the grass thicker where
  the flowers are thin; a place is shaken 70 cm before its drift is found, so the edges are ragged, not a map of cells
  (`FIELD_DRIFTS`). The ground rolls: five waves cross it, 2.5 to 16 cm high, 1.1 to 5.6 m long (`GROUND`,
  `fieldGround` in `flowers.ts`, the same sum in JS and GLSL: the plants' roots, the lawn, which is a 160 by 160 grid
  for it, and the camera all ride them). A scene of its own, under
  a daylight sun; the hive holds still meanwhile, and `g` again goes back to where it was left. The camera flies on by
  itself, fast and low: 110 cm/s, 22 cm off the ground, at the flowers' heads (the tallest are some 40), weaving left and
  right, banking into its turns, looking ahead through a wide lens (62 degrees), shaking a touch. It moves up and down
  three ways: it nods with the ground's waves ahead (a bee's nod, under half of them: `nod`), hops now and then, the
  whole body up a few cm over a flower and down, still looking ahead (`hop`), and swoops, long and slow, 11 cm up and
  down as a ride's curves, looking into them (it looks where it will be by the time it gets there: `swoop`). Only a
  stem in its way parts for it, and late: from 24 cm ahead, those within 5 cm of its line curve off to their side, out
  to 7 cm, bending only above four tenths of the camera's height (`PART`, in the vertex shader alone), straight again
  once it is by; those right at it sink into their roots. A drag or the arrows turn it and take it
  up or down (the wheel too: up to 1.2 m, over the field), and it weaves on from there. The field has no ambient occlusion (with the lawn every pixel is
  something: it cost 9 ms) and a motion blur (`?blur=`, s the shutter is open, 0.05: a smear three frames long at 60 a
  second, as long at any frame rate; in the lens pass, each pixel taken back through the camera of a frame ago, from
  its depth, and smeared along that way times the shutter over the frame, at most 8% of the picture). And specks rush by, for the speed (`SPECKS`),
  as racing games do their speed lines: 170 bits of pollen and seed fluff, made in a tube 10 to 55 cm round the
  camera's way ahead (none in the middle of the picture, where the eye is), coming at it 180 to 380 cm/s faster than it
  goes, each a soft streak (bright at the head, fading down its tail and across) as long as its way past the camera
  over 12 ms and no longer than 12 cm, fading in out of the distance and out before the lens, made again ahead once by.
  About 6.7 ms a frame, 1.5M triangles.
- Now and then (every 25 to 70 s; `?lens` every few, `?nolens` or `?clean` never, `bee.lens()` one now) a bee walks
  across the camera, as on its glass: seen from under, its feet to us, a third of the picture long. It comes in at an
  edge, wanders over (some stop once to wipe their face) and goes out at another. The focus stays on the hive, so
  the bee, a few centimetres from the lens, is a blur going over the picture, as one on a real lens is (`lens`,
  `LENS`). A hero bee of its own. In the field notes it is a lens louse, wide red brackets round it and a card of its
  own on top of the rest (LENS LOUSE, PEDICULUS OBJECTIVI · ON GLASS, how far off the front element, its grip and the
  smudge it leaves, growing), the bees' cards kept out of its way.
- Field notes (`src/labels.ts`, a 2d canvas over the picture, as day 16's): tons of little labels on the bees. Each
  bee has a number above 20000 (WORKER 29.833) and data of its own, made up and steady, hashed from its index: a role
  (the queen, drones, foragers out in the air, nurses at a cell, guards, workers), its generation, its age in days of
  a life, where it is on the ball (x y z, cm), the pollen it carries (mg, the Latin of a meadow flower) or, a drone,
  its wing beat and heat. Every 0.35 s up to 9 cards and 48 small squares are picked, the near and those in the air
  first, kept apart, out of the title and the buttons, a card up to the right of its bee or, no room there, the left;
  corner brackets round it, a red cross, a line out to the card, its numbers ticking 8 times a second. The small
  squares carry the number alone; thin lines join near ones with the distance on some. The bee under the pointer
  (sticky, found again only when the pointer moves) or the one ridden gets the card in red with more lines (speed,
  its cell, trips). The button by the sound's, or `i`, switches them; `?notes=0` starts them off; none in the dance,
  the field or with `?clean`. Drawn to a cached bitmap a card, about nothing a frame.
- The hive has no panel unless `?debug` is in the URL; with it the bench has a folded `post` section: live sliders for dof, ssao, grade, focus (cm from the bees' backs) and how dark
  the far gets, and the debug views (picture, blur: how much each pixel blurs, depth). `?dof=`, `?ssao=`, `?look=`, `?debug=` set where they start.
  And a folded `meadow` section: its radius (in radii of the ball; the meadow made again once the slider rests, the same
  plants, so a bee flying to one still finds it) and the hiding of the flowers behind the camera, on or off. `?meadow=`
  and `?cull=0` set where they start.
  And a folded `species` section, a line a species: solo (only the soloed ones shown, any number of them) and mute,
  shown at once; its stem's length, its flowers' size (`size`, the head scaled where it sits, the stem as it is) and
  how many of it (`common`), each times as it is set, the meadow made again once a slider rests (a bee on its way
  to a flower goes on to the nearest in the new meadow to where its was); its json, as tuned
  (to paste into the known ones). `copy all json` copies the seed, every species as tuned and the layout, as the lab
  does; `reset all` puts every one back.
- The hive starts at quality 2 (ten heroes; the crowd's levels are by size alone, whatever it is) and draws at 1 pixel to a pixel unless picked otherwise: at 4 and
  2x it was 25 fps on an M2. `?q=1|2|4` and `?dpr=1` (up to 2) set them; the one bee keeps what it had.
  The settings wheel top right (left of the notes' button) opens a small panel, RESOLUTION 1x 1.5x 2x, the one in use
  filled; `=` goes round the three. The pick is kept for the next visit (`?dpr=` wins over it); never more than 2,
  nor more than the screen has.
- Lite, on a phone or a tablet (a finger for a pointer; `?lite` to see it on a computer, `?lite=0` for the full one on
  a phone): the flowers whole only right up close (`FLOWER_LOD.px` 2000, about half the triangles: 0.7M a frame where
  the full one draws 1.8M), no occlusion, the post chain's blurs with about half the taps (fluff 6, depth of field
  12, smear 8, bloom 5: `TAPS` in `post.ts`), 2x msaa, quality 1 (3 heroes). The bees'
  levels by the pixels drawn, not as if at 2x (a 3x phone drawn at 1x gave 650 bees the finer body, not 106). And the
  script, which is what is slow on a phone: an iPhone 16 Pro stepped 1000 bees in 45 ms (the M2, in WebKit, in 4), its
  drawing 21. So lite has 600 bees, on a smaller ball (10 cm times the root of the share: 7.7, as close together as
  the full one's 1000; everything round it goes by the ball's radius), moves them thirty times a second (`liteDt`), and sets the legs of the small ones
  less often (`view.thin`: every 4th step, a speck's every 8th, each on its own). At the cpu slowed 4x the script of a
  frame went from 17 ms to 8.
- `?perf` (dev only, `src/perf.ts`): on the device itself, what each part costs, in a table: the bees' step and its
  parts (`hive.profile`: launch, grid, bees and their pose, parting, dispatch, with the pose and without), then the
  picture drawn and waited for at one view, whole and with each part left out in turn, the blurs off, fewer pixels.
  `?fps` says under its count what a frame's script took, the buffer, its pixel ratio, lite or full and the chip;
  under that what has the camera (opening, ride, scan, drift), how far out it is, and `GL LOST` if the browser took
  the context away (the canvas would be blank, the white page behind it).
- The start, at a phone's pace (the cpu slowed 4x): 9.5 s to the first frames, now 5. The bees find room in 120 steps
  before anyone looks, not 400 (by 60 none is in another on the ground; `?warm=N`). The abdomen's coat and the plush's
  ground are drawn on the chip and handed to it as they are, the paint and the hair as two textures: read back into
  one they were drawn on the cpu, two 2048 by 1024 sheets of some 55000 strokes, 2.3 s of it.
- `?fps` puts a small meter top left (any view, also with `?clean`): frames a second, and the slowest frame of the last half
  second in ms, so a hitch shows even when the average is fine.
- The comb is left out for now (`?cells` brings it back). The inner ball is close under the outer (0.9 of its radius), with two in ten of the bees. They are seen through the
  tubes, in the dark, and are never a hero; their body is by size like the others', so one the camera comes near has its coat.
- The ball turns slowly, a turntable: the camera goes round it, a turn in two minutes (`?turn=1` twice as fast, `?turn=0`
  none; it stops when paused, and the hand can still take over).
- The hive hums (`src/buzz.ts`, made with Web Audio, no sample): eight sawtooth voices around 230 Hz, the wing beat, each
  swelling at its own rate, through a low pass, a bass note under them (G at 98 and 49 Hz, so the buzz has a ground),
  and a rustle of noise. Louder and brighter the nearer the
  camera, dull and low with the light off, quiet when paused. A browser lets a page make sound only after a touch, so
  the page opens on a frosted card in the middle, a speaker and HUMMING SOUND? (day 25's, in the ink on a light
  frost in the white room) with Play and a grey Mute under it: Play (or any key, or a tap on the card) starts it, Mute (or
  Escape) leaves it off; any other first touch on the scene starts it too.
  The round button top right (a speaker, struck through when off) and the m key switch it. `?mute` starts it off
  with no card; `?clean`, `?nocard` and a script driving the page get none. Not
  heard by the one who wrote it: the levels are a guess to be set by ear.
- The demo, a three-minute dance of camera and swarm to the song (`about/script.md`, `public/hive-music.mp3`), is
  hidden: ↑ ↑ ↓ ↓ ← → ← → B A starts it from the top with its song, and the hum gives way. Without it the page is
  the hive alone, the camera in the hand. `?demo` starts it at once; `?at=N` (with `?mute`, on the page's clock) at
  beat N, to look at a part.
- The ball's skin is seamed in a fine net of hexagons, as a ship's hull is: hexagons a third of a centimetre across
  and twelve pentagons (the dual of an icosahedron cut in 30 to an edge, `?hex=N`, even, `?hex=0` for a plain ball),
  hairline seams that fade where they are thinner than a pixel; and bigger seams cut out of the net, deeper, along the
  sides of the small cells where they part big ones (each small cell to the big cell of a net cut in 5, `?hexbig=`, its
  middle is in): jagged hexagons, each a shade of its own. All in the ball's fragment shader: each point taken
  onto its icosahedron face's plane and there to the nearest point of a triangular lattice.
- And the ball is built of those cells (with `?hex`; `?hex=0` is a plain ball with round tunnels): each a flat
  hexagon (or pentagon) of its own, its corners the middles of the lattice's triangles round it (the same net the
  shader seams, so the seams are its edges), on a step of its own, with sides going down under the lowest. So it has
  relief, small stairs (`RELIEF`): a big cell is 1 mm up or down as a whole, now and then one alone is sunk 0.8 mm,
  and a full cell of the comb stands up 1.2 mm as it fills (in the vertex shader, from the comb's texture: it rises
  with its honey). Some 160 000 triangles. The bees climb the steps: a bee on the ground is as high as the cells
  under its head and its sting (the higher of their mean and the one under it), nose up or down by how they differ,
  eased, so it steps up onto one and down off one (`groundAt`, `lift`, `climb`; a JS copy of the shader's lattice,
  `latticeAt`, `cellOf`). None round a hole: its mouth is level for the traffic.
- A hole is not cut out of the cells: it is a dozen or so of them left out round its axis, a blob (within 1 cm of
  it, more or less by a quarter, which way round: two slow waves round it, each hole its own: `HOLE_CELLS`), so its
  mouth is ragged along their sides and no cell stands alone in it; the sides of the cells round it go down 4 cm as
  its shaft, darker down it, to a dark floor. And in it a dark fog, from a millimetre under its lip: 16 sheets across
  it 0.9 mm apart, each hiding a sixth of what is under it, so a bee coming up comes out of the dark, half of its way
  up hidden (each sheet a cap of a ball round the ball's middle, or its rim would come up through the ground:
  `HOLE_FOG`). A bee's wall in it is where the mouth's edge is that way (`wallR`,
  `mouthTo`), and the mouth is kept clear as far as it reaches (`mouthMost`).
- A moment of order (no longer on a click, which now does nothing: `window.bee.order()` in the console): the swarm goes on buzzing and, as if by chance, exactly 5 s
  later it is a figure for 0.2 s, and goes on. Each bee walks or flies to its place as it would anywhere (the script's
  hands, `groundAt` and `airAt`), setting off only when it must to be there on time (by how far it has to go, a walker
  at a centimetre a second, a flyer at ten) and drawn to it more and more over 1.6 s (the hooks may return a pull, 0 to
  1, per bee), so it bends off its way rather than turning, and the order does not show before it is due; what is left of the way in
  the last 0.35 s is made up in how it is drawn (`view.snapWeight`), so the figure is exact; then they are let go from
  where they are. On the ball they stand on the walls of a comb of cells a bee and a half across, a bee to a wall,
  along it; in the air on the edges of a prism round the ball (six-sided, three, four: one each in turn). Each takes
  the free place nearest to it. `?snap=N` N times slower, to look at. From close up it is easy to miss.
- The hive at work (`view.forage`, off in the demo). Seven in ten bees on the outer ball forage: one flies out to a
  flower (one on its side of the ball, more likely), hovers at its face 3 to 6 s filling its pollen baskets, flies home
  and lands a centimetre or so from a cell of the comb, walks to it (slowing as it gets there, or it circles it;
  pushing through a crowd rather than stopping), works on it head down 2 to 4 s and goes again. One such load fills
  a cell, and a full one is covered flat, as printed (no light, no shade on it), up to the seam round it, coming in
  over a second, in the colour of the flower the pollen came from (`colours` from the meadow: the most coloured of a
  species' petal, base, inner ring and middle, so a daisy's is its yellow middle): deepest in the middle of the cell,
  paler out to its wall, drawn four tenths of the way to the full cells round it, and a breath lighter or darker of
  its own, so a patch filled from two meadows runs from one colour into the other. The comb there from the start is
  coloured a patch at a time once the meadow is there, one flower's colour turning to another's across it (honey
  yellow with no meadow). Full cells are emptied after one to three minutes and half-done ones fall back, so the comb never
  fills: some three in ten cells at a time. A forager picks a cell begun or next to full ones, more likely, so the
  comb grows in patches; none near the lens. One in seven is a nurse: it goes in at a hole to the brood, stays 12 to
  32 s, comes out, and goes in again soon. The rest wander as before.
- Bees are never in each other. A bee's body is a capsule (a segment from sting to head along its heading, its half
  width round it: `between`, `CAP_FRONT`, `CAP_BACK`); an ellipse round its middle, as before, pinched to nothing at
  the ends, and two heads side by side went through each other. Walking, the gap between capsules is what a bee gives
  way by; after all have moved, each pair that overlaps is pushed apart along the ground, each half of it (one held to
  its place gives nothing), twice over (`part`). One coming in to land looks at its place now and then on the way
  down and once more at the last (`clearAt`, `reroom`): taken, it goes to the nearest free place round it, or one
  anywhere, and with none anywhere goes up and round again for a while (waiting over a full place, they made heaps
  in the air: some 500 to 900 pairs of bees in each other, now under a hundred). `bee.overlaps()` (dev) counts
  pairs in each other: from a fraction of a centimetre deep on every landing to none.
- Round each hole the ground is kept clear (`HOLE_CLEAR`, 2.6 cm from its middle; no comb there either): a bee in
  the ring that is not going in walks out of it the shortest way, none lands in it, and one on the mouth is put off
  it. A hole is some 2 cm across (see the cells above), its shaft 4 cm deep (`SINK`, short of the inner
  ball), and a bee in it climbs on one of six walls, its feet on it and its back to the middle: up to three in a
  tunnel at once, never on walls side by side (`WALLS`, `holeWall`, `freeWall`). One at a time into the ring: the
  first there has the hole (`holeClaim`) and goes down the wall on its side. Up, one at a time and in turn (the one
  due first, `holeNext`), up a free wall, when nobody is coming up and nobody is on the mouth itself; and the one up
  walks off, pushing through the crowd, a centimetre on past the ring before it does anything else. In the tunnel it goes by pulls of its legs, not as a lift, a step of its legs for each stride
  it climbs, each bee at its own speed (up out of it quicker than down into it, gone into the dark before it is
  hidden), its abdomen wriggling it along and its wings flat. In and out it goes as on a track, along the ground,
  over the lip and down the wall (or up it and out), its head and its sting both on the track, so it bridges the
  corner going over and does not tip about its middle over the hole (`trackAt`, `OUT`, `HEAD`, `STING`); a
  centimetre or two a second, in a surge at each pull of a tripod of its legs and nearly still between (`sin²` of
  its legs' phase). Going in it is put on the track as far out along it as it is from the mouth's edge, and eases
  onto it from the way it faced (`onTrack`, `track`), its head down and its antennae feeling ahead. Coming up it
  stops with its head out over the lip for a moment, its antennae over the edge and its head turning, then climbs
  over and is off once its sting is 1.1 cm out, and walks off out of the ring. The halo goes while it is over the
  hole.
- Petals and clover leaves float in the air round the ball (`src/floaters.ts`; `?nofloat` none): 140 petals in the
  meadow's colours (a few white) and 28 three-leaved clovers, each going slowly round the ball on a way of its own
  (a great circle that leans as it goes, its distance breathing in and out), over and over, fluttering, and drawn
  smaller, to nothing, close to the camera.
- The comb's cells are the seams' net's own (30 to an icosahedron's edge, some nine thousand), thirty patches of them
  full from the start; its state, full and worked, in a small float texture, a row a face, that the ball's shader
  reads by face and lattice point, sent again only when a cell's honey has moved. The chalk's grey is kept off them.
- The meadow (`src/flowers.ts`, `?noflowers` for none): flowers growing inwards from a sphere six radii
  round (`MEADOW`), their stems longer than set (`stems` in the layout, 1.6),
  their heads to the hive. A species is made from parts, as a game makes creatures: a
  stem (how tall, how bent, up to two leaves); a flower: petals (how many, how long and wide, where widest, how
  pointed, rising, curling, hollow; in rings, each inside rising more and shorter, by `stack` and `shrink`; each petal
  a little uneven, by `ruffle`; a colour at the tip and one at the base, the base's ending sharply in an eye, by
  `eye`; the inner rings' tips a colour of their own), a domed middle (with no petals: a bead), green sepals under
  them (a few long ones, or a ruff of threads), dark stamens round the middle (`stamens`); how large the flowers are
  (`size`, the stem as it is); and how the flowers sit (`form`): one alone, or many small ones on rays
  from one point (an umbel, and with `umbellet` an umbel of umbels; an umbel's stem branches too, two or three side
  stems off its upper half, leaning out and curving up, each with a smaller umbel), on forking twigs (a spray) or up a stalk (a
  spike); or, `form: 'grass'`, no flower, long thin straws (the lab can make one; the meadow has none). Many small
  ones are drawn plainer (a petal of four triangles, not 36); a big one finer, the larger its petals the more strips
  to one (up to three times as many each way), and a ruffled one crinkled towards its edge, as tissue.
- Its species are a meadow sown from seed, fifteen, each set by hand after the real one (`KNOWN`): corncockle (klätt,
  pale inside, rose out to the edge, its long sepals out past the petals), dill and fennel (umbels of umbels of yellow
  buttons, tall, fennel the wider), borage (gurkört, blue stars, a small dark violet star standing up in each, green
  sepals between the petals), pot marigold (ringblomma, two rings of rays, yellow-orange at heart to orange), cornflower
  (blåklint, ragged blue funnels), coriander (long rays, a few tiny white flowers at the end of each), buckwheat
  (bovete, white clusters, pink at heart), gypsophila (sommarslöja, a big cloud of small white flowers), flax (lin, a
  sky-blue saucer), malope (praktmalva, a big magenta funnel, wine-red deep inside), lucerne (lusern, a spike of purple
  pea flowers), love-in-a-mist (jungfrun i det gröna, pale blue in a ruff of green threads), corn poppy (kornvallmo,
  four big crinkled scarlet petals black at the base, a ring of black stamens round the pod; one here and there, never
  a patch of them: `leads: 0`) and cowherb (såpnejlika, small pink flowers on twigs). How common
  each is (`common`): the small single flowers often, the tall many-flowered ones (dill, fennel,
  coriander, gypsophila) seldom. Seventy patches, twenty to thirty-six plants each, running into one
  another so the sphere is covered, a species leading each (one that leads: `leads`) and a little over half its plants any other (`mix`), each drawn by how common it is; each
  turned, sized and shaded a little its own way; a mesh a species, instanced (some two thousand plants, five hundred
  to three thousand triangles each). A petal lets light through (a share of its colour is its own light), so one
  turned from the sun is not dark. What the camera would see from behind is not drawn: a plant on the
  camera's side of the meadow's middle (seen from outside, it would stand between the camera and the hive), or rooted
  behind the camera or just in front of it (it would reach in big from the edge of the view). It sinks into its root
  as it comes to be hidden, in the vertex shader, so none pops (`flowerCull`, a uniform all flower materials share,
  turns it off). The wind sways every plant, in the vertex shader too: one way across the meadow, gusting slowly, in
  waves that run over it (the phase by where the plant is rooted), a plant leaning with it about its root, an angle
  (pushed sideways it only shook), bending over its lowest 4 cm, and each leaning across it on its own, slowly, at a
  rate and a phase of its own (`flowerTime`, seconds of the hive's own time, so the slow motion slows it too; `WIND`
  how much, and the shape of it, the shader's and the CPU's from the one place). And a plant
  leans out of the camera's way as it comes by, up to 0.7 radians from 7 cm off its stem, all of it at 2 (`flowerCam`,
  the camera in the meadow's frame; `PUSH`). The same sums on the CPU (`swayed`, `headNow`) tell a bee at a flower
  where its head is now, so it hovers with it. The meadow has no floor: a plant fades into the paper over its lowest 5 cm, so no stem ends
  cut off (`FADE`; in the hive by alpha, which the post chain lays over the paper, in the lab into its grey:
  `flowerPaper`, `flowerPaperDrawn`). Levels of detail: each species is made twice, whole and far (a coarser stem
  and leaves, a flower alone in 3 by 2 strips a petal, the small flowers of many-flowered heads a dot each, a flat
  pentagon halfway between its petals' base and tip colours, or a bead, the twigs flat strips, an umbellet's own twigs
  gone), five to eight times fewer triangles. Every 0.2 s the page sorts the plants: those the vertex shader would hide
  whole, or off the picture (with a margin, as the camera moves on and turns) not drawn at all, the rest whole from 300 px tall on the screen, far
  below (a margin either way, so none flickers). The hive's flowers from some 1.9M triangles to 0.8M (`FLOWER_LOD`;
  `?flowerlod=N` whole from N px, 0 all whole; the lab's `?far` shows the row and the one in their far detail).
  Tried and off by default: a lawn, the sphere the meadow is rooted in, green all
  over and mottled by value noise (`LAWN`; the lab's `lawn` toggles it); and a tuft of turf round every root, grass as shells (eight discs 5 cm across stacked 2.2 cm up
  the stem, the blades cut from each in the fragment shader), 112 triangles a tuft (`TURF`; the lab's `turf` slider
  scales it, 0 none). `?flowerseed=N` lays the patches out another way.
- The flower lab, `?flowers` (`src/flowerLab.ts`; `src/entry.ts` loads it or the hive, not both): the meadow alone,
  on a light grey (a white flower shows). Three views, `?flowers=sphere|row|one`: the meadow alone, as round the hive,
  nothing in the middle, the species side by side, the one picked, turning, seen a little from above. Its panel: the seed
  (new for another: where the patches fall); the species, `all` or one (its name on hover), picking one isolating it
  in every view (in the sphere only its plants are shown); for the one picked, its name, reroll (drawn at random, its
  form and size kept) and reset (back as set by hand), how its flowers sit, its five colours and a slider per choice
  (going a little past what is drawn); the patches (how many, fewest and most plants to one, how wide, how mixed, how long the stems); and
  copy json (the one picked alone, or all, with the seed and the layout), or keep for the hive: in dev the hive's
  meadow is then the lab's, until forgotten (what was kept with other species is not used).
- What is further from the hive is darker (`dim` in the post chain, by distance from the middle in the fluff pass):
  nothing within a radius and a half and a bit, nearly black at 2.6 radii.

## Targets

`leg_{f,m,h}{l,r}_{fwd,back,lift}`, `legs_tuck`, `pollen`, `wing_{l,r}_{up,down,twist,fold}`,
`abdomen_{down,up,left,right,stretch}`, `head_{left,right,up,down,tilt_l,tilt_r}`, `antenna_{l,r}_{up,down,out}`,
`mandibles_open`, `tongue_out`. Per vertex: `COLOR_0` (the shell, linear), `_FUR`, `_FURCOL`, `_COMB` and `_SOFT` (the hair), `_AO` (baked shade), `_PART` (which part of a bee), `TEXCOORD_0` (the wings' pictures).

`... -- ref` renders only the three views that match the reference photographs (`process/bee-*-ref*.png`).

In dev, images dropped in `process/ref/` (not in the repo, never in a build) get a `ref` button each on the bench:
the photograph in the left half of the window, the bee in the right. Named `1`, `2`, `3` they also pose the bee
and stand the camera where the photographer stood, and so does `top` (from above, wings out). The photograph shrinks and grows with the bee as the camera
moves off or in (the scale slider, or the wheel), so the two are the same size at every level of detail. The bench folds away to one button.
