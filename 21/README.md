# 21 / Bolt — Parade

A procession of 26 characters made from weathered fasteners crosses polished concrete. The captain, dog, punk and rabbit lead. The turtle and ant follow, and a mouse brings up the rear. The camera starts with the captain and pans back along the line, then returns. Drag the scene horizontally to take over and hold a framing. Click or tap a creature to center it and hear its part with the backing track. Swipe or use the arrow keys to browse. Tap it again or press Escape to return. Click the floor or press Space to stop the rightmost walker. The others catch up, bump into each other and settle upright. Repeat to set off again and restore their spacing. Drag the rabbit’s head sideways or drag either arm to rotate its bolt up to 90° in either direction. Pausing or resuming resets the turn.

Run `pnpm -C 21 dev` and open http://localhost:5121/. Append `?clean` to hide the title.

The side camera travels with the cast. Each walk cycle uses the same distance as the floor texture, with shorter strides for the dog. During stance a foot moves back with the ground. During swing it lifts and catches up. Screws articulate between feet and hips. A second render mirrors the walkers, with the concrete grain breaking up the reflection.

The other 22 are built in `src/procession.ts`. Their gait follows the same floor speed, with individual strides, a wave of ten caterpillar feet, a sliding snail, flapping wings and a hopping frog. The camera lowers as the smallest characters come into view.

Tap the speaker or press M to hear the mechanical march. Use `?clean&sound` for the speaker alone. A 125 BPM samba-inspired rhythm replaces individual footstep samples. Bass drum, shaker and metal rim share the walkers’ clock. Each of these sounds and the collision has a separate small-room convolution reverb with no dry path. The last collision leaves a short metallic ring before silence.

Walkers take two, four or eight steps per bar by adjusting stride length at constant floor speed. The hex heads and nuts tilt with their bolt legs. A beveled rim supports each step on the concrete. Threaded eye holes are open, and each character glances around on its own schedule.

Open `?clean&sound&settings` and tap the lower right mixer to change each channel’s level, pitch, room size, decay and damping. Test plays one strike. Solo isolates the selected channel until the panel closes. Reset restores just that channel. Settings stay in local browser storage.

Open `?clean&tracks` to compare Pluck Swing and Ratchet. Tap a track to enable audio. Both run at 110 BPM with a separate sixteenth-note shaker that can be toggled while the loop plays. Original returns to the 125 BPM synthesized mix. The four stereo PCM WAVs load on demand at 48 kHz, 16-bit. The percussion uses ElevenLabs-generated workshop sounds.

Open `?clean&tracks=box` and tap Music Box to hear a winding pawl, plucked steel tines and a soft bass at 110 BPM. This synthesized nine-bar loop uses a 48 kHz stereo WAV. The extra shaker is available on Swing and Ratchet.

Open `?clean&tracks=stamp` and tap Stamp for a 20-second mechanical march. The walkers switch to 120 BPM. The ten-bar loop layers a round plucked bass, snare rolls, ratchet ticks and short low horn accents. Switching back to Music Box, Swing or Ratchet restores 110 BPM.

Open `?clean&tracks=tin` to try Tin March. The 120 BPM tune uses only the music box tines, winding pawl and escapement. Its dotted notes and short fanfare give the steps a march rhythm without a bass line or drums.

Open `?clean&tracks=kick` for the melody-free version of Tin March. Both share the same 120 BPM grid and 20-second loop. Kick keeps the winding and escapement sounds and adds a kick drum without a bass line.

Across all tracks, each of the 26 walkers plays its own percussion part driven by the animated stride. The caterpillar ticks in quarter cycles, the frog releases a spring at takeoff and lands with a double clunk and the snail rubs its rail as it stretches. Drag to center a walker for full volume. Sound follows the walker in stereo and fades at the edges. Use Creatures on/off beside the speaker to compare.
