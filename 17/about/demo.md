---
query: clean
warmup: 3000
seconds: 10
---
# 17 / Kelp, demo

Ten seconds: the cup turns by itself, the two fish play among the plants, which lean with the water. One stroke across the water stirs it. Then a slow drag beside the cup (on the water it would stir, not turn) tips the view up over the lid so the caustics on the sand show, and back. `pnpm grab 17 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

Sixty seconds: the same, then come closer on the fish at their hide and seek, round to the shell and the stone, up over the lid, back out.

```steps
wait 1500
drag 450,700 750,700 600ms
wait 1900
drag 1050,500 1050,760 1800ms
wait 1500
drag 1050,760 1050,520 1800ms
wait 700
```
