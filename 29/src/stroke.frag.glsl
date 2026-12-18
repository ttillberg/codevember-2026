// The mark of a loaded flat brush on a woven canvas.
//
// Read off the 1899 canvas up close: no stroke has an outline. Paint is thick where the brush lands and
// thins toward where it lifts and toward its sides, and where it is thin it only catches the tops of the
// threads, so every edge breaks up into the weave. The bristles leave tracks along the stroke, each with
// its own share of the two or three colours that were on the brush. Where the paint is thick it stands
// up, with a ridge pushed out along its sides, and the light of the room catches it from the upper left.
//
// The weave is not on the screen and not on the stroke: it is his canvas, projected into the garden from
// where he stood. From there it is a canvas. Walk in and it stays on the things.
//
// Oil covers: no blending. The edge is cut with alpha to coverage and the depth is written.

uniform sampler2D uNoise;   // 64 px of white noise, bilinear, repeating: all the randomness in a stroke
uniform float uThreads;     // threads across the canvas
uniform float uSmudge;      // how wet the paint under a stroke still was: 0 every mark apart, 1 all of it worked together
uniform float uLumpAmount; // ?debug: how much of the paint has lumps on it, 0 none … 1 all of it
uniform float uTrace;       // ?debug: 0 the paint, 1 each mark in a flat colour of its own, 2 only the line the brush ran, 3 a colour per thing, 4 a colour per kind, 5 the kind as a number (the eyedropper)
uniform float uSolo;        // ?debug: the kind being tuned (−1 none): the rest of the garden grey
uniform vec3 uKindColour[KINDS];

in vec2 vUv;       // −1…1, x along the stroke
in vec3 vCol;
in vec3 vCol2;
in float vSeed;
in float vYear;
in float vLayer;
in vec2 vCanvas;
in float vBent;    // laid along a curve already (stroke.vert.glsl): no more bend here
in float vTip;     // a dab, put on with the tip: round and thick, as a flower or a light
in float vWater;   // a mark of the water: thin and flat, it stands up hardly at all
in vec3 vWorld;
flat in float vGroup;
flat in vec3 vKind;
in float vDepth;

layout(location = 0) out vec4 outColor;
// the thing this paint belongs to, and how far off: for the smudge pass (smudge.ts). Where the frame has no
// second target, it goes nowhere.
layout(location = 1) out vec4 outGroup;

vec3 own(float n) { return 0.3 + 0.7 * fract(sin(vec3(n * 12.9898, n * 78.233, n * 37.719)) * 43758.5453); }

