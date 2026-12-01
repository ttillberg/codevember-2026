// One instanced quad per brush stroke. A stroke is a particle stuck to a surface of the garden
// (Meier 1996): it keeps its place, its colour and its seed, so nothing swims when the camera moves.
// What the year does to it happens here: it grows, loses its direction, drifts off its form, or is
// never laid at all.

uniform float uTime;
uniform float uYear;      // added to the year of the place, 0 = 1899, 1 = 1922
uniform float uIn;        // how far in you are: 0 in the room and at the frame, where all of it is 1899
uniform float uAhead;     // the latest year to be seen from where you stand
uniform float uHere;      // the year of the place you stand in (0 in the room): the water is in its colours too
uniform float uStir;      // the wind in the green, 0 … 1 and more: always some, more as you step in (main.ts)
uniform float uStirAmount; // ?debug: how far, as a part of a stroke's length
uniform float uStirSpeed;  // ?debug: how fast
uniform float uStirWave;   // ?debug: 0 each stroke at its own pace, 1 a wave through the garden
uniform float uStirCount;  // ?debug: how many of the strokes stir, 0 … 1
uniform float uScramble;  // stepping in, the wind's wave through everything, as a part of a stroke's length (main.ts): 0 the rest of the time
uniform vec3 uVantage;    // where Monet stood: strokes are sized for the canvas seen from there
uniform float uNear;      // the longest a stroke may be, as a part of its distance from the eye
uniform float uSize;      // ?debug: every stroke this much larger
uniform float uSway;      // ?debug: how much they sway
uniform float uSmudge;    // wet into wet: strokes fade into each other, so they are laid a little larger
uniform mat4 uCanvas;     // his view: the canvas, projected into the garden from where he stood

in vec3 iPos;
in vec3 iTan;             // the stroke's direction along the form
in vec3 iCol;
in vec3 iCol2;            // the second colour on the brush
in vec3 iSize;            // length, width, in metres on a surface 10 m from the vantage point; the year of the place
                          // (negative: the stroke is in the colours of its own canvas, not to be put through `late`)
in vec4 iParams;          // seed, layer (0 ground, 1 colour, 2 detail, 3 highlight), flat (1, or 2: laid for his eye), sway
in vec3 iBend;            // the way the ends of the stroke turn, its length how far (garden.ts, Brush.dab)
in float iGroup;          // the thing it belongs to (garden.ts, GROUP): worked into its own kind (smudge.ts)

out vec2 vUv;
out vec3 vCol;
out vec3 vCol2;
out float vSeed;
out float vYear;
out float vLayer;
out vec2 vCanvas;         // where on his canvas this bit of paint is, −1…1
out float vBent;          // 1 for a stroke laid along a curve
out float vTip;           // 1 for a dab
out float vWater;         // 1 for a mark of the water itself (not a pad, not a flower): laid flat
out vec3 vWorld;          // where the paint is in the garden: for the lumps that lie on top of it all
flat out float vGroup;
out float vDepth;         // metres from the eye, along the view

float hash(float n) { return fract(sin(n) * 43758.5453123); }

// The year of a stroke: that of its place (garden.ts: the further in, the later).
// From the room it is 1899 everywhere, because that is the canvas on the wall: the years come as you go in.
// And no place is seen more than five years ahead of where you stand: what is far off is later, a little.
float yearAt(float place) { return clamp(uYear + min(uIn * place, uAhead), 0.0, 1.0); }

