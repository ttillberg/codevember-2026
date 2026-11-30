// A gallery, lit the way galleries are: one big laylight in the ceiling and nothing else.
//
// Nothing is baked and there are no lamps. The room is a box, so its light can be written down: the
// laylight, the ceiling round it and the floor are rectangles, and what a rectangle sends to a point is a
// closed formula (Lambert 1760; the horizon handled as for a sphere of the same size, Heitz 2016). The
// walls take what is left of the hemisphere. Each surface gives back its average, found once on the CPU.
// Gloss looks the room up the same way: a ray against the box.

uniform int uKind;          // 0 the shell, 1 skirting, 2 the frame, 3 the canvas, 4 the label, 5 the bench
uniform vec3 uRoomMin;
uniform vec3 uRoomMax;
uniform vec3 uSkyC;         // the laylight, in the ceiling
uniform vec2 uSkyHalf;
uniform vec3 uSkyL;         // what it sends, and what the surfaces send back on average
uniform vec3 uCeilL;
uniform vec3 uFloorL;
uniform vec3 uWallL;
uniform vec3 uWallAlbedo;
uniform vec3 uCanvasC;      // the canvas, on the wall at the low z end, facing the room
uniform vec2 uCanvasHalf;
uniform vec2 uFrameHalf;    // the outside of its frame
uniform vec4 uBench;        // where the bench stands: its centre and half size on the floor
uniform sampler2D uPhoto;   // the canvas as the museum photographed it
uniform sampler2D uGarden;  // the garden painted from where he stood, as it is this frame
uniform sampler2D uLabel;
uniform sampler2D uNoise;
uniform sampler2D uBaked;   // light() on the six faces of the room, worked out once: 64 × 64 each, stacked
uniform float uFade;        // 0 the photograph, 1 the strokes
uniform float uOpen;        // 0 a painting in the light of the room, 1 a window: the garden's own daylight
uniform float uExposure;
uniform float uThrough;      // 1 when the room is looked into from the garden: only what shows through the canvas is drawn
uniform vec3 uEye;

in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
in vec2 vProf;
in vec3 vTan;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGroup; // nothing of the garden: the smudge pass leaves it alone (smudge.ts)

const float PI = 3.14159265;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// ---- light

vec3 edgeF(vec3 a, vec3 b) {
  float c = clamp(dot(a, b), -0.9999, 0.9999);
  return cross(a, b) * (acos(c) / sqrt(1.0 - c * c));
}

// what a sphere that fills sin²σ = s2 of the view sends to a surface it stands at cosT to, cut by the horizon
float sphereFF(float cosT, float s2) {
  s2 = clamp(s2, 1e-6, 0.9999);
  if (cosT * cosT > s2) return s2 * max(cosT, 0.0);
  float sinT = sqrt(max(1e-6, 1.0 - cosT * cosT));
  float x = sqrt(1.0 / s2 - 1.0);
  float y = clamp(-x * cosT / sinT, -1.0, 1.0);
  float sy = sinT * sqrt(1.0 - y * y);
  return ((cosT * acos(y) - x * sy) * s2 + atan(sy / x)) / PI;
}

// the share of the hemisphere over (p, n) that a rectangle takes, weighted by the cosine: its form factor
float rectFF(vec3 p, vec3 n, vec3 c, vec3 ex, vec3 ey) {
  vec3 v0 = normalize(c - ex - ey - p), v1 = normalize(c + ex - ey - p);
  vec3 v2 = normalize(c + ex + ey - p), v3 = normalize(c - ex + ey - p);
  vec3 F = (edgeF(v0, v1) + edgeF(v1, v2) + edgeF(v2, v3) + edgeF(v3, v0)) / (2.0 * PI);
  float len = length(F);
  if (len < 1e-5) return 0.0;
  if (dot(F, c - p) < 0.0) F = -F;
  return sphereFF(dot(n, F) / len, len);
}

// everything that arrives at p: the laylight, the rest of the ceiling, the floor, and the walls for the rest
vec3 light(vec3 p, vec3 n) {
  vec3 mid = 0.5 * (uRoomMin + uRoomMax), half3 = 0.5 * (uRoomMax - uRoomMin);
  float sky = 0.0, ceil_ = 0.0, flo = 0.0;
  if (p.y < uRoomMax.y - 0.02) {
    sky = rectFF(p, n, uSkyC, vec3(uSkyHalf.x, 0.0, 0.0), vec3(0.0, 0.0, uSkyHalf.y));
    ceil_ = max(sky, rectFF(p, n, vec3(mid.x, uRoomMax.y, mid.z), vec3(half3.x, 0.0, 0.0), vec3(0.0, 0.0, half3.z)));
  }
  if (p.y > uRoomMin.y + 0.02) flo = rectFF(p, n, vec3(mid.x, uRoomMin.y, mid.z), vec3(half3.x, 0.0, 0.0), vec3(0.0, 0.0, half3.z));
  float walls = max(0.0, 1.0 - ceil_ - flo);
  return uSkyL * sky + uCeilL * (ceil_ - sky) + uFloorL * flo + uWallL * walls;
}

