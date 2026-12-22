import { ALTITUDE_MAX_FT } from '../../theme/altitude';
import { ENGINE_SPAN } from './airframe';
import { AIRCRAFT_LENGTH_M } from './layout';

/** Colours in the altitude lookup, spaced evenly from the ground to the top of the scale. */
export const PALETTE_SIZE = 24;

/** Attribute slots. Slot zero must stay per-vertex: some drivers refuse an instanced one. */
export const ATTRIBUTES = {
  a_vertex: 0,
  a_normal: 1,
  i_place: 2,
  i_trail: 3,
  i_motion: 4,
  i_size: 5,
} as const;

const MAX_ALTITUDE_M = (ALTITUDE_MAX_FT / 3.280839895).toFixed(1);

/**
 * Per-instance inputs and the aircraft's own axes. The buffer layout is described in layout.ts.
 * Comments inside shaders use `//`: Cesium fails on a block comment that fits on one line.
 */
const INSTANCE = /* glsl */ `
in vec4 i_place;
in vec4 i_trail;
in vec4 i_motion;
in vec4 i_size;
uniform vec3 u_palette[${PALETTE_SIZE}];
uniform vec3 u_dayPalette[${PALETTE_SIZE}];
uniform float u_pixelsPerMetre;
uniform vec2 u_canvas;
uniform float u_day;
uniform float u_nightSide;

// 1 where aircraft need the day theme's dark colours, 0 where they need the plain ones: in the
// night theme, and past sunset on a day globe that shows its night side.
float dayAt(vec3 up) {
  return u_day * (1.0 - u_nightSide * (1.0 - smoothstep(-0.09, 0.06, dot(up, czm_sunDirectionWC))));
}

vec3 altitudeColor(float fraction, float day) {
  float at = clamp(fraction, 0.0, 1.0) * float(${PALETTE_SIZE - 1});
  int low = int(floor(at));
  int high = min(low + 1, ${PALETTE_SIZE - 1});
  return mix(mix(u_palette[low], u_palette[high], fract(at)), mix(u_dayPalette[low], u_dayPalette[high], fract(at)), day);
}

vec3 surfaceUp() {
  return normalize((czm_viewerPositionWC + i_place.xyz) * czm_ellipsoidInverseRadii * czm_ellipsoidInverseRadii);
}

// Columns: right wing, nose, top of the aircraft, Earth-fixed.
mat3 bodyAxes(vec3 up) {
  vec3 east = normalize(vec3(-up.y, up.x, 1e-9));
  vec3 north = cross(up, east);
  vec2 heading = vec2(cos(i_motion.x), sin(i_motion.x));
  vec3 ahead = north * heading.x + east * heading.y;
  vec3 right = east * heading.x - north * heading.y;
  vec3 nose = ahead * cos(i_motion.y) + up * sin(i_motion.y);
  vec3 top = cross(right, nose);
  float c = cos(i_motion.z);
  float s = sin(i_motion.z);
  return mat3(right * c - top * s, nose, top * c + right * s);
}

vec3 toEye(vec3 relative) {
  return (czm_modelViewRelativeToEye * vec4(relative, 1.0)).xyz;
}

// Outside the clip volume in x, because the log-depth pass clamps z.
const vec4 NOWHERE = vec4(2.0, 2.0, 0.0, 1.0);
`;

