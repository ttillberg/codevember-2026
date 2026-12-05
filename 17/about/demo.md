---
query: ?clean&px&dist=4.7&ty=1.22
warmup: 3000
seconds: 10
---
# 17 / Kelp, demo

Ten seconds: the cup turns by itself, the two fish play among the plants, the clam peeks out. Somebody holds the straw and blows: the cascade of bubbles comes up from its foot, the fish bolt, the clam shuts, the plants lean with the water going round. One stroke across the water stirs it. Then a slow drag beside the cup (on the water it would stir, not turn) tips the view up over the lid so the caustics on the sand show, and back. `pnpm grab 17 --clip --url http://localhost:5217/` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

The clip is recorded in the pixel look (`?px`), a little closer than the page opens: at full size the headless recorder cannot keep up and the water runs in slow motion. At 480 square it does not show. `about/screengrab.png` is not the clip's last frame but a full-size still from the same place, with somebody blowing:

```sh
pnpm grab 17 --url "http://localhost:5217/?clean&still&dist=4.7&ty=1.22&blow=on&clam=open" --size 1200x1200 --wait 6000
```

Sixty seconds: the same, then come closer on the fish at their hide and seek, round to the clam (the pointer coming near shuts it), down under the cup to find the fish in the sand and touch it out, up over the lid, back out.

```steps
wait 700
# hold the straw where it stands out of the lid: blow
drag 588,238 588,238 3300ms
wait 500
# a stroke across the water
drag 430,790 690,800 600ms
wait 1100
# beside the cup: up over the lid, and back
drag 1050,480 1050,620 1200ms
wait 400
drag 1050,620 1050,480 1200ms
wait 900
```