void main() {
  // late, the wrist is all that steers: the stroke bends
  float bend = (fract(vSeed * 57.3) - 0.5) * 1.3 * vYear * (1.0 - vBent);
  float along = vUv.x;
  float across = (vUv.y + bend * (along * along - 0.45)) * (1.0 + abs(bend) * 0.9);
  vec2 s = vec2(vSeed * 37.0, vSeed * 91.0);
  float ground = step(vLayer, 0.5), impasto = max(step(2.5, vLayer), vTip);

  // most of what is shaded is painted over: get out of the corners of the quad before anything is fetched
  if (abs(across) > 1.0 || (impasto > 0.5 && along * along + across * across > 1.0)) discard;

  // the tracks of the bristles run the length of the stroke: stretched noise, a fat octave and a fine one.
  // In a dab they are not straight: the tip is twisted as it is put down, so they turn round the middle,
  // this way or that, more toward the edge.
  float twist = impasto * (1.4 + fract(vSeed * 9.1) * 1.6) * (fract(vSeed * 4.3) < 0.5 ? -1.0 : 1.0) * length(vec2(along, across));
  vec2 tq = mat2(cos(twist), sin(twist), -sin(twist), cos(twist)) * vec2(along, across);
  vec4 fat = texture(uNoise, vec2(tq.y * 0.045 + s.x, tq.x * 0.006 + s.y));
  vec4 fine = texture(uNoise, vec2(tq.y * 0.17 + s.y, tq.x * 0.014 + s.x));
  float bristle = fat.r * 0.6 + fine.r * 0.4;

  // the outline of the mark: full where the brush lands, lifting off bristle by bristle
  float endA = 0.82 + 0.18 * fine.b;
  float endB = 0.74 + 0.26 * fine.a;
  float dEnd = along > 0.0 ? along - endB : -along - endA;
  float dSide = abs(across) - (0.86 + 0.12 * fat.b);
  // a flower or a light is put on with the tip: a blob, not a drag
  float dBlob = length(vec2(along, across)) - (0.70 + 0.30 * fat.a) - 0.1 * sin(atan(across, along) * (3.0 + floor(fract(vSeed * 6.7) * 3.0)) + vSeed * 17.0);
  dEnd = mix(dEnd, dBlob, impasto);
  dSide = mix(dSide, dBlob, impasto);

  // wet into wet: a stroke has no edge, the paint it was laid into comes up through its sides and
  // where it lifts. Nothing is blended (oil covers, and nothing is sorted): the fade is spread over
  // the samples of each pixel, and a little grain hides the steps.
  // late he no longer works the paint together: it is laid on thick and left
  // (how wet is set by eye at the house; early it is less than half that, the pond's marks keep their edges)
  float wet = uSmudge * vKind.y * mix(0.4, 1.0, vYear) * (1.0 - ground) * (1.0 - 0.7 * impasto) * (1.0 - 0.75 * vYear);
  // it fades most where the brush lifts, less where it lands, least across: a thin smear stays a smear
  float softEnd = max(fwidth(dEnd) + 1e-4, wet * (along > 0.0 ? 0.8 : 0.5));
  float softSide = max(fwidth(dSide) + 1e-4, wet * 0.3);
  float body = (1.0 - smoothstep(-softEnd, 0.0, dEnd + softEnd * 0.25)) * (1.0 - smoothstep(-softSide, 0.0, dSide + softSide * 0.25));
  if (body < 0.03) discard;                              // outside the mark: out, before the paint is worked out

  // how much paint is here: a full load that runs out along the stroke and thins to the sides
  float load = 1.0 - 0.5 * smoothstep(-0.2, 0.9, along) * (1.0 - 0.6 * impasto);
  float side = 1.0 - smoothstep(0.45, 1.0, abs(across));
  float paint = (0.30 + 0.70 * bristle) * load * (0.25 + 0.75 * side);
  paint = mix(paint, 0.9, ground * 0.8);                 // the ground is a stain, rubbed in
  paint *= 1.0 + 0.8 * impasto + 0.5 * vYear;            // flowers and lights are laid thick, and so is everything late

  // the weave: a bump where a thread goes over; it fades out where
  // the threads are finer than a pixel
  vec2 w = vCanvas * vec2(uThreads * 0.5, uThreads * 0.5 * 0.806);
  vec2 tw = 0.5 - 0.5 * cos(w * 6.2831853);
  float weave = tw.x * tw.y * 0.8 + 0.12 * tw.y;
  float seen = 1.0 - smoothstep(0.30, 0.80, max(fwidth(w.x), fwidth(w.y)));
  seen *= 1.0 - 0.85 * vYear;                              // late, the paint is too thick for the canvas to show
  weave = mix(0.42, weave, seen);

  // thin paint only catches the tops of the threads; wet paint fills them
  float dry = ((1.0 - weave) * 0.36 * max(0.15, 1.0 - 0.5 * wet) - paint) * 1.2;
  float aa = fwidth(dry) + 1e-4;
  float alpha = body * (1.0 - smoothstep(-aa, aa, dry));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  alpha = clamp(alpha + (grain - 0.5) * 0.3 * step(0.02, alpha) * step(alpha, 0.98), 0.0, 1.0);
  if (alpha < 0.03) discard;

  // the colours on the brush, not mixed: each track of bristles carries its own
  vec3 col = mix(vCol, vCol2, smoothstep(0.50 - 0.2 * wet, 0.66 + 0.2 * wet, mix(fat.g, fat.a * 0.8, impasto)));
  col *= 1.0 + (fine.g - 0.5) * 0.32 * max(0.25, 1.0 - 0.5 * wet);              // lighter and darker tracks
  col = mix(col, col * vec3(0.78, 0.76, 0.98), smoothstep(0.42, 0.12, bristle) * 0.5);   // the troughs go cool and dark

  // relief: the paint itself, the ridge it leaves along its sides, and the threads under it
  float ridge = smoothstep(0.55, 0.85, abs(across)) * (1.0 - smoothstep(0.85, 1.0, abs(across)));
  float height = paint + 0.35 * ridge * load + 0.10 * weave * seen;
  // A dab is not smooth: the paint is pushed up in lumps, pulled into peaks where the tip lifted off, and
  // turned round the middle by the twist of the brush. (Flowers, lights and the dabs round the house.)
  vec2 q = vec2(along, across);
  float lump = texture(uNoise, q * 0.07 + s * 1.3).r * 0.65 + texture(uNoise, q * 0.19 + s.yx).g * 0.35;
  float swirl = sin(atan(across, along) * (2.0 + floor(fract(vSeed * 13.1) * 3.0)) + length(q) * 5.0 + vSeed * 40.0);
  float peak = smoothstep(0.35, 0.0, length(q - vec2(fract(vSeed * 7.7) - 0.5, fract(vSeed * 3.3) - 0.5) * 0.9));
  height += impasto * ((lump - 0.5) * 0.9 + 0.22 * swirl * length(q) + 0.35 * peak);
  // and for the smudge pass, which lights it again after the paint is worked together (smudge.ts): the
  // same relief, with the grooves the bristles leave along the stroke cut deeper
  float relief = height + 0.45 * (bristle - 0.5) * (1.0 - ground) + 0.2 * (fine.r - 0.5);
  // the marks stand up more early, where they are small and many, than late, where the lumps take over:
  // the smudge pass's bump is for the house (0.4), this makes it 1.4 round the pond (both set by eye)
  relief *= mix(3.5, 1.0, smoothstep(0.5, 0.95, vYear));
  relief *= 1.0 - 0.75 * vWater; // (the water is laid thin and flat: its marks were the most bumped of all)
  vec2 slope = vec2(dFdx(height), dFdy(height));
  // (from the upper left: the normal leans against the slope, so a rise toward the light is in shade)
  float lit = clamp(-dot(slope, vec2(-0.55, 0.83)) * mix(4.0, 9.0, impasto), -1.0, 1.0) * (1.0 - 0.65 * vWater);
  col *= 0.90 + 0.16 * paint;                                          // thin paint is darker, the ground shows through
  col += lit * mix(0.07, 0.16, max(impasto, vYear));
  col *= 1.0 + (weave - 0.42) * 0.16 * seen;

  // ?debug, the traces of the brush: what is a mark, where it ran, what it belongs to
  if (uTrace > 0.5) {
    if (uTrace < 1.5) col = own(vSeed) * (0.55 + 0.45 * body);
    else if (uTrace < 2.5) {
      if (abs(across) > 0.16) discard;
      col = own(vSeed);
      alpha = 1.0;
    } else if (uTrace < 3.5) col = own(vGroup + 0.5) * (0.8 + 0.2 * body);
    else if (uTrace < 4.5) col = uKindColour[int(vKind.x)] * (0.75 + 0.25 * body);
    else { outColor = vec4((vKind.x + 1.0) / 255.0, 51.0 / 255.0, 204.0 / 255.0, 1.0); outGroup = vec4(0.0); return; } // the kind, read back under the pointer (debug.ts)
  }
  // the kind being tuned in its paint (or its colour), the rest grey and faint
  if (uSolo > -0.5 && abs(vKind.x - uSolo) > 0.5) col = vec3(dot(col, vec3(0.3, 0.59, 0.11))) * 0.45 + 0.25;
  outColor = vec4(col, alpha);
  // The lumps on top of it all: late the paint stands up in lumps that are not the marks, lying over them
  // where they fall, a few centimetres to a hand across, anchored to the garden so they stay put as you move.
  // Written for the smudge pass, which lights them over the worked paint (smudge.ts).
  // (none round the pond and the willow: they come with the arches, and are all there at the house. So
  // before that the five fetches are not made at all)
  float lumps = 0.0;
  float early = clamp(vKind.z - 1.0, 0.0, 1.0); // (a kind given more than 1: lumps before the late years too)
  if (vYear > 0.6 || early > 0.0) {
    vec3 lw = vWorld * 0.16;
    float ln = (texture(uNoise, lw.xy).r + texture(uNoise, lw.zy + 0.37).g + texture(uNoise, lw.xz + 0.71).b) / 3.0;
    float ln2 = (texture(uNoise, lw.xy * 2.7 + 0.13).a + texture(uNoise, lw.zy * 2.7 + 0.59).r) * 0.5;
    // (how many: where the field rises past a level, lower the more; their height is the smudge pass's)
    float level = mix(0.86, 0.3, clamp(uLumpAmount * vKind.z, 0.0, 1.0));
    lumps = (smoothstep(level, level + 0.28, ln) * 0.8 + (ln2 - 0.5) * 0.35 * min(1.0, uLumpAmount * 2.0)) * max(smoothstep(0.6, 0.95, vYear), early);
  }
  outGroup = vec4(vGroup, vDepth, relief, lumps);
}