export const AIRFRAME_VS = /* glsl */ `
in vec4 a_vertex;
in vec3 a_normal;
${INSTANCE}
uniform float u_detailed;
uniform float u_detailedCount;

out vec3 v_normal;
out vec3 v_view;
out vec3 v_model;
out vec4 v_color;
flat out float v_material;
flat out vec3 v_up;
flat out vec3 v_look;

void main() {
  bool detailed = float(gl_InstanceID) < u_detailedCount;
  if (i_size.z <= 0.0 || detailed != (u_detailed > 0.5)) {
    gl_Position = NOWHERE;
    return;
  }
  vec3 up = surfaceUp();
  mat3 axes = bodyAxes(up);
  vec3 relative = i_place.xyz + axes * a_vertex.xyz * i_size.x;
  gl_Position = czm_projection * vec4(toEye(relative), 1.0);

  // How much of the airframe there is to see: small ones are plain, large ones are painted and lit.
  float close = smoothstep(26.0, 110.0, i_size.y);
  v_normal = axes * a_normal;
  v_view = -relative;
  v_model = a_vertex.xyz;
  v_material = a_vertex.w;
  v_up = up;
  v_look = vec3(close, floor(i_size.w), dayAt(up));
  v_color = vec4(altitudeColor(i_place.w, v_look.z), i_size.z * mix(i_motion.w, 1.0, close * 0.6));
}
`;

export const AIRFRAME_FS = /* glsl */ `
in vec3 v_normal;
in vec3 v_view;
in vec3 v_model;
in vec4 v_color;
flat in float v_material;
flat in vec3 v_up;
flat in vec3 v_look;

void main() {
  vec3 normal = normalize(v_normal);
  vec3 view = normalize(v_view);
  vec3 sun = czm_sunDirectionWC;
  float close = v_look.x;
  bool selected = v_look.y > 1.5;
  int material = int(v_material + 0.5);

  vec3 livery = v_color.rgb;
  vec3 paint = mix(vec3(0.9, 0.93, 0.98), livery, 0.12);
  vec3 body = material == 2 ? livery : material == 1 ? paint * 0.86 : paint;
  if (material == 0) {
    // Cabin windows and flight deck glazing, too fine to be worth geometry.
    float pixel = max(fwidth(v_model.y), 1e-5);
    float row = 1.0 - smoothstep(0.0022, 0.0022 + pixel, abs(v_model.z - 0.0125));
    float window = 1.0 - smoothstep(0.26, 0.4, abs(fract(v_model.y * 74.0) - 0.5));
    float cabin = step(-0.33, v_model.y) * step(v_model.y, 0.385) * row * mix(window, 0.45, smoothstep(0.003, 0.008, pixel));
    float deck = step(0.442, v_model.y) * step(v_model.y, 0.466) * step(0.008, v_model.z) * step(v_model.z, 0.03);
    body = mix(body, vec3(0.05, 0.07, 0.14), max(cabin * 0.85, deck));
    body = mix(body, livery, smoothstep(-0.3, -0.36, v_model.y));
  } else if (material == 3) {
    body = vec3(0.07, 0.08, 0.13);
  }
  vec3 plain = selected ? mix(livery, mix(vec3(1.0), vec3(0.02, 0.03, 0.12), v_look.z), 0.82) : livery;
  vec3 base = mix(plain, body, close);

  // Sunlight reaches cruising aircraft a little after it leaves the ground below them.
  float daylight = smoothstep(-0.09, 0.06, dot(v_up, sun));
  float facing = dot(normal, sun);
  float sky = 0.5 + 0.5 * dot(normal, v_up);
  vec3 warm = mix(vec3(1.0, 0.72, 0.46), vec3(1.0, 0.97, 0.92), smoothstep(0.0, 0.3, dot(v_up, sun)));
  vec3 lit = base * (mix(vec3(0.4, 0.44, 0.6), vec3(0.36, 0.42, 0.54), daylight) * (0.55 + 0.65 * sky)
    // A little light from behind the camera keeps the shape legible when the sun is down.
    + vec3(0.2, 0.22, 0.28) * max(dot(normal, view), 0.0)
    + warm * max(facing, 0.0) * daylight * 0.95);
  float fresnel = pow(1.0 - max(dot(normal, view), 0.0), 3.0);
  lit += vec3(0.45, 0.62, 1.0) * fresnel * mix(0.34, 0.26, daylight);
  lit += warm * pow(max(dot(reflect(-sun, normal), view), 0.0), 40.0) * daylight * 0.5;
  // The tail stays lit at night, as airlines do, so the altitude colour never disappears.
  if (material == 2) lit += livery * 0.3 * (1.0 - daylight);

  vec3 readable = base * (0.8 + 0.22 * sky);
  vec3 color = mix(readable, lit, mix(0.18, 1.0, close));
  if (material == 4) color = vec3(1.0, 0.16, 0.12);
  else if (material == 5) color = vec3(0.15, 1.0, 0.42);
  else if (material == 6) color = vec3(1.0);

  out_FragColor = vec4(czm_gammaCorrect(min(color, vec3(1.0))) * v_color.a, v_color.a);
}
`;