// The same, for a point on the floor, the ceiling or a wall, read from the table. The formula above is a
// dozen arc cosines a rectangle; over a whole screen of wall and floor that was 10 ms a frame.
vec3 lightOn(vec3 p, vec3 n) {
  vec3 q = clamp((p - uRoomMin) / (uRoomMax - uRoomMin), 0.0, 1.0);
  float face = abs(n.y) > 0.5 ? (n.y > 0.0 ? 0.0 : 1.0) : abs(n.z) > 0.5 ? (n.z > 0.0 ? 2.0 : 3.0) : (n.x > 0.0 ? 4.0 : 5.0);
  vec2 uv = abs(n.y) > 0.5 ? q.xz : abs(n.z) > 0.5 ? q.xy : q.zy;
  uv = (uv * 63.0 + 0.5) / 64.0;
  return texture(uBaked, vec2(uv.x, (face + uv.y) / 6.0)).rgb;
}

// the panes of the laylight: frosted glass in a grid of bars
vec3 laylight(vec2 xz) {
  vec2 g = (xz - uSkyC.xz + uSkyHalf) / (2.0 * uSkyHalf) * vec2(4.0, 6.0);
  vec2 f = abs(fract(g) - 0.5);
  float bar = smoothstep(0.478, 0.488, max(f.x, f.y));
  float pane = 0.9 + 0.1 * hash(floor(g));
  vec2 c = (xz - uSkyC.xz) / uSkyHalf;
  return mix(uSkyL * pane * (1.0 - 0.12 * dot(c, c)), uWallL * 0.5, bar);
}

vec3 painting(vec2 uv) {
  return mix(texture(uPhoto, uv).rgb, pow(texture(uGarden, uv).rgb, vec3(2.2)), uFade);
}

// what the room looks like along a ray: for gloss. blur widens with the roughness of what reflects.
vec3 env(vec3 ro, vec3 rd, float blur) {
  rd += vec3(1e-5);
  vec3 tm = max((uRoomMin - ro) / rd, (uRoomMax - ro) / rd);
  float t = min(tm.x, min(tm.y, tm.z));
  vec3 h = ro + rd * t;
  if (tm.y <= t) {
    if (rd.y < 0.0) return uFloorL;
    vec2 q = abs(h.xz - uSkyC.xz) - uSkyHalf;
    float w = 0.02 + blur * t;
    return mix(uCeilL, laylight(h.xz), 1.0 - smoothstep(-w, w, max(q.x, q.y)));
  }
  vec3 n = tm.x <= t ? vec3(-sign(rd.x), 0.0, 0.0) : vec3(0.0, 0.0, -sign(rd.z));
  vec3 E = lightOn(h, n);
  vec3 col = uWallAlbedo * E;
  if (n.z > 0.5) {
    // the picture and its frame, as far out of focus as the gloss is rough
    vec2 q = h.xy - uCanvasC.xy;
    float w = 0.01 + blur * t * 1.6;
    vec2 a = abs(q) - uFrameHalf;
    float on = 1.0 - smoothstep(-w, w, max(a.x, a.y));
    if (on > 0.0) {
      vec2 b = abs(q) - uCanvasHalf;
      vec3 picture = textureLod(uPhoto, clamp(q / uCanvasHalf * 0.5 + 0.5, 0.0, 1.0), log2(1.0 + w * 900.0)).rgb * mix(E, vec3(1.0), uOpen);
      col = mix(col, mix(vec3(0.50, 0.35, 0.14) * E * 1.6, picture, 1.0 - smoothstep(-w, w, max(b.x, b.y))), on);
    }
  }
  return col;
}

// ---- things

