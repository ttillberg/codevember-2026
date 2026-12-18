---
query: ?clean&seed=11&layers
warmup: 3000
seconds: 10
xseconds: 30
ink: white
crop: 760
---
# 02 / Shatter, demo

How to show this day off: what the clip on the index plays. `pnpm grab 02 --clip` reads this file (see `scripts/clip.mjs`). Coordinates are in a 1200 × 1200 viewport. It is the layered mode (`?layers`): eight clear panes painted in waves, one behind the other, and always the same ones (`?seed=11`).

A press that stays put is a bullet (a drag that goes nowhere). A press held while glass is in the air is slow motion, but it takes a quarter of a second to know it is a hold and the burst is over by then: the clip turns it on itself, `shatter.slow`.

## The index clip: one bullet, in slow motion

One idea: one shot, and time to look at it. The mouse rests where it will shoot (so the shot is worked out before the click and the glass gives at once), one bullet goes through the middle of the row, and time slows right after it: the coloured shards hang in the air for six seconds. The clip shows the middle of the view (`crop`), where it happens. Let go, they land, and the panes are new again before the loop comes round, so the seam is whole glass on both sides.

```steps
wait 500
# take aim, and stay there a moment
move 600,560 300ms
wait 400
drag 600,560 601,560 60ms
wait 40
# slow motion while it flies
js window.shatter.slow = true
wait 6200
js window.shatter.slow = false
wait 1300
# new panes for the loop
key KeyR
```

## The video for X

Not written for the panes yet. (The one that was here played the frosted wall: four bullets, a swipe, the fall in slow motion.)
