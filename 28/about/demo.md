---
query: ?mute&out=20
warmup: 4000
seconds: 10
---
# 28 / Hive, demo

How to show this day off in ten seconds: what the clip on the index plays. `pnpm grab 28 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport.

The drift, hurried (`?out=20`: out from the bees' backs to the whole ball in 20 s, not 150): it opens close over the
bees and rises, turning. Half way a click on the ball, and 1.8 s later, for a blink, the swarm is a comb on the ball
and a prism in the air, and goes on.

```steps
wait 4500
# a click on the ball (a press and a release where it is, no drag)
drag 600,600 600,600 80ms
wait 5000
```