export const POINT_VS = /* glsl */ `
in vec4 a_vertex;
${INSTANCE}
out vec2 v_at;
out vec4 v_color;
flat out vec3 v_shape;
flat out vec3 v_backing;
flat out float v_day;

// Where a short way from the aircraft leads on screen, in pixels.
vec2 onScreen(vec3 way, vec4 center) {
  vec4 end = czm_projection * vec4(toEye(i_place.xyz + way), 1.0);
  return (end.xy / end.w - center.xy / center.w) * 0.5 * u_canvas;
}

void main() {
  float share = 1.0 - i_size.z;
  vec3 up = surfaceUp();
  v_day = dayAt(up);
  float backing = v_day * (1.0 - smoothstep(24.0, 60.0, i_size.y));
  if (share + backing <= 0.0) {
    gl_Position = NOWHERE;
    return;
  }
  mat3 axes = bodyAxes(up);
  vec4 center = czm_projection * vec4(toEye(i_place.xyz), 1.0);
  vec2 run = onScreen(axes[1] * i_size.x, center);
  float seen = length(run) / i_size.y;
  vec2 along = seen > 0.001 ? normalize(run) : vec2(0.0, 1.0);
  vec2 across = vec2(-along.y, along.x);

  float room = fract(i_size.w);
  float half_length = i_size.y * mix(0.26, 0.44, min(seen, 1.0));
  float radius = i_size.y * 0.15 + 0.16 + 0.22 * v_day;
  float halo = mix(0.45, i_size.y * 0.5, room);
  // By day small aircraft, airframes included, sit on a pale patch that lifts them off dark ground.
  // Large ones are clear without it.
  float span = backing > 0.0 ? abs(dot(onScreen(axes[0] * i_size.x, center), across)) / i_size.y : 1.0;
  vec2 patch_size = i_size.y * vec2(0.55, 0.45) * clamp(vec2(seen, span), 0.4, 1.0) + 1.2;
  v_backing = vec3(patch_size, backing * mix(0.14, 0.34, room) * mix(0.3, 1.0, i_size.z) * i_motion.w);
  float reach = radius + halo * 2.0 * (1.0 - v_day) + 1.0;
  v_at = a_vertex.xy * max(vec2(half_length + reach, reach), patch_size * 1.7 * step(0.001, backing));
  v_shape = vec3(half_length, radius, halo);

  // The limb is seen edge-on, where a flat glow would pile up into a bright ring.
  float edge = smoothstep(0.02, 0.32, dot(up, normalize(-i_place.xyz)));
  v_color = vec4(altitudeColor(i_place.w, v_day), share * i_motion.w * mix(0.72, 1.0, room) * mix(0.4, 1.0, edge));
  gl_Position = center;
  gl_Position.xy += (along * v_at.x + across * v_at.y) * 2.0 / u_canvas * center.w;
}
`;

