---
query: ?clean&quiet
warmup: 8000
seconds: 10
---
# 29 / Portal, demo

How to show this day off in ten seconds: what the clip on the index plays. `pnpm grab 29 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

The index clip: inside the painted garden, just through the canvas, looking at the bridge and the pond as he painted them, while the wind goes through the green and the water's leaves. The view turns slowly a little right, a little left, and back to where it began, so the loop has no seam. Getting there is off camera: from the gallery, walking up to the canvas and carried through it.

```setup
# walk up to the canvas (W held for three seconds: it fills the screen), then carried in, and still
drag 600,600 601,600 3000ms +w
wait 3000
```

```steps
# a slow look round, right, left, and back to the middle
drag 600,600 760,600 440,600 600,600 3000ms
wait 1000
```
