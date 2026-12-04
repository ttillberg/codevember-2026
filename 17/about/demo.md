---
query: clean
warmup: 3000
seconds: 10
---
# 17 / Kelp, demo

Ten seconds: the cup turns by itself, the fish goes round the straw, the kelp sways. One slow drag tips the view up over the lid so the caustics on the sand show, and back. `pnpm grab 17 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

Sixty seconds: the same, then come closer on the fish, round to the shell and the stone, up over the lid, back out.

```steps
wait 2500
drag 600,500 600,760 1800ms
wait 2200
drag 600,760 600,520 1800ms
wait 1500
```
