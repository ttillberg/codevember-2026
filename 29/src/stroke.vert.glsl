// One instanced quad per brush stroke. A stroke is a particle stuck to a surface of the garden
// (Meier 1996): it keeps its place, its colour and its seed, so nothing swims when the camera moves.
// What the year does to it happens here: it grows, loses its direction, drifts off its form, or is
// never laid at all.

uniform float uTime;
uniform float uYear;      // added to the year of the place, 0 = 1899, 1 = 1922
uniform float uIn;        // how far in you are: 0 in the room and at the frame, where all of it is 1899
uniform float uAhead;     // the latest year to be seen from where you stand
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
// each kind of thing tuned on its own (kinds.ts): its marks' length, width, curl, wetness; the wind's take
// on it, how fast, the sway, how much across; on the water, only its green in the wind, its lumps
uniform vec4 uKA[KINDS];
uniform vec4 uKB[KINDS];
uniform vec4 uKC[KINDS];
uniform vec4 uKD[KINDS];  // ?debug, each kind's colour: hue turned (in turns), saturation ×, value ×; hidden (1)
// each kind's mix (kinds.ts, MixLayer): a row a kind, three texels a layer: colour and amount; share,
// gradient, height, angle; length ×, width ×
uniform sampler2D uMix;
uniform vec4 uKS[KINDS];  // the smudge pass's (smudge.ts); its w here: how much a mark on the water reflects
// the frame before (smudge.ts, keep), for the water to reflect: its colour, its things and distances, where the
// camera was; uReflect 0 when there is none of the garden to take (the room, his easel)
uniform float uReflect;
uniform sampler2D uLastColor;
uniform sampler2D uLastGroup;
uniform mat4 uLastView;
uniform mat4 uLastProjection;
uniform sampler2D uKindOf;  // the kind of each group, in its red (kinds.ts)

in vec3 iPos;
in vec3 iTan;             // the stroke's direction along the form
in vec3 iCol;
in vec3 iCol2;            // the second colour on the brush
in vec3 iSize;            // length, width, in metres on a surface 10 m from the vantage point; the year of the place
                          // (negative: the stroke is in the colours of its own canvas, not to be put through `late`)
in vec4 iParams;          // seed, layer (0 ground, 1 colour, 2 detail, 3 highlight), flat (1, or 2: laid for his eye), sway
in vec3 iBend;            // the way the ends of the stroke turn, its length how far (garden.ts, Brush.dab)
in float iGroup;          // the thing it belongs to (garden.ts, GROUP), and its kind: group + 8192 × kind (strokes.ts)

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
flat out vec3 vKind;       // its kind, how wet, how lumpy (kinds.ts)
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

/** How much of a mark on the water holds the leaves rather than the sky: the green in it. */
float leafInWater(float seed, float t) {
  return smoothstep(0.0, 0.06, iCol.g - max(iCol.r, iCol.b));
}

// What the water holds at p: the eye's ray turned up off the water, followed out until it is behind what the
// frame before shows there (not the water itself), and that is what it sees. Where it leaves the frame it finds
// nothing: the mark keeps its own colour (found 0). A trick of the screen, not a mirror: what is not in the
// frame is not in the water.
#define REFLECT_BLUR 2.0 // (in halvings of the frame kept, itself half the screen)
vec3 reflection(vec3 p, out float found) {
  vec3 d = p - cameraPosition;
  d.y = -d.y;
  d = normalize(d);
  float t = 0.4;
  found = 0.0;
  vec2 seen = vec2(-1.0); // the last place in the frame the ray was over
  for (int i = 0; i < 10; i++) { // (out to some 20 m, a bigger step each time)
    vec3 q = p + d * t;
    vec4 v = uLastView * vec4(q, 1.0);
    vec4 c = uLastProjection * v;
    if (c.w <= 0.0) break;
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    seen = uv;
    vec4 g = textureLod(uLastGroup, uv, 0.0);
    float behind = -v.z - g.y; // how far the ray is behind what the frame shows there
    // the sky behind it all (no paint there), out past the near things; or a thing the ray has gone behind
    bool sky = g.x < 0.5 && t > 3.0;
    bool thing = g.x > 0.5 && behind > 0.0 && behind < 0.3 + 0.3 * t;
    if (thing) {
      int k = int(texelFetch(uKindOf, ivec2(min(int(g.x + 0.5), 4095), 0), 0).r * 255.0 + 0.5);
      thing = uKC[k].x < 0.5; // (not the water, nor what lies on it)
    }
    if (sky || thing) { found = 1.0; return textureLod(uLastColor, uv, REFLECT_BLUR).rgb; }
    t *= 1.55;
  }
  // out of the frame before it found anything: what it was over last, so that a mark does not jump from
  // what it holds to its own colour as the ray crosses the edge
  if (seen.x >= 0.0) { found = 1.0; return textureLod(uLastColor, seen, REFLECT_BLUR).rgb; }
  return vec3(0.0);
}