// Oak, laid in herringbone. p in plank widths; five widths to a length.
// along 0…5, across 0…1, an id, and which way the plank runs
void plank(vec2 p, out vec2 lw, out vec2 id, out float upright) {
  const float L = 5.0;
  float r = floor(p.y), c = floor(p.x);
  float u = mod(p.x - r, 2.0 * L);
  if (u < L) {
    lw = vec2(u, fract(p.y));
    id = vec2(r, floor((p.x - r) / (2.0 * L)));
    upright = 0.0;
  } else {
    float k = c - r;
    lw = vec2(mod(k, 2.0 * L) - L + 1.0 - fract(p.y), fract(p.x));
    id = vec2(c + 71.0, floor(k / (2.0 * L)));
    upright = 1.0;
  }
}

vec3 shadeFloor(vec3 p, vec3 V) {
  const float W = 0.07;
  vec2 q = vec2(p.x + p.z, p.z - p.x) * 0.70711 / W;
  vec2 lw, id;
  float upright;
  plank(q, lw, id, upright);
  // far off the planks are finer than a pixel: let them go to their average
  float px = fwidth(q.x) + fwidth(q.y);
  float fine = 1.0 - smoothstep(0.12, 0.5, px);   // grain and joints
  float tone = 1.0 - smoothstep(0.5, 1.5, px);    // one plank against the next: seen from further off
  float h1 = hash(id), h2 = hash(id + 17.0);
  vec2 g = vec2(lw.y * 0.21 + h1 * 9.0, lw.x * 0.017 + h2 * 5.0);
  float grain = texture(uNoise, g).r * 0.6 + texture(uNoise, g * vec2(3.1, 2.3)).g * 0.4;
  // old oak under oil: no two planks the same brown, and the odd one from nearer the heart of the tree
  vec3 oak = mix(vec3(0.150, 0.082, 0.040), vec3(0.290, 0.175, 0.088), h1 * h1 * 0.6 + h2 * 0.4);
  oak = mix(vec3(0.205, 0.118, 0.058), oak, tone);
  oak *= mix(1.0, 0.62 + 0.76 * grain, fine);
  oak = mix(oak, oak * vec3(1.10, 0.92, 0.80), hash(id + 9.0) * tone);
  float jw = max(0.022, px);
  float joint = smoothstep(0.0, jw, lw.y) * smoothstep(0.0, jw, 1.0 - lw.y) * smoothstep(0.0, jw, lw.x) * smoothstep(0.0, jw, 5.0 - lw.x);
  joint = mix(1.0, joint, fine);
  oak *= 0.45 + 0.55 * joint;

  // no plank lies quite flat, and the varnish has run with the grain: that is what breaks the reflection
  vec2 tilt = (vec2(hash(id + 3.0), hash(id + 5.0)) - 0.5) * 0.012 * tone;
  vec2 wave = (texture(uNoise, p.xz * 0.11).rg - 0.5) * 0.010;
  vec2 rip = vec2(grain - 0.5, 0.0) * 0.02 * fine;
  rip = upright > 0.5 ? rip.yx : rip;
  vec2 tl = tilt + rip;
  vec3 N = normalize(vec3((tl.x - tl.y) * 0.70711 + wave.x, 1.0, (tl.x + tl.y) * 0.70711 + wave.y));

  // where the wall and its skirting stand on it, less of the room is seen
  vec2 edge = min(p.xz - uRoomMin.xz, uRoomMax.xz - p.xz);
  float ao = 1.0 - 0.45 * exp(-min(edge.x, edge.y) / 0.09);
  // and under the bench, and round its foot
  vec2 bq = abs(p.xz - uBench.xy) - uBench.zw;
  ao *= 1.0 - 0.7 * exp(-max(length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0), 0.0) / 0.10);

  vec3 diffuse = oak * lightOn(p, vec3(0.0, 1.0, 0.0)) * ao;
  // a clear coat over it: it mirrors the room, faintly from above, nearly all of it along the floor
  float cosV = max(dot(N, V), 0.0);
  float F = 0.05 + 0.95 * pow(1.0 - cosV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 gloss = env(p + vec3(0.0, 0.002, 0.0), R, 0.03 + 0.05 * grain);
  return mix(diffuse, gloss, F * (0.25 + 0.75 * joint));
}

// the wall he hangs on: what the frame keeps off it
float frameShade(vec3 p) {
  vec2 q = p.xy - uCanvasC.xy;
  vec2 a = abs(q) - uFrameHalf;
  float out_ = length(max(a, 0.0));
  float under = -q.y - uFrameHalf.y;
  float inX = 1.0 - smoothstep(-0.03, 0.05, a.x);
  float thrown = 0.5 * inX * exp(-max(under, 0.0) / 0.10) * smoothstep(-0.004, 0.004, under);
  return (1.0 - thrown) * (1.0 - 0.35 * exp(-out_ / 0.018));
}

