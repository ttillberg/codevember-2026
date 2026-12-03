// Subtle realistic micro-particle render pass:
// NO fake cross-star sparkles, NO oversized cartoon circle bubbles!
// Renders ONLY:
// - Kind 1: Tiny microscopic entrained air / effervescent pinpoint specks
// - Kind 2: Soft subtle milky surface froth wisps right around active dissolving bombs
// - Kind 3: Crisp realistic clear water splash droplets (when bombs plop in or tap splashes)

struct PartRenderUniforms {
  viewProj: mat4x4f,
  camPos: vec4f,   // xyz, time
  camRight: vec4f, // xyz, waterLevel
  camUp: vec4f,    // xyz, pad
};

@group(0) @binding(0) var<uniform> pu: PartRenderUniforms;
@group(0) @binding(1) var<storage, read> particles: array<GpuParticle>;

struct PVsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) col: vec3f,
  @location(2) alpha: f32,
  @location(3) kind: f32,
};

@vertex
fn vs_particle(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32
) -> PVsOut {
  var out: PVsOut;
  let pt = particles[iid];

  if (pt.size <= 0.0001) {
    out.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    out.uv = vec2f(0.0);
    out.col = vec3f(0.0);
    out.alpha = 0.0;
    out.kind = 0.0;
    return out;
  }

  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0,  1.0), vec2f(1.0, -1.0), vec2f( 1.0, 1.0)
  );
  let q = corners[vid];

  let kind = metaKind(pt.packed);
  let life = f32(metaLife(pt.packed));
  let col = metaColor(pt.packed);

  // Skip legacy kind 0 completely (no fake star sparkles)
  if (kind == 0u) {
    out.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    out.uv = vec2f(0.0);
    out.col = vec3f(0.0);
    out.alpha = 0.0;
    out.kind = 0.0;
    return out;
  }

  var rad = pt.size;
  var alpha = 1.0;

  if (kind == 1u) {
    // Microscopic pinpoint air/fizz speck
    let lifeT = clamp(life / 220.0, 0.0, 1.0);
    alpha = smoothstep(0.0, 0.25, lifeT) * 0.48;
  } else if (kind == 2u) {
    // Delicate creamy surface froth wisp
    let lifeT = clamp(life / 520.0, 0.0, 1.0);
    rad = pt.size * (0.85 + 0.3 * (1.0 - lifeT));
    alpha = smoothstep(0.0, 0.35, lifeT) * 0.26;
  } else {
    // Crisp clear water splash droplet
    let lifeT = clamp(life / 120.0, 0.0, 1.0);
    alpha = smoothstep(0.0, 0.25, lifeT) * 0.78;
  }

  let worldPos = pt.pos + pu.camRight.xyz * (q.x * rad) + pu.camUp.xyz * (q.y * rad);
  out.pos = pu.viewProj * vec4f(worldPos, 1.0);
  out.uv = q;
  out.col = col;
  out.alpha = alpha;
  out.kind = f32(kind);
  return out;
}

@fragment
fn fs_particle(in: PVsOut) -> @location(0) vec4f {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }

  var col = pow(clamp(in.col, vec3f(0.0), vec3f(1.0)), vec3f(2.0));
  var a = in.alpha;

  if (in.kind < 1.5) {
    // Soft tiny pinpoint micro-fizz speck (no hard cartoon outline!)
    let soft = pow(clamp(1.0 - r2, 0.0, 1.0), 1.8);
    col = mix(col, vec3f(1.15, 1.18, 1.20), 0.65);
    a *= soft;
  } else if (in.kind < 2.5) {
    // Whisper-soft creamy froth
    let puff = pow(clamp(1.0 - r2, 0.0, 1.0), 1.6);
    col = mix(col * 0.94, vec3f(1.08, 1.08, 1.08), 0.55);
    a *= puff;
  } else {
    // Realistic glistening water droplet
    let r = sqrt(r2);
    let hi = smoothstep(0.35, 0.0, length(in.uv - vec2f(-0.28, 0.30)));
    col = mix(vec3f(0.72, 0.86, 0.92), vec3f(1.45, 1.50, 1.55), hi);
    a *= smoothstep(1.0, 0.55, r);
  }

  let ac = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  col = pow(ac, vec3f(1.0 / 2.2));
  return vec4f(col, clamp(a, 0.0, 1.0));
}
