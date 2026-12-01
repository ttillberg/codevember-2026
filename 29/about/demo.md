---
query: ?clean&quiet
warmup: 8000
seconds: 10
---
# 29 / Portal, demo

How to show this day off in ten seconds: what the clip on the index plays. `pnpm grab 29 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

The index clip: in the gallery, the canvas on the wall in front of you in the room's light, the photograph of the museum's canvas. The canvas fills the middle of the square; the view turns slowly a little right, a little left, and back to where it began, so the loop has no seam. Before it, off camera: a step nearer, the canvas a fifth of the way across, the room round it.

```setup
# a step nearer (the walk starts aimed at it): W for half a second stops about 4.5 m off
drag 600,600 601,600 500ms +w
wait 2500
```

```steps
# a slow look round, right, left, and back to the middle
drag 600,600 680,600 520,600 600,600 3000ms
wait 1000
```