vec3 shadeWall(vec3 p, vec3 n) {
  float mottle = texture(uNoise, vec2(p.x + p.z, p.y) * 0.035).r - 0.5;
  float stipple = texture(uNoise, vec2(p.x + p.z, p.y) * 2.7).g - 0.5;
  vec3 albedo = uWallAlbedo * (1.0 + mottle * 0.05 + stipple * 0.035);
  // the corners, where two walls shade each other, and the foot of the wall behind the skirting
  vec2 corner = min(p.xz - uRoomMin.xz, uRoomMax.xz - p.xz);
  float along = abs(n.x) > 0.5 ? corner.y : corner.x;
  float ao = (1.0 - 0.22 * exp(-along / 0.35)) * (1.0 - 0.18 * exp(-(uRoomMax.y - p.y) / 0.3));
  if (n.z > 0.5) ao *= frameShade(p);
  return albedo * lightOn(p, n) * ao;
}

vec3 shadeCeiling(vec3 p) {
  vec2 q = abs(p.xz - uSkyC.xz) - uSkyHalf;
  float d = max(q.x, q.y);
  if (d < 0.0) return laylight(p.xz);
  // the reveal of the laylight glows a little onto the plaster round it
  vec3 white = vec3(0.80, 0.79, 0.76);
  vec3 up = lightOn(p, vec3(0.0, -1.0, 0.0));
  up = mix(up, vec3(dot(up, vec3(0.3, 0.6, 0.1))), 0.65);
  vec2 corner = min(p.xz - uRoomMin.xz, uRoomMax.xz - p.xz);
  float ao = 1.0 - 0.3 * exp(-min(corner.x, corner.y) / 0.4);
  return white * (up * ao + uSkyL * 0.045 * exp(-d / 0.3));
}