// What he painted, late: picked by the label on the tube and by its place on the palette, not by eye.
// He still knows what he is painting, so each thing keeps its own few tubes and the picture keeps its
// masses: the bridge goes to the reds, the leaves to dull green, ochre and orange. Light things stay
// lighter than dark ones. What goes is the match between a colour and the thing.
// Not before 1912: until then the strokes only grow and loosen. In 1914 he writes that his reds look muddy.
vec3 late(vec3 c, float t, float seed) {
  if (t <= 0.5) return c;
  const vec3 viridian = vec3(0.10, 0.27, 0.15), madder = vec3(0.44, 0.10, 0.10), vermilion = vec3(0.72, 0.22, 0.10);
  const vec3 orange = vec3(0.84, 0.46, 0.13), ochre = vec3(0.60, 0.52, 0.16), cobalt = vec3(0.16, 0.26, 0.44);
  float l = dot(c, vec3(0.30, 0.59, 0.11));
  float k = hash(seed * 7.13 + 1.7);
  float green = smoothstep(0.0, 0.08, c.g - max(c.r, c.b));
  float blue = smoothstep(0.0, 0.10, c.b - c.r) * (1.0 - green);
  vec3 leaf = k < 0.48 ? viridian : k < 0.74 ? ochre : k < 0.92 ? orange : madder;
  vec3 cool = k < 0.50 ? madder : k < 0.86 ? vermilion : cobalt;        // the bridge, the lilac of the pads
  vec3 rest = k < 0.40 ? orange : k < 0.72 ? vermilion : k < 0.90 ? ochre : madder;
  vec3 tube = mix(mix(rest, leaf, green), cool, blue);
  tube *= 0.38 + 1.0 * l;
  // what is light and warm (gravel, a rendered wall, the sky) is laid with white in it: yellow, not red
  const vec3 naples = vec3(0.93, 0.80, 0.50), flesh = vec3(0.92, 0.66, 0.52);
  vec3 pale = (k < 0.6 ? naples : k < 0.85 ? flesh : orange) * (0.45 + 0.7 * l);
  tube = mix(tube, pale, smoothstep(0.5, 0.7, l) * (1.0 - green) * (1.0 - blue));
  return mix(c, tube, smoothstep(0.5, 0.97, t));
}

/** How much of a mark on the water holds the leaves rather than the sky: green in his water of 1899, the green
 * one of the four of the Nymphéas once it is in their colours (see nympheas, and where it is mixed in). */
float leafInWater(float seed, float t) {
  float green = smoothstep(0.0, 0.06, iCol.g - max(iCol.r, iCol.b));
  float tw = max(t, uHere);
  float w = smoothstep(0.13, 0.3, tw) * (1.0 - smoothstep(0.45, 0.6, tw));
  return mix(green, step(hash(seed * 5.7 + 1.3), 0.3), w);
}

vec3 nympheas(vec3 c, float seed) {
  // each stroke a different one of the four, as he laid them side by side: green, blue, lilac, a white
  const vec3 deep = vec3(0.13, 0.17, 0.38), blue = vec3(0.32, 0.42, 0.7), violet = vec3(0.38, 0.32, 0.58), lilac = vec3(0.62, 0.55, 0.8);
  const vec3 sea = vec3(0.2, 0.38, 0.3), green = vec3(0.45, 0.62, 0.42), white = vec3(0.9, 0.88, 0.93);
  float l = dot(c, vec3(0.30, 0.59, 0.11));
  float k = hash(seed * 5.7 + 1.3), m = hash(seed * 2.3 + 4.1);
  vec3 w = k < 0.3 ? mix(sea, green, clamp(l * 1.6 + m * 0.3, 0.0, 1.0))
         : k < 0.58 ? mix(deep, blue, clamp(l * 1.8 + m * 0.3, 0.0, 1.0))
         : k < 0.84 ? mix(violet, lilac, clamp(l * 1.5 + m * 0.3, 0.0, 1.0))
         : mix(lilac, white, 0.55 + 0.45 * m);
  return mix(w, c, 0.15);
}