// a colour turned round the hue circle by k.x (in turns), its saturation × k.y, its value × k.z
vec3 shade(vec3 c, vec3 k) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  vec3 hsv = vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
  hsv = vec3(fract(hsv.x + k.x), clamp(hsv.y * k.y, 0.0, 1.0), hsv.z * k.z);
  vec3 r = clamp(abs(mod(hsv.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return hsv.z * mix(vec3(1.0), r, hsv.y);
}

void main() {
  float kindF = floor(iGroup / 8192.0), group = iGroup - kindF * 8192.0;
  int kind = int(kindF);
  vec4 kA = uKA[kind], kB = uKB[kind], kC = uKC[kind], kD = uKD[kind];
  if (kD.w > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // ?debug: the kind hidden, off the screen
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
  // The kind's mix: which of its layers this mark is in, if any. Each layer takes its share of the marks in
  // turn, fewer where its gradient (low or high up) or its angle (lying or standing) leaves it out.
  float draw = hash(seed * 3.1 + 7.7), taken = 0.0;
  int layerIx = -1;
  for (int j = 0; j < 3; j++) {
    vec4 m = texelFetch(uMix, ivec2(j * 3 + 1, kind), 0);
    if (m.x <= 0.0) continue;
    float high = smoothstep(0.0, max(m.z, 1e-3), p.y), upright = abs(T.y);
    float where = m.y < 0.0 ? mix(1.0, 1.0 - high, -m.y) : mix(1.0, high, m.y);
    float way = m.w < 0.0 ? mix(1.0, 1.0 - upright, -m.w) : mix(1.0, upright, m.w);
    taken += m.x * where * way;
    if (layerIx < 0 && draw < taken) layerIx = j;
  }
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
  float wetness = uSmudge * mix(0.4, 1.0, t) * kA.w;
  vec2 size = iSize.xy * kA.xy * canvas * (0.75 + 0.5 * h2) * grow * (1.0 + (layer > 0.5 ? 0.32 : 0.0) * wetness) * uSize;
  if (layerIx >= 0) size *= texelFetch(uMix, ivec2(layerIx * 3 + 2, kind), 0).xy;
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
  // (the water and the east water: kinds 2 and 13, kinds.ts)
  float still = abs(kindF - 2.0) < 0.5 || abs(kindF - 13.0) < 0.5 ? mix(0.08, 1.0, leafInWater(seed, t)) : 1.0;
  p += T * sin(uTime * 0.7 + seed * 6.2831) * sway * uSway * kB.z * still;
  // The wind in the green, a wave going through it (?debug: Step in, set by eye). Each thing its own way: the
  // leaves of the trees along their strokes, the grass and the reeds over with the wind, the willow's ropes
  // swinging across, more than the rest; of the bushes and heads only the green; the rose arches and the green
  // of the borders and beds round them gently; the water and the pads on it
  // only over its face, never up and down. The bridge, the house, the flowers, the roses, the sky: still.
  // Stepping in it blows a little harder.
  float onWater = kC.x; // the water, the pads
  float greenish = smoothstep(-0.02, 0.06, iCol.g - max(iCol.r, iCol.b));
  // (the water: what holds the leaves, not the sky; a kind that is green and else: only its green)
  float leaf = kB.x * mix(1.0, greenish, kC.y) * still;
  if (uStir > 0.0 && leaf > 0.0 && hash(seed * 71.1 + 3.3) < uStirCount) {
    float across = kB.w; // how much with the wind, not along itself (the arches: along their arcs)
    vec3 wind = normalize(vec3(1.0, 0.0, 0.4));
    float ph = mix(seed * 37.0, dot(p.xz, vec2(0.9, 0.6)) * 1.5, uStirWave), ph2 = mix(seed * 53.0, dot(p.xz, vec2(-0.5, 0.8)) * 1.5, uStirWave);
    vec3 way = normalize(mix(T, wind, across));
    way = normalize(mix(way, vec3(way.x, 0.0, way.z) + wind * 1e-3, onWater)); // (on the water: over its face only)
    float speed = uStirSpeed * kB.y;
    p += (way * sin(uTime * 2.6 * speed + ph) + vec3(0.0, 0.5 * (1.0 - across) * (1.0 - onWater), 0.0) * sin(uTime * 2.1 * speed + ph2)) * size.x * uStirAmount * uStir * leaf;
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
  float seen = dot(A2, iBend) * kA.z;
  float x = uv.x;
  // and on top of it the wrist: a wobble, under one wave to a wave and a half along the stroke
  float h6 = hash(seed * 43.7 + 8.1);
  float wf = 3.14159 * (0.75 + 0.75 * h6), wp = 6.2831 * h2;
  float wob = 0.09 * length(iBend) * kA.z;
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
    // how foreshortened the water is, for him and for you: the way to it over the height (from above, 1: seen
    // as it lies; the way along the ground over the height went to nothing there, and the marks with it)
    float hv = max(uVantage.y - p.y, 0.2), hc = max(cameraPosition.y - p.y, 0.2);
    float fv = length(vec2(lv, hv)) / hv, fc = length(vec2(lc, hc)) / hc;
    float a = dot(o, dv);
    vec2 side = o - a * dv;
    float cs = dot(dv, dc), sn = dv.x * dc.y - dv.y * dc.x;
    side = vec2(cs * side.x - sn * side.y, sn * side.x + cs * side.y);
    // (only on his pond: the east of it, 30 m and more from him, is nothing of his canvas, and would be all slivers)
    float lod = layer > 0.5 ? mix(clamp(lc / lv, 0.4, 1.0), 1.0, smoothstep(12.0, 18.0, lv)) : 1.0;
    // (as much of it as the kind takes: kinds.ts, relay)
    world.xz = mix(world.xz, p.xz + (dc * a * clamp(fc / fv, 0.08, 4.0) + side) * lod, kC.w);
    // and never thinner than a few pixels: his marks on the water are a few centimetres, and from high up they
    // were less than a pixel, their soft edges all there was of them, and his pond went bare. (Not from where he
    // stood, nor near it: there they are as he laid them.)
    float need = 0.0045 * distance(cameraPosition, p) * smoothstep(0.5, 3.0, distance(cameraPosition, uVantage));
    world.xz = p.xz + (world.xz - p.xz) * max(1.0, need / max(size.y, 1e-4));
  }
  vec4 viewPos = viewMatrix * vec4(world, 1.0);
  vWorld = world;
  vDepth = -viewPos.z;
  vGroup = group;
  vKind = vec3(kindF, kA.w, kC.z);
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
  // ?debug: the kind's colour turned, washed out or deepened, lighter or darker
  if (kD.x != 0.0 || kD.y != 1.0 || kD.z != 1.0) {
    vCol = shade(vCol, kD.xyz);
    vCol2 = shade(vCol2, kD.xyz);
  }
  // a mark of a layer of the mix: in its colour, with the load of the brush as it came (lighter, darker, off)
  if (layerIx >= 0) {
    vec4 m = texelFetch(uMix, ivec2(layerIx * 3, kind), 0);
    vCol = mix(vCol, m.rgb * value + hue, m.w);
    vCol2 = mix(vCol2, m.rgb * value * 0.85 - hue, m.w);
  }
  // a mark of the water: what it reflects, a little darker (the water takes some of the light). Over its mix:
  // the water is what it holds, its own colours only under it
  float reflects = uKS[kind].w * uReflect;
  if (reflects > 0.0 && flatK > 2.5) {
    float found;
    vec3 r = reflection(p, found);
    vCol = mix(vCol, r * 0.85 * value + hue, reflects * found);
    vCol2 = mix(vCol2, r * 0.72 * value - hue, reflects * found);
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
