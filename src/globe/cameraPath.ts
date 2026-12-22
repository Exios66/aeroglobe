import { Cartesian3, Cartographic, Ellipsoid, IntersectionTests, Ray } from 'cesium';
import { DEG, EARTH_RADIUS_M, fromNormal, headingDelta, toNormal, writeEcef, type Vec3 } from '../sim/geodesy';

/** Where the camera is and how it is turned, in Earth-fixed coordinates. */
export interface CameraFrame {
  position: Cartesian3;
  direction: Cartesian3;
  up: Cartesian3;
}

/**
 * The same camera described by what it looks at. Moves interpolate this form, so the subject
 * travels steadily across the globe while the camera swings around it. Angles are degrees in the
 * horizon frame of the focus.
 */
export interface CameraPose {
  /** Geodetic normal of the point at the centre of the view, and its height in metres. */
  focus: Vec3;
  focusHeight: number;
  range: number;
  /** Bearing of the screen's right edge, less 90. Well defined even straight down. */
  heading: number;
  pitch: number;
  /** Tilt of the screen's right edge below level; 0 for an upright camera. */
  lean: number;
}

const clampUnit = (value: number) => Math.max(-1, Math.min(1, value));

function axesAt(normal: Vec3): { east: Cartesian3; north: Cartesian3; up: Cartesian3 } {
  const up = new Cartesian3(...normal);
  const level = Math.hypot(up.x, up.y);
  const east = level > 1e-9 ? new Cartesian3(-up.y / level, up.x / level, 0) : new Cartesian3(0, 1, 0);
  return { east, north: Cartesian3.cross(up, east, new Cartesian3()), up };
}

/** a·x + b·y */
function blend(a: number, x: Cartesian3, b: number, y: Cartesian3): Cartesian3 {
  return new Cartesian3(a * x.x + b * y.x, a * x.y + b * y.y, a * x.z + b * y.z);
}

export function pointAt(normal: Vec3, height: number): Cartesian3 {
  const out = [0, 0, 0];
  writeEcef(out, 0, ...normal, height);
  return new Cartesian3(out[0], out[1], out[2]);
}

export function normalOf(position: Cartesian3): { normal: Vec3; height: number } {
  const place = Cartographic.fromCartesian(position);
  if (!place) return { normal: [0, 0, 1], height: 0 };
  return { normal: toNormal(place.longitude / DEG, place.latitude / DEG), height: place.height };
}

/** Distance along the view axis to the globe raised by `height`, or null when it misses. */
export function distanceToShell(frame: CameraFrame, height = 0): number | null {
  const { x, y, z } = Ellipsoid.WGS84.radii;
  const shell = new Ellipsoid(x + height, y + height, z + height);
  const hit = IntersectionTests.rayEllipsoid(new Ray(frame.position, frame.direction), shell);
  return hit && hit.start > 0 ? hit.start : null;
}

/** Describes a camera by the point `distance` metres ahead of it. */
export function poseOf(frame: CameraFrame, distance: number): CameraPose {
  const { normal, height } = normalOf(blend(1, frame.position, distance, frame.direction));
  const { east, north, up } = axesAt(normal);
  const right = Cartesian3.normalize(Cartesian3.cross(frame.direction, frame.up, new Cartesian3()), new Cartesian3());
  const bearing = Math.atan2(Cartesian3.dot(right, east), Cartesian3.dot(right, north));
  const lean = Math.asin(clampUnit(-Cartesian3.dot(right, up)));
  const ahead = blend(Math.sin(bearing - Math.PI / 2), east, Math.cos(bearing - Math.PI / 2), north);
  const level = blend(Math.sin(bearing), east, Math.cos(bearing), north);
  const above = blend(Math.cos(lean), up, Math.sin(lean), level);
  return {
    focus: normal,
    focusHeight: height,
    range: distance,
    heading: bearing / DEG - 90,
    pitch: Math.atan2(Cartesian3.dot(frame.direction, above), Cartesian3.dot(frame.direction, ahead)) / DEG,
    lean: lean / DEG,
  };
}

export function frameOf(pose: CameraPose): CameraFrame {
  const { east, north, up } = axesAt(pose.focus);
  const heading = pose.heading * DEG;
  const pitch = pose.pitch * DEG;
  const lean = pose.lean * DEG;
  const ahead = blend(Math.sin(heading), east, Math.cos(heading), north);
  const level = blend(Math.cos(heading), east, -Math.sin(heading), north);
  const above = blend(Math.cos(lean), up, Math.sin(lean), level);
  const direction = blend(Math.cos(pitch), ahead, Math.sin(pitch), above);
  return {
    position: blend(1, pointAt(pose.focus, pose.focusHeight), -pose.range, direction),
    direction,
    up: blend(-Math.sin(pitch), ahead, Math.cos(pitch), above),
  };
}

/** A camera over a place, turned to a compass heading and pitch at the camera itself. */
export function frameOver(lon: number, lat: number, height: number, headingDeg: number, pitchDeg: number): CameraFrame {
  const normal = toNormal(lon, lat);
  const frame = frameOf({ focus: normal, focusHeight: height, range: 0, heading: headingDeg, pitch: pitchDeg, lean: 0 });
  return { ...frame, position: pointAt(normal, height) };
}