void main() {
  float seed = iParams.x;
  float layer = iParams.y;
  float flatK = iParams.z;
  float sway = abs(iParams.w);
  float tip = step(iParams.w, -1e-6);                  // a dab, put on with the tip (garden.ts, Brush.dabbing)
  float h1 = hash(seed * 91.7 + 0.3);
  float h2 = hash(seed * 17.3 + 3.1);
  float h3 = hash(seed * 53.9 + 7.7);
  float h4 = hash(seed * 29.1 + 5.3);

  float t = yearAt(abs(iSize.z));

  // Meier's "skip": the highlights are the first he stops laying, then the detail, then half the colour
  float keep = layer > 2.5 ? 1.0 - smoothstep(0.10, 0.50, t)
             : layer > 1.5 ? 1.0 - 0.85 * smoothstep(0.25, 0.80, t)
             : layer > 0.5 ? 1.0 - 0.55 * smoothstep(0.45, 1.00, t)
             : 1.0;

  vec3 p = iPos;
  vec3 T = normalize(iTan);
  vec3 V = normalize(cameraPosition - p);
  vec3 N = flatK > 0.5 ? vec3(0.0, 1.0, 0.0) : V;   // a flat stroke lies on the water, the others face the eye
  vec3 A = cross(N, T);
  A = length(A) < 1e-3 ? vec3(1.0, 0.0, 0.0) : normalize(A);
  if (flatK < 0.5) T = normalize(cross(A, N));       // keep the quad square to the eye

  // direction: about ±15° off the form at first (Meier: −10…+20), any way at all at the end.
  // A stroke lying on the water is seen edge on: a small turn there is a big one on the canvas.
  // (most of it in the last years: the willows of 1918 still hang, the arches of 1922 are any way up)
  float t3 = t * t * t;
  float bent = step(1e-4, dot(iBend, iBend));
  // a stroke that follows a curve keeps closer to its form: the turn is in the curve
  float ang = (h1 - 0.5) * mix(0.52, 1.6, t3 * t3) * mix(1.0, 0.25 + 0.75 * t, min(flatK, 1.0)) * (1.0 - 0.6 * bent);
  if (iSize.z < 0.0) ang *= 0.35; // a mark of a late canvas already runs the way his do there (garden.ts, fromCanvas)
  vec3 T2 = cos(ang) * T + sin(ang) * A;
  vec3 A2 = -sin(ang) * T + cos(ang) * A;

  // size: sized for the canvas, so it grows with the distance from where he stood, and with the year
  // (up to 16 m: beyond that nothing is on his canvas, and the way to the house is not sized by it)
  float canvas = clamp(distance(p, uVantage) / 10.0, 0.25, 1.6);
  vec2 grow = mix(vec2(1.0), vec2(2.7, 2.3), smoothstep(0.0, 1.0, t));
  // (how wet is set by eye at the house; early it is less than half that: the pond's marks keep their edges)
  float wetness = uSmudge * mix(0.4, 1.0, t);
  vec2 size = iSize.xy * canvas * (0.75 + 0.5 * h2) * grow * (1.0 + (layer > 0.5 ? 0.32 : 0.0) * wetness) * uSize;
  if (tip > 0.5) size = vec2(1.0, 0.85) * 0.5 * (size.x + size.y); // a dab is about as long as it is wide
  // Close to, a stroke is no longer than a third of the way to it: up against a canvas the picture comes
  // apart into its marks, with the ground between them. (Not what lies flat, not the ground itself.)
  if (flatK < 0.5) size *= min(1.0, uNear * distance(cameraPosition, p) / max(size.x, 1e-4));

  // the form goes: strokes drift off the thing they describe
  vec3 drift = vec3(h2 - 0.5, (h4 - 0.5) * 0.6, h3 - 0.5) * t * t * t * t * 0.5 * canvas;
  if (flatK > 0.5) drift.y = 0.0;
  if (layer < 0.5) drift = vec3(0.0);                // the ground is a stain: it stays under what was laid on it
  p += drift;
  // (on the water the sky in it lies nearly still: only what holds the leaves sways)
  float still = iGroup > 2.5 && iGroup < 3.5 ? mix(0.08, 1.0, leafInWater(seed, t)) : 1.0;
  p += T * sin(uTime * 0.7 + seed * 6.2831) * sway * uSway * still;
  // The wind in the green, a wave going through it (?debug: Step in, set by eye). Each thing its own way: the
  // leaves of the trees along their strokes, the grass and the reeds over with the wind, the willow's ropes
  // swinging across, more than the rest; of the bushes and heads only the green; the rose arches and the green
  // of the borders and beds round them gently; the water and the pads on it
  // only over its face, never up and down. The bridge, the house, the flowers, the roses, the sky: still.
  // Stepping in it blows a little harder.
  float onWater = iGroup > 2.5 && iGroup < 3.5 || iGroup > 16.5 && iGroup < 17.5 ? 1.0 : 0.0; // the water, the pads
  float greenish = smoothstep(-0.02, 0.06, iCol.g - max(iCol.r, iCol.b));
  float leaf = iGroup < 1.5 ? 1.0                                        // the trees round the pond
             : iGroup < 2.5 ? 0.8                                        // the banks: grass and reeds
             : iGroup < 3.5 ? 0.7 * still                                // the water: what holds the leaves, not the sky
             : iGroup > 16.5 && iGroup < 17.5 ? 0.3                      // the pads
             : iGroup > 4.5 && iGroup < 5.5 ? 1.3                        // the willows
             : iGroup > 5.5 && iGroup < 6.5 ? 0.35 * greenish             // the way: the green of its borders
             : iGroup > 6.5 && iGroup < 7.5 ? 0.2                        // the rose arches, roses and leaves: gently
             : iGroup > 9.5 && iGroup < 10.5 ? 0.25 * greenish           // the rose beds: their green, gently
             : iGroup > 99.5 ? 0.8 * greenish : 0.0;                     // a head: only if green
  if (uStir > 0.0 && leaf > 0.0 && hash(seed * 71.1 + 3.3) < uStirCount) {
    float across = iGroup > 4.5 && iGroup < 5.5 ? 0.8 : iGroup > 1.5 && iGroup < 2.5 ? 0.6 : iGroup > 6.5 && iGroup < 7.5 ? 0.15 : 0.3; // how much with the wind, not along itself (the arches: along their arcs)
    vec3 wind = normalize(vec3(1.0, 0.0, 0.4));
    float ph = mix(seed * 37.0, dot(p.xz, vec2(0.9, 0.6)) * 1.5, uStirWave), ph2 = mix(seed * 53.0, dot(p.xz, vec2(-0.5, 0.8)) * 1.5, uStirWave);
    vec3 way = normalize(mix(T, wind, across));
    way = normalize(mix(way, vec3(way.x, 0.0, way.z) + wind * 1e-3, onWater)); // (on the water: over its face only)
    p += (way * sin(uTime * 2.6 * uStirSpeed + ph) + vec3(0.0, 0.5 * (1.0 - across) * (1.0 - onWater), 0.0) * sin(uTime * 2.1 * uStirSpeed + ph2)) * size.x * uStirAmount * uStir * leaf;
  }

  // Stepping in, the same wave as the wind goes through everything, not only the green: from nothing to strong
  // while the eye moves from his to yours, and back to nothing as it settles (main.ts, wind.scramble).
  if (uScramble > 0.0) {
    vec3 gust = normalize(vec3(1.0, 0.0, 0.4));
    float ph = mix(seed * 37.0, dot(p.xz, vec2(0.9, 0.6)) * 1.5, uStirWave), ph2 = mix(seed * 53.0, dot(p.xz, vec2(-0.5, 0.8)) * 1.5, uStirWave);
    vec3 way = normalize(mix(T, gust, 0.3));
    way = normalize(mix(way, vec3(way.x, 0.0, way.z) + gust * 1e-3, onWater)); // (the water still only over its face)
    p += (way * sin(uTime * 2.6 * uStirSpeed + ph) + vec3(0.0, 0.5 * (1.0 - onWater), 0.0) * sin(uTime * 2.1 * uStirSpeed + ph2)) * size.x * uScramble;
  }

  // the mark fades out short of its quad (see the fragment shader: wet, softEnd, softSide): do not send
  // the part of it where there is no paint. Late the stroke bends, and needs its whole width.
  // (a ground stroke does not fade, and a blob is cut to its circle in the fragment shader)
  float wet = layer > 0.5 && layer < 2.5 ? wetness * (1.0 - 0.75 * t) : 0.0;
  vec2 lo = -vec2(1.0 - 0.125 * wet, t > 0.0 ? 1.0 : 0.98 - 0.075 * wet);
  vec2 hi = vec2(1.0 - 0.2 * wet, -lo.y);
  vec2 uv = mix(lo, hi, position.xy * 0.5 + 0.5);

  // Along a curve. The stroke is a curve in space, in the plane of its run and its bend; drawn facing the
  // eye, it shows as much of the bend as lies across it (none edge on). Some bow, some are an S.
  float h5 = hash(seed * 71.3 + 2.9);
  float sk = (h5 - 0.5) * 1.6 * bent;                // −0.8…0.8: how much of an S
  float seen = dot(A2, iBend);
  float x = uv.x;
  // and on top of it the wrist: a wobble, under one wave to a wave and a half along the stroke
  float h6 = hash(seed * 43.7 + 8.1);
  float wf = 3.14159 * (0.75 + 0.75 * h6), wp = 6.2831 * h2;
  float wob = 0.09 * length(iBend);
  float bow = seen * (0.38 * (1.0 - abs(sk)) * x * x + 0.3 * sk * sin(3.14159 * x)) + wob * sin(wf * x + wp) * sign(seen + 1e-4) * min(1.0, abs(seen) * 4.0);
  float slope = seen * (0.76 * (1.0 - abs(sk)) * x + 0.3 * sk * 3.14159 * cos(3.14159 * x)) + wob * wf * cos(wf * x + wp) * sign(seen + 1e-4) * min(1.0, abs(seen) * 4.0);
  vec3 across = normalize(A2 - T2 * slope);
  vec3 world = p + (T2 * x + A2 * bow) * size.x * 0.5 + across * uv.y * size.y * 0.5;
  // Laid on the water for his eye: drawn out along his line of sight as far as the water is foreshortened
  // from where he stood, so that on his canvas it is a short upright dab. Seen from anywhere else it is laid
  // again for yours: drawn in along his line of sight and out along yours, turned with it. From where he
  // stood nothing changes; from the bank the water no longer streaks toward a point that is not you.
  // And the nearer you are than he was, the smaller (not the ground under it: that would open holes).
  if (flatK > 1.5) {
    vec2 o = world.xz - p.xz;
    vec2 dv = uVantage.xz - p.xz, dc = cameraPosition.xz - p.xz;
    float lv = max(length(dv), 1e-3), lc = max(length(dc), 1e-3);
    dv /= lv;
    dc /= lc;
    float fv = lv / max(uVantage.y - p.y, 0.2), fc = lc / max(cameraPosition.y - p.y, 0.2);
    float a = dot(o, dv);
    vec2 side = o - a * dv;
    float cs = dot(dv, dc), sn = dv.x * dc.y - dv.y * dc.x;
    side = vec2(cs * side.x - sn * side.y, sn * side.x + cs * side.y);
    float lod = layer > 0.5 ? clamp(lc / lv, 0.4, 1.0) : 1.0;
    world.xz = p.xz + (dc * a * clamp(fc / fv, 0.08, 4.0) + side) * lod;
  }
  vec4 viewPos = viewMatrix * vec4(world, 1.0);
  vWorld = world;
  vDepth = -viewPos.z;
  vGroup = iGroup;
  vec4 clip = projectionMatrix * viewPos;
  clip.z -= layer * 0.0004 * clip.w;                 // later layers go on top of earlier ones
  // Strokes lying on the water are all at one height: which is on top was left to rounding, and as they
  // sway, or you move, it changed from frame to frame (the water flickered). Each now has a place of its
  // own in the order, by its seed, inside its layer.
  if (flatK > 0.5) clip.z -= hash(seed * 13.7 + 2.3) * 0.0003 * clip.w;
  if (h3 > keep) clip = vec4(2.0, 2.0, 2.0, 1.0);    // never laid

  // no two loads of the brush are the same: a little lighter or darker, a little off in hue
  float value = 1.0 + (h4 - 0.5) * 0.16 / (1.0 + 0.5 * wetness);
  vec3 hue = (vec3(h1, h2, h3) - 0.5) * 0.07 / (1.0 + wetness);     // worked together, the loads even out
  // (a stroke with its year given negative is already in the colours of its own late canvas)
  vCol = iSize.z < 0.0 ? iCol * value + hue : late(iCol * value + hue, t, seed);
  vCol2 = iSize.z < 0.0 ? iCol2 * value - hue : late(iCol2 * value - hue, t, seed + 0.37);
  // The water of the Nymphéas, 1903–08 (the Art Institute's of 1906): the sky in it, deep blue and lilac and a
  // pale pink, not the trees. It comes over the years the water was painted, and goes again to the tubes.
  // The whole pond, not only its far end: once you are out among those years (down the left bank, by the
  // bridge) all of the water you see is in them, and at his bank it is his water of 1899 again. (The pads
  // keep the pale smears of 1899 on it: so they read as pads on the blue, not as more green in it.)
  float tw = max(t, uHere);
  float w = flatK > 2.5 ? smoothstep(0.13, 0.3, tw) * (1.0 - smoothstep(0.45, 0.6, tw)) : 0.0;
  if (w > 0.0) {
    vCol = mix(vCol, nympheas(vCol, seed), w);
    vCol2 = mix(vCol2, nympheas(vCol2, seed), w); // (of the same one of the four: a mark holds the sky or the leaves, so it lies still or moves)
  }
  vec4 cv = uCanvas * vec4(world, 1.0);
  vCanvas = cv.xy / max(abs(cv.w), 1e-3);
  vLayer = layer;
  vUv = uv;
  vSeed = seed;
  vYear = t;
  vBent = bent;
  vTip = tip;
  vWater = step(2.5, flatK);
  gl_Position = clip;
}