vec3 shadeFrame(vec3 p, vec3 V) {
  vec3 n = normalize(vNormal), T = normalize(vTan), B = normalize(cross(n, T));
  float a = vProf.x, s = vProf.y;
  // carved: beads along the sight edge, gadroons in the hollow, a twisted rope on the crest
  float bead = smoothstep(0.07, 0.10, a) * (1.0 - smoothstep(0.17, 0.20, a));
  float hollow = smoothstep(0.27, 0.36, a) * (1.0 - smoothstep(0.56, 0.66, a));
  float crest = smoothstep(0.70, 0.73, a) * (1.0 - smoothstep(0.80, 0.83, a));
  float kb = 520.0, kh = 250.0, kc = 380.0;
  float pb = s * kb, ph = s * kh, pc = s * kc + a * 160.0;
  float relief = bead * (0.5 + 0.5 * cos(pb)) + hollow * pow(0.5 + 0.5 * cos(ph), 0.6) * 0.8 + crest * (0.5 + 0.5 * cos(pc)) * 0.6;
  // its slope along the side leans the normal
  float slope = bead * sin(pb) * 0.55 + hollow * sin(ph) * 0.28 + crest * sin(pc) * 0.4;
  vec3 N = normalize(n + T * slope + B * (texture(uNoise, vec2(s * 1.7, a * 2.0)).g - 0.5) * 0.12);
  float worn = texture(uNoise, vec2(s * 5.0, a * 1.1)).r * 0.6 + texture(uNoise, vec2(s * 19.0, a * 4.0)).b * 0.4;
  // gold is a mirror with a colour: what it shows is the room, yellow. Leaf laid on a carved thing is a
  // rough mirror, so it is looked at along three rays, not one. Most of what it sees here is a dark wall:
  // a gilt frame is brown, with the laylight caught on whatever leans up toward it.
  vec3 R = reflect(-V, N);
  vec3 seen = env(p + n * 0.03, R, 0.35) * 0.5
            + env(p + n * 0.03, normalize(R + T * 0.35 + B * 0.2), 0.5) * 0.25
            + env(p + n * 0.03, normalize(R - T * 0.35 - B * 0.2), 0.5) * 0.25;
  // matt in the hollows, where it was left as laid; burnished on the high points
  float matt = 1.0 - 0.6 * smoothstep(0.2, 0.8, relief);
  vec3 body = vec3(0.40, 0.235, 0.060) * (0.75 + 0.5 * worn) * light(p, N);
  vec3 col = body * (0.45 + 0.4 * matt) + vec3(1.0, 0.76, 0.36) * seen * (1.0 - 0.45 * matt);
  // gilding is leaf over red clay, and the clay shows on the high points where a century of dusting has gone through
  col = mix(col, vec3(0.30, 0.09, 0.05) * light(p, N), smoothstep(0.72, 0.95, worn * 0.55 + relief * 0.5) * 0.5);
  // and the dirt of the same century lies in the low ones
  float cavity = mix(0.45, 1.0, smoothstep(0.0, 0.6, relief + (1.0 - bead - hollow - crest)));
  float lip = 1.0 - 0.6 * exp(-a / 0.025);                    // the step down to the canvas
  return col * cavity * lip;
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 display(vec3 linear) { return pow(aces(linear * uExposure), vec3(1.0 / 2.2)); }

void main() {
  vec3 p = vWorld, n = normalize(vNormal);
  vec3 V = normalize(cameraPosition - p);
  vec3 col;
  if (uThrough > 0.5) {
    // where the line from the eye to here crosses the plane of the canvas
    vec2 q = uEye.xy + (p.xy - uEye.xy) * (uCanvasC.z - uEye.z) / (p.z - uEye.z) - uCanvasC.xy;
    if (p.z < uCanvasC.z || abs(q.x) > uCanvasHalf.x || abs(q.y) > uCanvasHalf.y) discard;
  }

  if (uKind == 0) {
    if (n.z > 0.5) {
      // behind the canvas the wall is open: the frame hides the edge of the hole
      vec2 a = abs(p.xy - uCanvasC.xy) - (uFrameHalf - 0.03);
      if (max(a.x, a.y) < 0.0) discard;
    }
    col = n.y > 0.5 ? shadeFloor(p, V) : n.y < -0.5 ? shadeCeiling(p) : shadeWall(p, n);
    col = display(col);
  } else if (uKind == 1) {
    // skirting: gloss white, a little dust where it meets the floor
    float foot = 1.0 - 0.5 * exp(-(p.y - uRoomMin.y) / 0.02);
    float F = 0.04 + 0.5 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    col = mix(vec3(0.72, 0.71, 0.68) * light(p, n) * foot, env(p + n * 0.01, reflect(-V, n), 0.08), F);
    col = display(col);
  } else if (uKind == 2) {
    col = display(shadeFrame(p, V));
  } else if (uKind == 3) {
    // the canvas. In the room it is a thing: paint, in the room's light, a little shiny where it is thick.
    vec3 paint = painting(vUv);
    vec2 edge = uCanvasHalf * (1.0 - abs(vUv * 2.0 - 1.0));
    float shade = (1.0 - 0.5 * exp(-(edge.y + (vUv.y > 0.5 ? 0.0 : 1.0)) / 0.02)) * (1.0 - 0.3 * exp(-edge.x / 0.012));
    float l = dot(paint, vec3(0.3, 0.6, 0.1));
    vec3 N = normalize(n + vec3(dFdx(l), dFdy(l), 0.0) * 6.0);
    float F = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 room = paint * light(p, n) * shade * 1.25 + env(p + n * 0.01, reflect(-V, N), 0.12) * F * 0.5;
    // walk up to it and it stops being a thing: it is the garden, in its own daylight
    vec3 window = mix(pow(texture(uPhoto, vUv).rgb, vec3(1.0 / 2.2)), texture(uGarden, vUv).rgb, uFade);
    col = mix(display(room), window, uOpen);
  } else if (uKind == 4) {
    col = display(texture(uLabel, vUv).rgb * light(p, n));
  } else {
    // the bench: a block in dark leather, worn lighter along its edges
    vec2 top = uBench.zw - abs(p.xz - uBench.xy);
    float edge = exp(-min(min(top.x, top.y), uRoomMin.y + 0.46 - p.y + (n.y > 0.5 ? 1.0 : 0.0)) / 0.02);
    float hide = texture(uNoise, p.xz * 3.1 + p.y * 2.0).r;
    vec3 leather = vec3(0.020, 0.014, 0.012) * (0.8 + 0.5 * hide) + vec3(0.03, 0.02, 0.014) * edge;
    float foot = 1.0 - 0.6 * exp(-(p.y - uRoomMin.y) / 0.05);
    vec3 N = normalize(n + (texture(uNoise, p.xz * 9.0 + p.y * 7.0).rgb - 0.5) * 0.25);
    float F = 0.045 + 0.955 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col = display(mix(leather * light(p, n) * foot, env(p + n * 0.01, reflect(-V, N), 0.25), F * 0.6));
  }

  // the gradients of a plain wall band in eight bits: break them up
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(col + (grain - 0.5) / 255.0, 1.0);
  outGroup = vec4(0.0);
}