/** Turns a camera in place so that what was centred sits `right` and `above` centre, in radians. */
export function offCentre(frame: CameraFrame, right: number, above: number): CameraFrame {
  const side = Cartesian3.cross(frame.direction, frame.up, new Cartesian3());
  const direction = blend(Math.cos(right), frame.direction, -Math.sin(right), side);
  return {
    position: frame.position,
    direction: blend(Math.cos(above), direction, -Math.sin(above), frame.up),
    up: blend(Math.cos(above), frame.up, Math.sin(above), direction),
  };
}

/** Bearing in degrees from one normal toward another, or null when they coincide. */
function courseAt(from: Vec3, toward: Vec3): number | null {
  const { east, north } = axesAt(from);
  const target = new Cartesian3(...toward);
  const e = Cartesian3.dot(target, east);
  const n = Cartesian3.dot(target, north);
  return Math.hypot(e, n) < 1e-9 ? null : Math.atan2(e, n) / DEG;
}

export interface CameraPath {
  /** Perceived length: how many screenfuls of panning and doublings of scale it takes. */
  length: number;
  at(fraction: number): CameraPose;
}

/** How eagerly a move zooms out to cover distance; 1.2 keeps the globe recognisable throughout. */
const ZOOM_PREFERENCE = 1.2;

/**
 * The smooth path of van Wijk and Nuij ("Smooth and efficient zooming and panning", 2003) along
 * the great circle between two views: it rises, travels and descends at a constant perceived speed.
 * The heading turns relative to the course, so passing near a pole does not spin the view.
 */
export function pathBetween(a: CameraPose, b: CameraPose): CameraPath {
  const dot = clampUnit(a.focus[0] * b.focus[0] + a.focus[1] * b.focus[1] + a.focus[2] * b.focus[2]);
  const chord = Math.hypot(a.focus[0] - b.focus[0], a.focus[1] - b.focus[1], a.focus[2] - b.focus[2]);
  // The chord keeps short distances exact, where the arc cosine loses all precision.
  const angle = dot > 0.99 ? 2 * Math.asin(chord / 2) : Math.acos(dot);
  const span = angle * EARTH_RADIUS_M;
  const rho = ZOOM_PREFERENCE;
  const w0 = Math.max(1, a.range);
  const w1 = Math.max(1, b.range);
  const travels = span > w0 * 1e-6 && span > w1 * 1e-6 && angle < Math.PI - 1e-6;

  let length: number;
  let shape: (s: number) => { along: number; range: number };
  if (travels) {
    const b0 = (w1 ** 2 - w0 ** 2 + rho ** 4 * span ** 2) / (2 * w0 * rho ** 2 * span);
    const b1 = (w1 ** 2 - w0 ** 2 - rho ** 4 * span ** 2) / (2 * w1 * rho ** 2 * span);
    const r0 = -Math.asinh(b0);
    length = (-Math.asinh(b1) - r0) / rho;
    const scale = w0 / (rho ** 2 * span);
    shape = (s) => ({
      along: Math.max(0, Math.min(1, scale * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)))),
      range: (w0 * Math.cosh(r0)) / Math.cosh(rho * s + r0),
    });
  } else {
    const ratio = Math.log(w1 / w0);
    length = Math.abs(ratio) / rho;
    shape = (s) => ({ along: length > 0 ? s / length : 0, range: length > 0 ? w0 * Math.exp((ratio * s) / length) : w0 });
  }

  const startCourse = travels ? courseAt(a.focus, b.focus) : null;
  const reverse = travels ? courseAt(b.focus, a.focus) : null;
  const endCourse = reverse === null ? null : reverse + 180;
  const relative = startCourse !== null && endCourse !== null;
  const turnFrom = relative ? a.heading - startCourse : a.heading;
  const turn = headingDelta(turnFrom, relative ? b.heading - endCourse : b.heading);

  const at = (fraction: number): CameraPose => {
    if (fraction <= 0) return a;
    if (fraction >= 1) return b;
    const { along, range } = shape(fraction * length);
    let focus = travels ? a.focus : b.focus;
    if (travels) {
      const k0 = Math.sin((1 - along) * angle) / Math.sin(angle);
      const k1 = Math.sin(along * angle) / Math.sin(angle);
      focus = [0, 1, 2].map((i) => a.focus[i] * k0 + b.focus[i] * k1) as Vec3;
      const size = Math.hypot(...focus) || 1;
      focus = focus.map((value) => value / size) as Vec3;
    }
    let course = 0;
    if (relative) {
      const ahead = along < 0.5 ? courseAt(focus, b.focus) : courseAt(focus, a.focus);
      course = ahead === null ? endCourse : along < 0.5 ? ahead : ahead + 180;
    }
    const mix = (from: number, to: number) => from + (to - from) * fraction;
    return {
      focus,
      focusHeight: mix(a.focusHeight, b.focusHeight),
      range,
      heading: course + turnFrom + turn * fraction,
      pitch: mix(a.pitch, b.pitch),
      lean: mix(a.lean, b.lean),
    };
  };
  const swing = Math.max(Math.abs(turn) / 70, Math.abs(b.pitch - a.pitch) / 40);
  return { length: Math.max(length, swing), at };
}

/** Longitude and latitude in degrees of a normal, for readouts. */
export const placeOf = (normal: Vec3): [number, number] => fromNormal(...normal);
