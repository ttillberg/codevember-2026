# 21 / Bolt

2026-11-21

A little plane from a worn construction set, in three.js. It starts in pieces on a felt mat. One piece at a time is thrown onto the fuselage, and you hit the hole that holds it: a bolt is driven in, fast, and the plane takes the knock. Hit a hole that holds nothing and the bolt jams there, crooked, until you hit it again to drill it out. Eight bolts, then the propeller runs; a tap kicks it.

- `?auto` puts the bolts in by itself, `?built` starts with the finished plane.
- Modelled from one reference picture: a blockout from its camera angle first, detail after.
- Threads are stacked ridges on a lathe, not a helix; nobody can tell.
- The chipped paint is one tiling canvas per colour, used for colour, roughness and metalness: a chip is bare steel.

```sh
pnpm -C 21 dev
```
