# Hive — script

A demo in eleven parts. 180 s, 120 BPM, 360 beats, 90 bars; one beat = 0.5 s.
Each part has its own effect, is hard-synced to the song's clock, and runs on several layers at once. No cuts: the camera always travels between parts.

**The arc.** A cold open with our nose in one bee's fur. Then the engine shows what it has, part by part, each a bigger "back off — stop — it is a pattern": comb, scroller, tunnel, sunflower, an anamorphic honeycomb, a megaburst, a swarm that is two pictures at once, the whole machine running together, and the title. Frozen on beat 360.

## Tracks

Every part is written as six tracks that run at the same time.

| Track | What it drives |
|---|---|
| **CAM** | position, look-at, roll |
| **GROUND** | the 500 walkers on the ball |
| **AIR** | the 500 flyers |
| **TIME** | time scale — ground and air have **separate clocks** |
| **LENS** | aperture (blur 4 = normal, 0.5 = closed), zoom, exposure |
| **BALL** | turn rate (×1 = today's), direction |

## Sync palette (reused everywhere)

- **TICK** — walkers step only on the beat: 0.3 beat of walking, 0.7 standing. The ground marches.
- **PULSE** — on each beat an air figure swells 1.5 cm outward and decays within the beat (the bass).
- **BAR** — a "copper bar": bees in a 2 cm wide band fan their wings open; the band sweeps the figure once per bar. Reads as a pale stripe crossing black.
- **GATE** — time scale chopped on eighth notes: frozen, running, frozen, running.
- **KICK** — on a part's first beat, exposure dips 15 % and recovers within the beat.
- **MORPH** — figure to figure in a whole number of beats; each bee leaves up to 2 beats late by its seed, so a morph travels through the swarm as a wave. Target points are matched nearest-first, never by seed alone.
- **HOLD** — camera dead still, no shake. Only a lens zoom (max 5 %) is allowed: zoom keeps an anamorphic figure intact, a dolly breaks it.

Anamorphic figures are defined in screen space from a *station* (exact position and lens), each bee on the ray through its screen point at a depth of its own. LENS closes over the 4 beats before the snap. Stations are given in the ball's frame.

---

## 0. Cold open — beats 0–32 (0:00–0:16)

- **CAM** Fade from white over 0–4. 1.8 cm above bee A's thorax, looking down at the wing roots; half a turn round her in 32 beats, radius 2.5 cm. Locked to her. Light handheld.
- **GROUND** Free, chaotic. One hidden tell: on the first beat of every bar all walkers freeze for a quarter beat.
- **AIR** Hidden. On 16 a single soft shadow crosses the fur.
- **LENS** Blur 4, focus on the hair. **TIME** 1. **BALL** ×1.

*Intimate, lost. We do not know there is a ball.*

## 1. Crowds — beats 32–64 (0:16–0:32)

- **CAM** 32–36 crane over A's head. 36–48 scan: 2.5 cm above the surface, 1 cm per beat, looking 30° down, focus 4 cm ahead. 48–60 track sideways 3 cm off the surface past the +x hole. 60–64 stop 2 cm in front of one bee's face at the lip.
- **GROUND** Chaos thinning: from 48 headings bend toward the Comb's edges (40 % by 64). The +x hole lets one bee in per beat.
- **AIR** Fades in from 48, 30 per beat, loose at 20–30 cm, soft blur across the foreground.

*The hero bees, seen properly. Something is slightly too regular.*

## 2. Comb — beats 64–96 (0:32–0:48) — reveal 1

*Effect: a honeycomb wrapped on the ball.* Goldberg polyhedron GP(2,0): 30 hexagons, 12 pentagons, 120 edges; the six holes land exactly in the centres of six hexagons.

- **CAM** 64–80 scan across the white "HIVE-28" print at 3 cm. 80–88 pull from 1.5 cm to 45 cm, 20° above the equator. KICK and stop on 88. **HOLD 88–96.**
- **GROUND** Comb complete by 78: each cell ringed by bees nose to tail (12 per hexagon, 10 per pentagon, 480 in all; 20 spare go down the holes). TICK from 72 — close up it is a queue that marches. Neighbouring cells circulate in opposite directions; the 12 pentagons run double time. BAR sweeps pole to pole each bar.
- **AIR** A lid over every cell: 42 clusters of 12 flyers hovering 6 cm above the 42 cell centres. They do not turn with the ball, so the lids slide over the cells — a moiré.
- **BALL** ×1.

*Oh. They are not wandering.*

## 3. Scroller and vectors — beats 96–128 (0:48–1:04)

*Effect: a text scroller of walking bees; wireframe solids of flying bees.*

- **CAM** 96–112 globe: a third of a turn at 40 cm, 5° above the equator, so the text reads. 112–120 push down to the scroller and ride with it at 3 cm — each pixel is a hero bee. 120–128 lift off to bee C in the air.
- **GROUND** Equator band (±4.5 cm): a 5×7 dot-matrix scroller, one bee per lit pixel, 1.3 cm pitch, about 140 bees: `HIVE-28 * 1000 BEES * NO CUTS * 120 BPM *`. It moves one column per beat (TICK) against the ball's turn, so it holds steady to the camera. The two caps keep the Comb ticking.
- **AIR** 500 bees spread along the edges of a wireframe solid 30 cm across, the ball inside it: cube 96–104, octahedron 104–112, icosahedron 112–120, then MORPH into the Tunnel 120–128. Tumbling an eighth of a turn per beat on two axes. PULSE on.
- **BALL** ×1.

*Old-school. The machine can write.*

## 4. Tunnel — beats 128–160 (1:04–1:20)

*Effect: a tunnel of bees round the ball; two clocks.*

- **AIR** A torus tunnel in the equator plane: 20 cm from the centre, tube radius 5 cm, bees on the wall in 16 spiralling stripes, the wall scrolling toward the camera one ring per beat. Bee C flies down its middle.
- **GROUND** Plasma: walkers crowd onto the crests of three summed sine waves on the sphere; crests drift one wavelength per 2 bars. Seen through the gaps in the tunnel wall.
- **CAM** 128–144 chase C, 4 cm behind, half a lap of the tunnel (4 cm per beat). 144–152 bullet time: half a turn round C at 3 cm. 152–160 **burst 1**: eight places, one per beat, flyer / walker alternating at 2 cm, each a 0.35 beat whip then settled; the last is 2 cm over the top hole.
- **TIME** 144–152: air at 1/20, **ground still at 1** — the tunnel hangs, single wing strokes visible, while the plasma keeps flowing behind it. Air eases back 150–152.

*Speed, then the first held breath.*

## 5. Sunflower and Gyroscope — beats 160–192 (1:20–1:36) — reveal 2

- **CAM** 160–168 straight up the vertical axis to 60 cm above the top hole, rolling a quarter turn. KICK, stop on 168. **HOLD 168–184.** 184–192 descend a quarter arc to the equator, 70 cm out.
- **AIR** 168–176 *Sunflower*: a Fibonacci sphere of 500 points at 16 cm. PULSE; BAR runs along the spiral from eye to rim each bar. 176–184 MORPH to *Gyroscope*: three great rings at right angles, radii 14, 17, 20 cm — from the pole, a circle crossed by two lines. From 184 the rings spin about their own axes at 16, 8 and 4 beats per turn.
- **GROUND** 168–176 the same sunflower lattice on the ball, turning against the shell: two sets of spirals (21 and 34 arms) crawling through each other. 176–192 three great-circle lanes under the three rings, marching on TICK.
- **BALL** ×1, the shell counter-turns at ×1.

*Bigger than the ball. The air is organised too.*

## 6. Seven cells — beats 192–224 (1:36–1:52) — reveal 3, anamorphic 1

*Figure: a honeycomb flower of seven hexagons across 85 cm of depth.* The centre cell frames the ball (24 cm across as seen at the ball; the whole flower 72 cm). Flyers draw the cells, each bee on its ray anywhere from 25 to 110 cm from the station — some 45 cm in front of the ball, some 40 cm behind. 300 walkers draw one more hexagon on the ball round the print; the rest go to the far side.
**Station S1:** 70 cm from the centre, equator plane, square on to "HIVE-28".

- **CAM** 192–208 a 60° arc at 70 cm, looking at the centre; from the side the figure is a cloud of spokes all aimed at one spot in the air. Ease into S1 over 204–208. **Snap and KICK on 208. HOLD 208–220.** 220–224 truck 25 cm right: the flower shears back into spokes.
- **AIR** In the hold the figure stays and its texture runs: from 212 every bee walks round its hexagon, changing depth as it goes; on 216 all slide 10 cm along their rays — the picture does not move, the bees only change size.
- **LENS** Closes 204–208, opens 220–224. **BALL** Eases to zero by 208, back to ×1 from 220.

*The pattern was only for us, only from here.*

## 7. Megaburst — beats 224–256 (1:52–2:08) — the peak

*Effect: a figure per bar, air and ground matched, the ball spinning, time chopped.*

- **CAM** 224–240 **burst 2**, four bars, each: two close places (one per beat, 1.5–2 cm on hero bees) then one wide place held 2 beats at 40 cm. 240–248 fly through the frozen swarm from 40 cm in to 3 cm, half round one flyer. 248–256 globe out to 50 cm.
- **AIR / GROUND** per bar:
  **224 Kaleidoscope** (the cube's 48-fold figure) / the same on the ball ·
  **228 Trefoil** (a (2,3) torus knot round the ball, tube 2 cm, bees flowing along it) / walkers trace the knot's shadow on the ball ·
  **232 Harmonic** (a shell at 16 cm breathing ±4 cm as a standing wave, 4 lobes round, 6 up) / walkers stand on its still lines ·
  **236 Lissajous** (one 3:4:5 curve filling a 30 cm box) / Comb.
  PULSE throughout.
- **TIME** GATE on the last beat of each bar. On 240 the air freezes, wings mid-stroke; the ground keeps ticking at 1. 248–252 air released through GATE, full speed by 252.
- **BALL** ×4, reversing every bar; ×1 from 240.

*The machine shows off. Then holds its breath.*

## 8. Two pictures — beats 256–288 (2:08–2:24) — reveal 4, anamorphic 2

*Figure: one cloud of 500 bees that is two different pictures from two places.* Every flyer sits where a ray from S2a crosses a ray from S2b.
**Station S2a:** 80 cm out on the equator plane. From here: **one giant honeybee**, upright, 80 cm tall, the black ball her thorax — head and antennae, striped abdomen, four veined wings, six legs.
**Station S2b:** 80 cm out, a quarter turn round, square on to the print. From here: **"2 8"**, numerals 60 cm high, the ball between them.
The walkers make a ring round the ball's rim as seen from S2a (her fur); from S2b the same ring is a seam down the middle of the ball.

- **CAM** 256–264 arc in from 50 cm to S2a. **Snap and KICK on 264. HOLD 264–274.** 274–280 a quarter turn round the equator at 80 cm — half way, the cloud means nothing. **Snap on 280. HOLD 280–286.** 286–288 **burst 3**: dive between the numerals to 3 cm above the print.
- **AIR** Nothing moves between the two snaps; that is the trick. On 268 and 272 the giant wings open 20° and close.
- **LENS** Closed 260–286. **BALL** Stopped 262–286.

*The hive is one animal. No — it is a number. It was always both.*

## 9. The whole machine, then landing — beats 288–320 (2:24–2:40)

*Effect: every layer at once, quietly, as the song thins.*

- **CAM** 288–304 the longest single move: a rising spiral, half a turn, from 3 cm out to 55 cm. 304–312 sink to bee A. 312–320 1.8 cm above her shoulders, a quarter turn — closing the circle from beat 0.
- **GROUND** 288–304 Comb on the caps (TICK), scroller on the equator: `GREETINGS TO DAYS 01-27 *`, BAR sweeping. 304–312 all dissolves; TICK stops on 312. Then everyone held: antennae and breathing only.
- **AIR** 288–304 Gyroscope rings inside (250 bees) and a Sunflower shell outside at 26 cm (250), PULSE. 304–312 they land in spiral order, 62 per beat — each beat a ring of touchdowns travelling from pole to pole.
- **TIME** Three clocks: ground 1, rings 1/2, shell 1/4. **BALL** ×1.

*Everything it can do, humming. Then dusk.*

## 10. CODEVEMBER 2026 — beats 320–360 (2:40–3:00) — finale

**Station S3:** 85 cm from the centre, equator plane, square on to "HIVE-28".

- **CAM** On 320 bee A takes off: chase her 4 beats, let her go, keep backing off; stop at S3 on 328. **HOLD 328–360**, zoom 5 %.
- **AIR** Fourteen glyphs, one every 2 beats, **28 beats for day 28**: C 324 · O 326 · D 328 · E 330 · V 332 · E 334 · M 336 · B 338 · E 340 · R 342 · 2 344 · 0 346 · 2 348 · 6 350. On its beat a puff of about 70 bees lifts off the ball beneath its slot and settles in 2 beats. "CODEVEMBER" arcs above the ball, "2026" below. A quiet third anamorphic: each bee ±15 cm in depth along its ray from S3. PULSE on every standing letter. On 352 one last BAR runs left to right through all the letters.
- **GROUND** The ball empties letter by letter and shows "HIVE-28" between the two lines; the last 30 walkers close one Comb cell round the print.
- **TIME** 352–360 both clocks slow from 1 to 0; wingbeats become single strokes, then stop. **Frozen exactly on 360** with the last sound. The frame stays.
- **LENS** Closed from 324.

*A signature, and a held breath.*

---

## Summary

| Beats | Time | Part | Effect | Reveal / figure |
|---|---|---|---|---|
| 0–32 | 0:00–0:16 | 0 Cold open | shoulders close-up | flyers hidden |
| 32–64 | 0:16–0:32 | 1 Crowds | two slow scans | chaos bending |
| 64–96 | 0:32–0:48 | 2 Comb | honeycomb, lids, copper bar | reveal 1, hold 88–96 |
| 96–128 | 0:48–1:04 | 3 Scroller and vectors | bee scroller, wireframe solids | — |
| 128–160 | 1:04–1:20 | 4 Tunnel | torus tunnel, plasma, two clocks, burst 1 | — |
| 160–192 | 1:20–1:36 | 5 Sunflower, Gyroscope | nested spirals, three rings | reveal 2, hold 168–184 |
| 192–224 | 1:36–1:52 | 6 Seven cells | anamorphic 1 | reveal 3, hold 208–220 |
| 224–256 | 1:52–2:08 | 7 Megaburst | four figures, gate, freeze, burst 2 | — |
| 256–288 | 2:08–2:24 | 8 Two pictures | two-view anamorphic, burst 3 | reveal 4, holds 264–274 and 280–286 |
| 288–320 | 2:24–2:40 | 9 Whole machine, landing | all layers, three clocks | — |
| 320–360 | 2:40–3:00 | 10 Title | letters on the beat, slow to zero | reveal 5, hold 328–360 |

Assumed, to check: the song peaks around 1:50–2:10 (if not, slide part 7 to the peak); a bee is about 1.2 cm long (Comb and scroller counts depend on it).
