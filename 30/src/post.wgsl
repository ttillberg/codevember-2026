// Multi-pass linear HDR bloom (soft-knee extract + two-tier separable Gaussian blur) & ACES Filmic tonemap composite!

@group(0) @binding(0) var linearSamp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;

@group(1) @binding(0) var bloomTightTex: texture_2d<f32>;
@group(1) @binding(1) var bloomWideTex: texture_2d<f32>;

struct PostVsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_post(@builtin(vertex_index) vid: u32) -> PostVsOut {
  var p = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f( 3.0, -1.0),
    vec2f(-1.0,  3.0)
  );
  let ndc = p[vid];
  var out: PostVsOut;
  out.pos = vec4f(ndc, 0.0, 1.0);
  out.uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  return out;
}

// 1. Quarter-resolution soft-knee bright-pass extraction (anti-aliased 4-tap box downsample)
@fragment
fn fs_bloom_extract(in: PostVsOut) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(srcTex));
  let c0 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x, -texel.y), 0.0).rgb;
  let c1 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x, -texel.y), 0.0).rgb;
  let c2 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x,  texel.y), 0.0).rgb;
  let c3 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x,  texel.y), 0.0).rgb;
  let c = max((c0 + c1 + c2 + c3) * 0.25, vec3f(0.0));

  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let thresh = 1.22;
  let knee = 0.42;
  let soft = clamp(lum - thresh + knee, 0.0, 2.0 * knee);
  let softContrib = (soft * soft) / (4.0 * knee + 1e-4);
  let contrib = max(softContrib, lum - thresh) / max(lum, 1e-4);
  let bloom = min(c * contrib, vec3f(4.5));
  return vec4f(bloom, 1.0);
}

// 2. Smooth 4-tap bilinear downsample (quarter-res -> eighth-res for wide velvety optical veil)
@fragment
fn fs_downsample(in: PostVsOut) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(srcTex));
  let c0 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x, -texel.y), 0.0).rgb;
  let c1 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x, -texel.y), 0.0).rgb;
  let c2 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x,  texel.y), 0.0).rgb;
  let c3 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x,  texel.y), 0.0).rgb;
  return vec4f((c0 + c1 + c2 + c3) * 0.25, 1.0);
}

// 3. Hardware-bilinear 9-tap separable Gaussian blur (5 fetches per pass)
fn gaussianBlur1D(uv: vec2f, dir: vec2f) -> vec3f {
  let texel = dir / vec2f(textureDimensions(srcTex));
  var sum = textureSampleLevel(srcTex, linearSamp, uv, 0.0).rgb * 0.22702703;
  sum += textureSampleLevel(srcTex, linearSamp, uv + texel * 1.38461538, 0.0).rgb * 0.31621622;
  sum += textureSampleLevel(srcTex, linearSamp, uv - texel * 1.38461538, 0.0).rgb * 0.31621622;
  sum += textureSampleLevel(srcTex, linearSamp, uv + texel * 3.23076923, 0.0).rgb * 0.07027027;
  sum += textureSampleLevel(srcTex, linearSamp, uv - texel * 3.23076923, 0.0).rgb * 0.07027027;
  return sum;
}

@fragment
fn fs_blur_h(in: PostVsOut) -> @location(0) vec4f {
  return vec4f(gaussianBlur1D(in.uv, vec2f(1.0, 0.0)), 1.0);
}

@fragment
fn fs_blur_v(in: PostVsOut) -> @location(0) vec4f {
  return vec4f(gaussianBlur1D(in.uv, vec2f(0.0, 1.0)), 1.0);
}

fn acesTonePost(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

// 4. Final full-res composite: linear HDR + subtle two-tier optical bloom -> ACES Filmic -> sRGB
@fragment
fn fs_composite(in: PostVsOut) -> @location(0) vec4f {
  let hdr = textureSampleLevel(srcTex, linearSamp, in.uv, 0.0).rgb;
  let bTight = textureSampleLevel(bloomTightTex, linearSamp, in.uv, 0.0).rgb;
  let bWide  = textureSampleLevel(bloomWideTex,  linearSamp, in.uv, 0.0).rgb;

  var col = hdr + bTight * 0.16 + bWide * 0.13;
  col = acesTonePost(col * 1.08);
  col = pow(col, vec3f(1.0 / 2.2));
  return vec4f(col, 1.0);
}
