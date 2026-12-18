---
query: ?clean
warmup: 850
seconds: 10
xseconds: 60
---
# Bolt parade

In ten seconds pan past the first four to the turtle and ant, pause for a chain of bumps and resume.

```steps
wait 4700
js document.querySelector('canvas').click()
wait 2600
js document.querySelector('canvas').click()
```

In a minute follow all 26 walkers to the mouse and back, pausing twice to show the bumps and restart.

```x
wait 12000
js document.querySelector('canvas').click()
wait 3500
js document.querySelector('canvas').click()
wait 25000
js document.querySelector('canvas').click()
wait 3000
js document.querySelector('canvas').click()
```

For an interactive sound demo open `?clean&sound`, tap the speaker and follow the steps above. Listen for the bass drum, syncopated rim strikes and the last clang before silence.

For the live music comparison open `?clean&tracks`, tap Swing, switch to Ratchet mid-stride and toggle Shaker. Tap the concrete to stop and resume the line.

For the wind-up version open `?clean&tracks=box` and tap Music Box. Listen for the two winding strokes at the end of the ninth bar.

For the faster march use `?clean&tracks=stamp`. Tap Stamp and let the full ten-bar phrase play through the drum break.

Open `?clean&tracks=kick` and tap Kick. Drag the dog from the center to the edge to hear its double taps fade. Follow the line back to the duck and caterpillar, then stop the parade to hear each part drop out as its walker stops.