export const POINT_FS = /* glsl */ `
in vec2 v_at;
in vec4 v_color;
flat in vec3 v_shape;
flat in vec3 v_backing;
flat in float v_day;

void main() {
  // A drop: round and widest at the nose, drawn to a point behind.
  float t = clamp((v_at.x + v_shape.x) / (2.0 * v_shape.x), 0.0, 1.0);
  float distance = length(vec2(v_at.x - mix(-v_shape.x, v_shape.x, t), v_at.y)) - mix(0.12, 1.0, t) * v_shape.y;
  float soft = max(fwidth(v_at.y), 0.35);
  float core = 1.0 - smoothstep(-0.5 * soft, 0.7 * soft, distance);
  core *= mix(0.22, 1.0, t);
  float falloff = exp(-pow(max(distance, 0.0) / v_shape.z, 2.0) * 2.0);
  float glow = falloff * 0.15 * (1.0 - core) * (1.0 - v_day);
  vec3 color = mix(v_color.rgb, vec3(1.0), 0.3 * core * t * (1.0 - v_day));
  // Glow adds light without covering what is under it; the core covers, so crowds never burn white.
  vec4 mark = vec4(czm_gammaCorrect(color) * (core + glow), core + glow * 0.35) * v_color.a;
  vec2 from_middle = v_at / v_backing.xy;
  float backing = exp(-dot(from_middle, from_middle) * 2.0) * v_backing.z;
  out_FragColor = mark + vec4(backing * (1.0 - mark.a));
}
`;

export const TRAIL_VS = /* glsl */ `
in vec4 a_vertex;
${INSTANCE}
out vec4 v_color;
out vec3 v_along;
flat out float v_projected;
flat out float v_day;
out float v_halfWidth;
out vec3 v_vapour;

const float EARTH_RADIUS = 6371008.8;

// The path from the aircraft (0) to the trail end (1), relative to the camera.
vec3 pathAt(float t, vec3 up, vec3 behind, float reach) {
  // A straight chord lifted onto the great circle; exact endpoints keep it free of jitter.
  vec3 at = i_place.xyz + i_trail.xyz * t + up * (t * (1.0 - t) * reach * reach / (2.0 * EARTH_RADIUS));
  // Leave along the aircraft's own axis, so a turning aircraft draws a curve.
  float agree = smoothstep(0.1, 0.7, dot(behind, i_trail.xyz) / reach);
  return at + (behind * reach - i_trail.xyz) * (t * (1.0 - t) * (1.0 - t) * agree);
}

void main() {
  float reach = length(i_trail.xyz);
  float reach_px = reach * i_size.y / i_size.x;
  float shown = smoothstep(0.7, 1.6, reach_px / i_size.y);
  if (reach < 1.0 || shown <= 0.0) {
    gl_Position = NOWHERE;
    return;
  }
  vec3 up = surfaceUp();
  mat3 axes = bodyAxes(up);
  vec3 behind = -axes[1];
  float start = min(0.6, 0.44 * i_size.x * i_size.z / reach);
  // Closer steps near the aircraft, where the camera may be.
  float t = mix(start, 1.0, pow(a_vertex.x, 2.2));
  vec3 here = toEye(pathAt(t, up, behind, reach));
  vec3 there = toEye(pathAt(t + 0.002, up, behind, reach));

  float metres_per_pixel = max(abs(here.z), 1.0) / u_pixelsPerMetre;
  float emphasis = min(floor(i_size.w), 1.0);
  float width_px = (0.75 + 0.3 * emphasis) * mix(1.0, 0.45, a_vertex.x) + 0.5;
  // Close enough to see one, the trail is a contrail: a strand from each engine, spreading and merging.
  float strand = ${ENGINE_SPAN.toFixed(3)} * i_size.x;
  float vapour = smoothstep(2.0, 5.0, ${(ENGINE_SPAN * AIRCRAFT_LENGTH_M).toFixed(3)} / metres_per_pixel);
  float half_width = mix(width_px * metres_per_pixel, strand * 1.6, vapour);
  vec3 side = normalize(cross(there - here, here));
  gl_Position = czm_projection * vec4(here + side * half_width * a_vertex.y, 1.0);

  float climbed = dot(i_trail.xyz, up) + reach * reach / (2.0 * EARTH_RADIUS);
  float altitude = i_place.w + climbed * t / ${MAX_ALTITUDE_M};
  float room = fract(i_size.w);
  float strength = mix(0.55, 0.95, room) + 0.05 * emphasis;
  v_day = dayAt(up);
  v_color = vec4(altitudeColor(altitude, v_day), strength * shown * i_motion.w);
  v_along = vec3(a_vertex.x, t * reach_px, a_vertex.y);
  v_projected = i_trail.w * reach_px;
  v_halfWidth = half_width / metres_per_pixel;
  // The strands leave the wings side by side, so from abeam they fall into one line.
  v_vapour = vec3(vapour, (t - start) * reach, abs(dot((czm_modelViewRelativeToEye * vec4(axes[0], 0.0)).xyz, side)));
}
`;

