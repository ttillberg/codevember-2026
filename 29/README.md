# 29 / Portal

2026-11-29

A room with real Monet paintings; walk up to one and you are inside it, in the garden at Giverny, made of brush strokes. The further in, the later the year, and the garden goes the way his eyes did. The facts, the map of the walk and the sources are in `RESEARCH.md`.

So far: one room, one canvas, the garden behind it as he set it up in *The Japanese Footbridge* (1899, National Gallery of Art, CC0, in `ref/` with the three late canvases the way home is coloured from), and from the north foot of the bridge the way home: under the willows, over the railway and the road, in at the gate and up the Grande Allée under the rose arches to the house. A hundred metres, a minute's walk, 1899 to 1922.

- `src/garden.ts`: a blockout that is never drawn, only painted. Every surface is scattered with strokes (place, direction along the form, two colours, a layer, the year of the place). Round the pond it is measured off the canvas: the camera is where he stood. The way to the house is laid out on the plan (OpenStreetMap, in metres) and is still a blockout: heights, the number of arches and what stood along the road are guesses. It also says where you can walk (`walkable`) and what year a place is (`yearOfPlace`).
- `src/stroke.vert.glsl`: one instanced quad per stroke, after Meier 1996. The year of the place decides its size, how far it strays from the form's direction, whether it is laid at all (highlights go first), and which tubes it is painted from.
- `src/stroke.vert.glsl` also lays a late stroke along a curve: an arc, an S, a wobble, as much of it as faces the eye. The rose arches are made of them.
- `src/stroke.frag.glsl`: the mark of a flat brush. Ragged ends, bristle tracks that are also the height of the paint, two colours on one brush. Opaque, alpha to coverage, no sorting. The weave of his canvas is projected into the garden from where he stood; thin paint only catches the tops of the threads.
- `src/room.ts`, `src/room.frag.glsl`: the gallery. A box with a laylight, so its light is a formula and not a bake of someone else's: what a rectangle of light sends to a point (Lambert), for the laylight, the ceiling and the floor, worked out once on a grid for the six faces and per pixel for the things in the room. Oak herringbone under a clear coat that mirrors the room along a ray, a frame in old gilding, a bench. The canvas hangs where the picture plane of his view is, so the garden behind it is at its true size.
- `src/main.ts`: the portal. Across the room the canvas is the museum's photograph, in the room's light. From 4 m it gives way to the garden painted from where he stood, still flat. From 2.7 m the eye it is painted from slides over to yours and his leaning picture plane stands up: the picture opens. At 1.3 m it is a hole in the wall, and you walk through it. Turn round and the hole is still there, with the room in it.

- `src/lens.ts`: what he saw, as against what he painted. One pass over the frame: a veil of scattered light, blur, and the yellow-brown of the clouded lens, by the year of the place you stand in (written under the title). The further in, the later: the strokes of a place are of its year too, never more than five years ahead of yours. Each place is in the year of its canvases: his bank 1899, the water 1903–08, the willows 1918–19, the allée 1920–22, the house 1922. Ten of those years go by in the four metres under the willows, where he painted nothing in between.

Not there yet: more canvases in the room; the willow and the house set against their canvases for form, as the allée is (each stretch is in the colours of its own late canvas, in `ref/`; the allée is his tunnel of arcs, in curved marks); the wisteria trellis the bridge got in 1903–04; the slope up to the house; nothing tells you that the way on is round the north end of the bridge; walking on a phone (the wheel walks; a finger only looks).

Drag to look, `W A S D` or the wheel to walk. Workbench (dev): `V` to where he stood, `[` `]` the year, `,` `.` how wet the paint is (smudge). `?garden` is the garden alone, framed as the canvas, and there `R` puts the canvas beside the scene, then over it (`?ref=1`). `?year=0.6`, `?lens=0.6` (the eye of a later year over whatever is drawn), `?smudge=1.2`, `?sweep`, `?ratio=1.5` (fix the resolution instead of letting it follow the frame rate).

```sh
pnpm -C 29 dev
```
