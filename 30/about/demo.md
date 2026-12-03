---
query: ?clean
warmup: 1600
seconds: 10
---
# 30 / Dissolve, demo

Ten seconds in the brushed-steel and clear-acrylic pill bathtub: the bath starts freshly filled with a Coral Reef bomb blooming in the water, then Iris Cloud and Yuzu Fizz plop in, a hand swirls colorful marbling ribbons around the floating yellow rubber duckie, and Cloud Foam sends shimmering iridescent soap bubbles across the surface. `pnpm grab 30 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

```setup
# Fill the bath from the ceiling tap to a lush water level and drop the first bomb
key f
wait 2800
key f
key 1
key Space
wait 700
```

```steps
# Drop contrasting marbled bath bombs so vibrant contact plumes spread through the water
key 2
key Space
wait 900
key 4
key Space
wait 1400
# Gently swirl the water around the floating rubber duckie
drag 440,565 595,520 745,565 615,610 520ms
wait 900
# Drop Cloud Foam for shimmering iridescent 3D soap bubbles on top
key 7
key Space
wait 2400
# Second slow swirl through the colorful bath and bubbles
drag 700,555 560,595 450,545 550ms
wait 1200
```