export const TRAIL_FS = /* glsl */ `
in vec4 v_color;
in vec3 v_along;
flat in float v_projected;
flat in float v_day;
in float v_halfWidth;
in vec3 v_vapour;

void main() {
  float fade = pow(max(1.0 - v_along.x, 0.0), 1.15);
  float edge = 1.0 - smoothstep(max(0.0, 1.0 - 1.0 / v_halfWidth), 1.0, abs(v_along.z));
  float merged = smoothstep(150.0, 2600.0, v_vapour.y);
  float strand = (abs(v_along.z) - mix(0.625, 0.25, merged) * v_vapour.z) / mix(0.13, 0.36, merged);
  float cloud = exp(-strand * strand) * smoothstep(0.0, 25.0, v_vapour.y) * mix(0.62, 0.42, merged) * (1.0 - smoothstep(0.85, 1.0, abs(v_along.z)));
  edge = mix(edge, cloud, v_vapour.x);
  vec3 color = mix(v_color.rgb, vec3(1.0), 0.35 * v_vapour.x * (1.0 - v_day));
  float dash = 1.0;
  if (v_along.y < v_projected) {
    // Flown on paper, not observed: broken into dashes that keep their size on screen.
    float period = max(7.0, 5.0 * v_halfWidth);
    float at = abs(fract(v_along.y / period) - 0.5) * period;
    dash = 1.0 - smoothstep(0.25, 0.37, at / period);
    dash = mix(dash, 0.5, smoothstep(0.35, 0.85, fwidth(v_along.y) / period));
  }
  float alpha = v_color.a * fade * edge * dash;
  out_FragColor = vec4(czm_gammaCorrect(color), mix(0.7, 1.0, v_day)) * alpha;
}
`;

export const RING_VS = /* glsl */ `
in vec4 a_vertex;
${INSTANCE}
out vec2 v_at;
flat out float v_radius;
flat out float v_alpha;
flat out float v_day;

void main() {
  v_radius = max(15.0, i_size.y * 0.72 + 5.0);
  // Up close the aircraft needs no pointing out.
  v_alpha = 1.0 - smoothstep(40.0, 70.0, i_size.y);
  if (i_size.w < 2.0 || v_alpha <= 0.0) {
    gl_Position = NOWHERE;
    return;
  }
  v_day = dayAt(surfaceUp());
  v_at = a_vertex.xy * (v_radius + 6.0);
  gl_Position = czm_projection * vec4(toEye(i_place.xyz), 1.0);
  gl_Position.xy += v_at * 2.0 / u_canvas * gl_Position.w;
}
`;

export const RING_FS = /* glsl */ `
in vec2 v_at;
flat in float v_radius;
flat in float v_alpha;
flat in float v_day;

void main() {
  float distance = abs(length(v_at) - v_radius);
  float soft = fwidth(v_at.x);
  float line = 1.0 - smoothstep(0.55, 0.55 + soft, distance);
  // Four small gaps make it an instrument's bracket rather than a target.
  vec2 axis = abs(v_at);
  line *= smoothstep(2.5, 3.5, min(axis.x, axis.y));
  float shade = exp(-distance * distance / 6.0) * 0.3;
  vec3 ink = mix(vec3(1.0), vec3(0.07, 0.11, 0.27), v_day);
  vec3 under = mix(vec3(0.02, 0.03, 0.1), vec3(1.0), v_day);
  float alpha = max(line, shade);
  out_FragColor = vec4(czm_gammaCorrect(mix(under, ink, line)) * alpha, alpha) * v_alpha;
}
`;
