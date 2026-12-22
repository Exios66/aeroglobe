import { Cartesian3, JulianDate, Matrix3, Matrix4, Quaternion, Transforms, type Viewer } from 'cesium';
import { DEG, distanceM, EARTH_RADIUS_M, headingDelta, toNormal, type Vec3 } from '../sim/geodesy';
import { HIDDEN, type FleetState } from '../sim/fleet';
import { subsolarPoint } from '../sim/solar';
import type { FollowMode } from '../store/uiStore';
import type { Flight } from '../types/flight';
import { greatCirclePoints } from '../utils/geo';
import {
  distanceToShell, frameOf, frameOver, normalOf, offCentre, pathBetween, placeOf, pointAt, poseOf,
  type CameraFrame, type CameraPose,
} from './cameraPath';
import type { CameraView, GlobeApi } from './globeApi';

/** Owns every camera move the app makes; the visitor's own drags and scrolls always win. */
export interface CameraDirector extends GlobeApi {
  setReducedMotion(reduced: boolean): void;
  setAutoRotate(on: boolean): void;
  /** `slot` is the followed aircraft in the fleet, or -1. */
  setFollow(mode: FollowMode, slot: number): void;
  /** Keeps a followed aircraft framed. Called before each frame, after the fleet is evaluated. */
  update(state: FleetState | null): void;
  destroy(): void;
}

export interface Insets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const MIN_HEIGHT_M = 250;
const MAX_HEIGHT_M = 55_000_000;
const GLOBE_RADIUS_M = 6_378_137;
/** The lens every framing assumes: Cesium's default, across the longer side of the window. */
const FIELD_OF_VIEW = 60 * DEG;

/** Share of the free area's shorter side that the whole globe fills; more where there is little of it. */
const GLOBE_FILL = 0.86;
const GLOBE_FILL_TIGHT = 0.96;
const TIGHT_PX = 360;
/** The shorter side of the free area in a large window, as a share of the focal length. */
const LARGE_ROOM = 0.62;
const FOLLOW_VIEW_HEIGHT_M = 900_000;
/** Seen from the aircraft, how high the camera stands in that view: about 44 degrees down at the camera. */
const BEHIND_ELEVATION_DEG = 31;

const MIN_MOVE_S = 1;
const MAX_MOVE_S = 3.2;

const ROTATE_DEG_PER_S = 2.5;
const ROTATE_RESUMES_MS = 6000;

const CHASE_RANGE_M = 320;
const CHASE_RANGE_LIMITS_M: [number, number] = [70, 40_000];
const CHASE_ELEVATION_DEG = 13;
/** The aircraft sits this far below the line of sight, which leaves the sky ahead in view. */
const CHASE_LOOK_ABOVE_DEG = 5;
/** How far from an aircraft the flight to it may end, and how far the visitor may then zoom. */
const ORBIT_ARRIVAL_M: [number, number] = [220, 70_000];
const ORBIT_RANGE_LIMITS_M: [number, number] = [60, MAX_HEIGHT_M];

/** How far the opening title pushes the globe aside, at most. In a large window there is room to spare beyond it. */
const INTRO_PX = 440;
/** A line of text more or less at the top is not worth moving the whole globe for. */
const REFRAME_PX = 24;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * What the interface covers of the globe's canvas, measured from the panels that are open. The CSS
 * alone decides where they go (see `shell.css`): a panel across the full width covers the foot of
 * the canvas, and one down a side covers that side.
 */
export function interfaceInsets(canvas: HTMLElement): Insets {
  const insets = { left: 0, top: 0, right: 0, bottom: 0 };
  const shell = canvas.closest<HTMLElement>('.shell');
  const area = shell?.querySelector<HTMLElement>('.globe-area');
  if (!shell || !area) return insets;
  const { offsetWidth: width, offsetHeight: height } = area;
  // Offsets, unlike client rectangles, are not affected by the panels' entrance animations.
  const boxOf = (element: HTMLElement | null): Box | null => {
    if (!element?.offsetWidth) return null;
    const left = element.offsetLeft - area.offsetLeft;
    const top = element.offsetTop - area.offsetTop;
    return { left, top, right: left + element.offsetWidth, bottom: top + element.offsetHeight };
  };
  const find = (selector: string) => boxOf(shell.querySelector<HTMLElement>(selector));
  const credits = find('.dock-credits');
  // The credits stand on top of a sheet.
  const above = ({ top }: Box) => height - Math.min(top, credits?.top ?? top);

  const bar = shell.querySelector<HTMLElement>('.top-bar-grid');
  insets.top = bar ? bar.offsetTop + bar.offsetHeight : 0;
  const { drawer, card } = shell.dataset;
  for (const panel of [drawer && find(`#drawer-${drawer}`), card && find('.flight-card')]) {
    if (!panel) continue;
    if (panel.right - panel.left >= width) insets.bottom = above(panel);
    else if (panel.left <= 0) insets.left = panel.right;
    else insets.right = width - panel.left;
  }

  const across = ({ left, right }: Insets) => width - left - right;
  const upward = ({ top, bottom }: Insets) => height - top - bottom;
  const room = (inset: Insets) => Math.min(across(inset), upward(inset));
  let free = insets;
  const words = find('.tour-panel') ?? introBox(shell, boxOf);
  if (words) {
    // Words in the lower left corner leave the space beside them and the space above; take the larger.
    const beside = { ...insets, left: Math.max(insets.left, words.right) };
    const over = { ...insets, bottom: above(words) };
    free = room(beside) >= room(over) ? beside : over;
  }
  // The camera buttons and the credits only matter where the globe fills the room up to them.
  const buttons = find('.view-controls');
  if (buttons && across(free) < upward(free)) free = { ...free, right: Math.max(free.right, width - buttons.left) };
  if (credits && room(free) < TIGHT_PX) free = { ...free, bottom: Math.max(free.bottom, height - credits.top) };
  return free;
}

/** The opening title's words and buttons, without the shading around them. */
function introBox(shell: HTMLElement, boxOf: (element: HTMLElement | null) => Box | null): Box | null {
  const element = shell.querySelector<HTMLElement>('.intro');
  const intro = boxOf(element);
  const headline = element?.querySelector<HTMLElement>('h2');
  if (!element || !intro || !headline) return null;
  const across = [...element.children].map((child) => (child as HTMLElement).offsetLeft + (child as HTMLElement).offsetWidth);
  return { ...intro, top: intro.top + headline.offsetTop, right: Math.min(INTRO_PX, intro.left + Math.max(...across)) };
}

const differ = (a: Insets, b: Insets) => (Object.keys(a) as (keyof Insets)[]).some((side) => Math.abs(a[side] - b[side]) >= REFRAME_PX);

const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Share of a gap closed in `dt` seconds, whatever the frame rate. */
const damping = (dt: number, settleS: number) => 1 - Math.exp(-dt / settleS);

/** Pixels per unit of tangent at the centre of the view. */
function focalLength(width: number, height: number): number {
  return Math.max(width, height) / 2 / Math.tan(FIELD_OF_VIEW / 2);
}

/** The part of the canvas a move composes for. */
export interface Stage {
  /** Size of the uncovered area. */
  width: number;
  height: number;
  /** How far the centre of that area lies right of and above the centre of the canvas. */
  right: number;
  above: number;
  focal: number;
}

export function stageOf(width: number, height: number, inset: Insets): Stage {
  return {
    width: Math.max(100, width - inset.left - inset.right),
    height: Math.max(100, height - inset.top - inset.bottom),
    right: (inset.left - inset.right) / 2,
    above: (inset.bottom - inset.top) / 2,
    focal: focalLength(width, height),
  };
}

/** Turns a camera so that what it was centred on sits in the middle of the uncovered area. */
const compose = (frame: CameraFrame, stage: Stage, lift = 0): CameraFrame =>
  offCentre(frame, Math.atan(stage.right / stage.focal), Math.atan((stage.above + lift) / stage.focal));

/** The same for a camera circling a place, turned about the line to it so that the horizon stays level. */
function composeLevel(frame: CameraFrame, up: Cartesian3, right: number, above: number): CameraFrame {
  const aside = offCentre(frame, right, above);
  // Exact near the horizon, and fading out towards straight down, where no turn is right.
  const climb = Cartesian3.dot(frame.direction, up);
  return aboutAxis(aside, frame.direction, Math.tan(right) * climb * Math.sqrt(Math.max(0, 1 - climb * climb)), false);
}

/** Height above the globe at which the whole disc fits the uncovered area with room around it. */
export function wholeGlobeHeight(stage: Stage): number {
  const side = Math.min(stage.width, stage.height);
  const discPx = (side / 2) * (side < TIGHT_PX ? GLOBE_FILL_TIGHT : GLOBE_FILL);
  return Math.min(MAX_HEIGHT_M, GLOBE_RADIUS_M / Math.sin(Math.atan(discPx / stage.focal)) - GLOBE_RADIUS_M);
}

/** The place whose hemisphere shows the most traffic, preferring those that also show dusk or dawn. */
export function busiestCentre(state: FleetState): [longitude: number, latitude: number] | null {
  const normals: Vec3[] = [];
  const stride = Math.max(1, Math.floor(state.source.length / 4000));
  for (let slot = 0; slot < state.source.length; slot += stride) {
    if (state.source[slot] === HIDDEN) continue;
    const at = slot * 3;
    const size = Math.hypot(state.position[at], state.position[at + 1], state.position[at + 2]) || 1;
    normals.push([state.position[at] / size, state.position[at + 1] / size, state.position[at + 2] / size]);
  }
  if (!normals.length) return null;
  const sun = toNormal(...subsolarPoint(state.time * 1000));
  let best: [number, number] | null = null;
  let most = -1;
  for (const latitude of [14, 24, 34]) {
    for (let longitude = -180; longitude < 180; longitude += 6) {
      const [x, y, z] = toNormal(longitude, latitude);
      let seen = 0;
      for (const n of normals) seen += Math.max(0, n[0] * x + n[1] * y + n[2] * z) ** 2;
      const fromSun = Math.acos(clamp(sun[0] * x + sun[1] * y + sun[2] * z, -1, 1)) / DEG;
      const score = seen * (1 - 0.7 * clamp(Math.abs(fromSun - 88) / 60, 0, 1));
      if (score > most) {
        most = score;
        best = [longitude, latitude];
      }
    }
  }
  return best;
}

/** Straight down on the middle of a route, high enough that both ends clear the interface. */
export function routeFrame(origin: [number, number], destination: [number, number], stage: Stage): CameraFrame {
  const [longitude, latitude] = greatCirclePoints(origin, destination, 3)[1];
  const half = distanceM(origin, destination) / EARTH_RADIUS_M / 2;
  const a = toNormal(...origin);
  const b = toNormal(...destination);
  const lon = longitude * DEG;
  const eastward = Math.abs((b[1] - a[1]) * Math.cos(lon) - (b[0] - a[0]) * Math.sin(lon));
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
  const across = clamp(eastward / chord, 0, 1);
  const along = Math.sqrt(1 - across * across);
  const reach = 0.74 * Math.min(stage.width / 2 / Math.max(across, 1e-3), stage.height / 2 / Math.max(along, 1e-3));
  const fits = EARTH_RADIUS_M * (Math.cos(half) + (Math.sin(half) * stage.focal) / reach);
  // Past a quarter of the globe the ends would sit on the limb, so back away until they show.
  const overLimb = (EARTH_RADIUS_M / Math.max(0.12, Math.cos(half))) * 1.05;
  const altitude = clamp(Math.max(fits, half > 0.4 ? overLimb : 0) - EARTH_RADIUS_M, 60_000, MAX_HEIGHT_M);
  return compose(frameOver(longitude, latitude, altitude, 0, -90), stage);
}

/** Behind an aircraft and 900 km above it, far enough back that the horizon curves across the top. */
export function behindFrame(at: { longitude: number; latitude: number; altitudeM: number; headingDeg: number }): CameraFrame {
  const base = EARTH_RADIUS_M + at.altitudeM;
  const drop = Math.sin(BEHIND_ELEVATION_DEG * DEG) * base;
  const range = Math.sqrt(drop ** 2 + (base + FOLLOW_VIEW_HEIGHT_M) ** 2 - base ** 2) - drop;
  return frameOf({
    focus: toNormal(at.longitude, at.latitude),
    focusHeight: at.altitudeM,
    range,
    heading: at.headingDeg,
    pitch: -BEHIND_ELEVATION_DEG,
    lean: 0,
  });
}

/** Turns a camera about an axis through the origin, with or without carrying its position. */
function aboutAxis(frame: CameraFrame, axis: Cartesian3, radians: number, carry: boolean): CameraFrame {
  const rotation = Matrix3.fromQuaternion(Quaternion.fromAxisAngle(axis, radians));
  const turned = (vector: Cartesian3) => Matrix3.multiplyByVector(rotation, vector, new Cartesian3());
  return { position: carry ? turned(frame.position) : frame.position, direction: turned(frame.direction), up: turned(frame.up) };
}

/** How a followed aircraft is held: its distance, and how far from the centre of the view it sits, in radians. */
interface Lens {
  range: number;
  wanted: number;
  side: number;
  rise: number;
}

interface Target {
  position: Cartesian3;
  heading: number;
  bank: number;
  height: number;
}

/** A move in progress. Its end is asked for every frame, because a followed aircraft keeps flying. */
interface Move {
  from: CameraPose;
  end: () => CameraPose | null;
  startedAt: number | null;
  seconds: number;
  /** Holds the camera at the end while the end itself is still being adjusted. */
  settled?: () => boolean;
  done?: () => void;
}

/** `locate` returns where an aircraft is now, for moves that target one. */
export function createCameraDirector(
  viewer: Viewer,
  locate: (icao24: string) => { longitude: number; latitude: number; altitudeM: number; headingDeg: number } | null,
): CameraDirector {
  const { camera, scene, canvas } = viewer;
  const controller = scene.screenSpaceCameraController;
  const abort = new AbortController();

  let reduced = false;
  let move: Move | null = null;
  /** Turning on the spot, which a path between two focuses cannot describe. */
  let turn: { frame: CameraFrame; degrees: number; startedAt: number | null; seconds: number } | null = null;
  /** Where a run of zoom steps is heading, so quick clicks add up. */
  let zoomingTo: CameraPose | null = null;

  let mode: FollowMode = 'free';
  let slot = -1;
  let slotChanged = false;
  let locked = false;
  /** Flying to the followed aircraft, not yet holding on to it. */
  let entering = false;
  /** False while the chase camera still has smoothing left to play out. */
  let settled = true;
  /** Set when an explicit move takes the camera from a followed aircraft. */
  let suspended = false;
  let target: Target | null = null;
  const chase = { heading: 0, bank: 0, range: CHASE_RANGE_M, wanted: CHASE_RANGE_M, yaw: 0, lift: 0, side: 0, rise: 0 };
  /** Where the flight to an orbited aircraft ends. The buttons may still change it on the way. */
  const orbit = { heading: 0, wantedHeading: 0, pitch: 0, range: 1, wanted: 1, side: 0, rise: 0 };
  /** Where the orbiting camera was left, relative to the aircraft; a drag moves it from there. */
  const held = new Cartesian3();
  const pointers = new Map<number, { x: number; y: number }>();

  let autoRotate = false;
  let spin = 0;
  let lastInput = -Infinity;
  let lastTick = performance.now();
  /** True until the visitor or the interface first moves the camera. */
  let opening = true;
  /** The layout the whole-globe view was framed for, while that view is still showing. */
  let framedFor: { size: string; insets: Insets } | null = null;
  let traffic: FleetState | null = null;

  controller.minimumZoomDistance = MIN_HEIGHT_M;
  controller.maximumZoomDistance = MAX_HEIGHT_M;
  controller.maximumTiltAngle = Math.PI / 2;
  controller.enableCollisionDetection = true;
  controller.inertiaSpin = 0.92;
  controller.inertiaTranslate = 0.9;
  controller.inertiaZoom = 0.84;

  const size = (): [number, number] => [canvas.clientWidth || 1368, canvas.clientHeight || 812];
  const stage = () => stageOf(...size(), interfaceInsets(canvas));

  const currentFrame = (): CameraFrame => ({
    position: Cartesian3.clone(camera.positionWC),
    direction: Cartesian3.clone(camera.directionWC),
    up: Cartesian3.clone(camera.upWC),
  });

  const applyFrame = (frame: CameraFrame) => {
    if (!Matrix4.equals(camera.transform, Matrix4.IDENTITY)) camera.lookAtTransform(Matrix4.IDENTITY);
    Cartesian3.clone(frame.position, camera.position);
    Cartesian3.normalize(frame.direction, camera.direction);
    Cartesian3.cross(camera.direction, frame.up, camera.right);
    Cartesian3.normalize(camera.right, camera.right);
    Cartesian3.cross(camera.right, camera.direction, camera.up);
    scene.requestRender();
  };

  /** Describes a camera by the globe under its centre, or the nearest point to it when it looks past. */
  const describe = (frame: CameraFrame, shell = 0): CameraPose => {
    const passing = -Cartesian3.dot(frame.position, frame.direction);
    return poseOf(frame, distanceToShell(frame, shell) ?? Math.max(1000, passing));
  };

  /** Lets go of a followed aircraft without moving the camera. */
  const release = () => {
    if (!Matrix4.equals(camera.transform, Matrix4.IDENTITY)) camera.lookAtTransform(Matrix4.IDENTITY);
    camera.constrainedAxis = undefined as unknown as Cartesian3;
    controller.enableInputs = true;
    controller.enableZoom = true;
    controller.minimumZoomDistance = MIN_HEIGHT_M;
    locked = false;
    pointers.clear();
  };

  const settleAtOnce = () => {
    const pose = move?.end();
    const done = move?.done;
    move = null;
    if (pose) applyFrame(frameOf(pose));
    done?.();
  };

  const travel = (end: () => CameraPose | null, options: { shell?: number } & Partial<Pick<Move, 'seconds' | 'settled' | 'done'>> = {}) => {
    const to = end();
    if (!to) return;
    const frame = currentFrame();
    release();
    turn = null;
    zoomingTo = null;
    framedFor = null;
    opening = false;
    spin = 0;
    const from = describe(frame, options.shell);
    const seconds = options.seconds ?? clamp(pathBetween(from, to).length * 0.75, MIN_MOVE_S, MAX_MOVE_S);
    entering = false;
    move = { from, end, startedAt: null, seconds: reduced ? 0 : seconds, settled: options.settled, done: options.done };
    if (move.seconds <= 0) settleAtOnce();
    scene.requestRender();
  };

  /** A move the interface asked for, which outranks following. */
  const goTo = (frame: CameraFrame, seconds?: number) => {
    if (mode !== 'free') suspended = true;
    const pose = describe(frame);
    travel(() => pose, { seconds });
  };

  const placeBelow = (): [number, number] => placeOf(normalOf(camera.positionWC).normal);
  const homeCentre = (): [number, number] => (traffic && busiestCentre(traffic)) ?? [placeBelow()[0], 24];
  const homeFrame = (centre: [number, number]): CameraFrame => {
    const now = stage();
    return compose(frameOver(...centre, wholeGlobeHeight(now), 0, -90), now);
  };

  const layout = () => ({ size: size().join(), insets: interfaceInsets(canvas) });

  /** Frames the whole globe, and keeps it framed as panels open and the window changes. */
  const frameGlobe = (centre?: [number, number], seconds?: number) => {
    const place = centre ?? homeCentre();
    if (mode !== 'free') suspended = true;
    travel(() => describe(homeFrame(place)), {
      seconds,
      done: () => {
        framedFor = layout();
      },
    });
  };

  /** How far to look past the aircraft so it sits in the uncovered area, in radians. */
  const uncovered = () => {
    const now = stage();
    return { side: Math.atan(now.right / now.focal), rise: Math.atan(now.above / now.focal) };
  };

  /** Behind and above the aircraft, looking past it at the horizon. */
  const chasePose = (at: Target): CameraPose => {
    const lowest = at.height > chase.range ? -35 : 3;
    const elevation = clamp(CHASE_ELEVATION_DEG + chase.lift, lowest, 88);
    const { normal, height } = normalOf(at.position);
    const watching = frameOf({
      focus: normal, focusHeight: height, range: chase.range, heading: chase.heading + chase.yaw, pitch: -elevation, lean: 0,
    });
    const raised = offCentre(watching, chase.side, chase.rise - CHASE_LOOK_ABOVE_DEG * DEG);
    // A trace of the aircraft's bank gives turns some weight while the horizon stays near level.
    const lean = chase.bank * 0.12 * DEG;
    const side = Cartesian3.cross(raised.direction, raised.up, new Cartesian3());
    const up = Cartesian3.add(
      Cartesian3.multiplyByScalar(raised.up, Math.cos(lean), new Cartesian3()),
      Cartesian3.multiplyByScalar(side, Math.sin(lean), side),
      side,
    );
    return poseOf({ ...raised, up }, chase.range);
  };

  const orbitPose = (at: Target): CameraPose => {
    const { normal, height } = normalOf(at.position);
    const { heading, pitch, range, side, rise } = orbit;
    const watching = frameOf({ focus: normal, focusHeight: height, range, heading, pitch, lean: 0 });
    return poseOf(composeLevel(watching, new Cartesian3(...normal), side, rise), range);
  };

  /** Puts the orbiting camera at `local`, in the horizon frame of the aircraft, which keeps its place on screen. */
  const orbitFrom = (at: Target, local: Cartesian3) => {
    camera.lookAtTransform(Transforms.eastNorthUpToFixedFrame(at.position), local);
    const centred = { position: camera.position, direction: camera.direction, up: camera.up };
    const { direction, up } = composeLevel(centred, Cartesian3.UNIT_Z, orbit.side, orbit.rise);
    Cartesian3.clone(direction, camera.direction);
    Cartesian3.clone(up, camera.up);
    Cartesian3.cross(direction, up, camera.right);
    Cartesian3.clone(camera.position, held);
    scene.requestRender();
  };

  const lockOrbit = () => {
    if (!target) return;
    const inverse = Matrix4.inverseTransformation(Transforms.eastNorthUpToFixedFrame(target.position), new Matrix4());
    orbitFrom(target, Matrix4.multiplyByPoint(inverse, camera.positionWC, new Cartesian3()));
    // The local vertical, so dragging circles the aircraft without rolling the horizon.
    camera.constrainedAxis = Cartesian3.clone(Cartesian3.UNIT_Z);
    // Cesium would zoom along the line of sight, which passes the aircraft by.
    controller.enableZoom = false;
    controller.minimumZoomDistance = ORBIT_RANGE_LIMITS_M[0];
    controller.enableInputs = true;
    entering = false;
    locked = true;
  };

  /** Flies to a followed aircraft, then holds on to it. */
  const enterFollow = (now: Target) => {
    const latest = () => target ?? now;
    const shell = now.height;
    if (mode === 'chase') {
      Object.assign(chase, { heading: now.heading, bank: 0, range: chase.wanted, yaw: 0, lift: 0, ...uncovered() });
      travel(() => chasePose(latest()), {
        shell,
        done: () => {
          controller.enableInputs = false;
          entering = false;
          locked = true;
          settled = false;
        },
      });
    } else {
      const view = describe(currentFrame(), shell);
      const near = Cartesian3.distance(camera.positionWC, now.position);
      const close = near < ORBIT_ARRIVAL_M[1];
      orbit.range = orbit.wanted = clamp(near, ...ORBIT_ARRIVAL_M);
      // From afar, stand off to one side: from straight behind, the path hides behind the aircraft.
      orbit.heading = orbit.wantedHeading = close ? view.heading : now.heading + 48;
      orbit.pitch = close ? clamp(view.pitch, -70, -8) : -17;
      Object.assign(orbit, uncovered());
      travel(() => orbitPose(latest()), {
        shell,
        settled: () => Math.abs(orbit.wanted / orbit.range - 1) < 0.005 && Math.abs(headingDelta(orbit.heading, orbit.wantedHeading)) < 0.1,
        done: lockOrbit,
      });
    }
    entering = !locked;
  };

  const readTarget = (state: FleetState): Target | null => {
    if (slot < 0 || slot >= state.source.length || state.source[slot] === HIDDEN) return null;
    const at = slot * 3;
    return {
      position: new Cartesian3(state.position[at], state.position[at + 1], state.position[at + 2]),
      heading: state.headingDeg[slot],
      bank: state.bankDeg[slot],
      height: state.altitudeM[slot],
    };
  };

  const lens = (): Lens => (mode === 'chase' ? chase : orbit);
  /** Whether an aircraft has yet to reach its wanted distance or the middle of the uncovered area. */
  const adrift = ({ range, wanted, side, rise }: Lens): boolean => {
    const middle = uncovered();
    return Math.abs(wanted / range - 1) > 0.001 || Math.abs(middle.side - side) + Math.abs(middle.rise - rise) > 0.0005;
  };
  /** Returns true once there. */
  const easeLens = (aim: Lens, dt: number): boolean => {
    if (!adrift(aim)) return true;
    const { side, rise } = uncovered();
    const elapsed = reduced ? Infinity : dt;
    aim.range *= Math.exp(Math.log(aim.wanted / aim.range) * damping(elapsed, 0.18));
    aim.side += (side - aim.side) * damping(elapsed, 0.4);
    aim.rise += (rise - aim.rise) * damping(elapsed, 0.4);
    return false;
  };

  const holdOrbit = (at: Target, moved: boolean, dt: number) => {
    const inPlace = easeLens(orbit, dt);
    // Cesium takes the camera out of this frame and back again, which leaves a trace of rounding.
    if (!moved && inPlace && Cartesian3.equalsEpsilon(camera.position, held, 1e-9)) return;
    const reach = orbit.range / Cartesian3.magnitude(camera.position);
    orbitFrom(at, Cartesian3.multiplyByScalar(camera.position, reach, new Cartesian3()));
  };

  /** Returns true once the smoothing has run its course. */
  const holdChase = (at: Target, dt: number): boolean => {
    const turnLeft = headingDelta(chase.heading, at.heading);
    chase.heading += turnLeft * damping(dt, 0.7);
    chase.bank += (at.bank - chase.bank) * damping(dt, 0.9);
    const inPlace = easeLens(chase, dt);
    if (pointers.size === 0) {
      chase.yaw *= 1 - damping(dt, 1.1);
      chase.lift *= 1 - damping(dt, 1.1);
    }
    const moving = !inPlace || Math.abs(turnLeft) > 0.02 || Math.abs(at.bank - chase.bank) > 0.05
      || Math.abs(chase.yaw) + Math.abs(chase.lift) > 0.02;
    applyFrame(frameOf(chasePose(at)));
    return !moving;
  };

  const follow = (state: FleetState, moved: boolean, dt: number) => {
    const latest = readTarget(state);
    const previous = target;
    target = latest;
    if (!latest) {
      if (!locked && !entering) return;
      move = null;
      entering = false;
      release();
      return;
    }
    // A refreshed fleet may give the same aircraft another slot; only a real change of subject flies.
    const jumped = locked && slotChanged && previous && Cartesian3.distance(previous.position, latest.position) > 20_000;
    slotChanged = false;
    if (jumped || (!locked && !entering)) {
      enterFollow(latest);
    } else if (entering) {
      chase.heading = latest.heading;
      orbit.heading += headingDelta(orbit.heading, orbit.wantedHeading) * damping(dt, 0.4);
      easeLens(lens(), dt);
    } else if (mode === 'orbit') {
      holdOrbit(latest, moved, dt);
    } else if (moved || !settled || adrift(chase)) {
      settled = holdChase(latest, dt);
      if (!settled) scene.requestRender();
    }
  };

  const advanceMove = (now: number) => {
    if (!move) return;
    move.startedAt ??= now;
    const t = move.seconds > 0 ? (now - move.startedAt) / 1000 / move.seconds : 1;
    if (reduced || (t >= 1 && (move.settled?.() ?? true))) {
      settleAtOnce();
      return;
    }
    const to = move.end();
    if (!to) {
      move = null;
      return;
    }
    applyFrame(frameOf(pathBetween(move.from, to).at(smoother(Math.min(1, t)))));
  };

  const advanceTurn = (now: number) => {
    if (!turn) return;
    turn.startedAt ??= now;
    const t = turn.seconds > 0 ? clamp((now - turn.startedAt) / 1000 / turn.seconds, 0, 1) : 1;
    const { frame, degrees } = turn;
    if (t >= 1) turn = null;
    // A right-handed turn about the vertical is anticlockwise on the compass.
    applyFrame(aboutAxis(frame, new Cartesian3(...normalOf(frame.position).normal), -degrees * smoother(t) * DEG, false));
  };

  const advanceRotation = (now: number, dt: number) => {
    const idle = now - lastInput > ROTATE_RESUMES_MS;
    const wanted = autoRotate && idle && !move && !turn && mode === 'free' ? 1 : 0;
    if (wanted === 0 && (spin < 0.002 || move || turn || mode !== 'free' || !idle)) {
      spin = 0;
      return;
    }
    spin += (wanted - spin) * damping(dt, 0.8);
    const { height } = normalOf(camera.positionWC);
    const rate = ROTATE_DEG_PER_S * clamp(height / 15_000_000, 0.0002, 1);
    applyFrame(aboutAxis(currentFrame(), Cartesian3.UNIT_Z, spin * rate * dt * DEG, true));
  };

  /** Any sign of the visitor holds the slow drift for a while. */
  const noteInput = () => {
    lastInput = performance.now();
  };
  /** Touching the globe takes over from a move in progress, except while catching up with an aircraft. */
  const takeOver = () => {
    noteInput();
    opening = false;
    framedFor = null;
    if (!move && !turn) return;
    if (mode !== 'free' && !suspended) return;
    move = null;
    turn = null;
    zoomingTo = null;
  };

  const following = () => mode !== 'free' && (locked || entering);
  const disturb = () => {
    settled = false;
    scene.requestRender();
  };
  const zoomBy = (factor: number) => {
    const aim = lens();
    aim.wanted = clamp(aim.wanted * factor, ...(mode === 'chase' ? CHASE_RANGE_LIMITS_M : ORBIT_RANGE_LIMITS_M));
    disturb();
  };
  const { signal } = abort;
  canvas.addEventListener('pointerdown', (event) => {
    takeOver();
    if (following()) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }, { signal });
  canvas.addEventListener('wheel', (event) => {
    takeOver();
    if (!following()) return;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(clamp(pixels, -400, 400) * 0.0014));
  }, { signal, passive: true });
  canvas.addEventListener('pointermove', noteInput, { signal, passive: true });
  window.addEventListener('pointermove', (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const others = [...pointers].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
    if (others.length) {
      const was = Math.hypot(before.x - others[0].x, before.y - others[0].y);
      const is = Math.hypot(event.clientX - others[0].x, event.clientY - others[0].y);
      if (was > 0 && is > 0) zoomBy(was / is);
    } else if (mode === 'orbit') {
      // Cesium turns the camera about the aircraft. The right button zooms, as it does over the open globe.
      if (event.buttons & 2) zoomBy(Math.exp((before.y - event.clientY) * 0.006));
    } else {
      chase.yaw = headingDelta(0, chase.yaw + (event.clientX - before.x) * 0.35);
      chase.lift = clamp(chase.lift + (event.clientY - before.y) * 0.25, -48, 75);
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    disturb();
  }, { signal, passive: true });
  const letGo = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId)) disturb();
  };
  window.addEventListener('pointerup', letGo, { signal });
  window.addEventListener('pointercancel', letGo, { signal });
  window.addEventListener('pointerdown', noteInput, { signal, passive: true });
  window.addEventListener('wheel', noteInput, { signal, passive: true });
  window.addEventListener('touchstart', noteInput, { signal, passive: true });
  window.addEventListener('keydown', noteInput, { signal });

  // Before any traffic is known, open on the evening side of the globe and a little further out,
  // so that arriving at the busiest hemisphere reads as a slow approach.
  {
    const [sunLongitude] = subsolarPoint(JulianDate.toDate(viewer.clock.currentTime).getTime());
    const frame = homeFrame([sunLongitude + 62, 20]);
    const back = Cartesian3.multiplyByScalar(frame.position, 1.12, new Cartesian3());
    applyFrame({ ...frame, position: back });
  }

  return {
    flyTo(view: CameraView, seconds) {
      goTo(frameOver(
        view.longitude, view.latitude, clamp(view.height, MIN_HEIGHT_M, MAX_HEIGHT_M), view.heading ?? 0, view.pitch ?? -90,
      ), seconds);
    },
    flyOver({ longitude, latitude, height }) {
      const now = stage();
      const room = Math.min(now.width, now.height) / now.focal;
      const higher = clamp(height * Math.max(1, LARGE_ROOM / room), MIN_HEIGHT_M, MAX_HEIGHT_M);
      goTo(compose(frameOver(longitude, latitude, higher, 0, -90), now));
    },
    flyToFlight(icao24) {
      if (!locate(icao24)) return;
      const now = stage();
      if (mode !== 'free') suspended = true;
      let last: CameraPose | null = null;
      travel(() => {
        const at = locate(icao24);
        if (!at) return last;
        last = describe(compose(behindFrame(at), now, now.height * 0.07));
        return last;
      });
    },
    viewRoute(flight: Flight) {
      const origin = flight.detail?.originCoordinates;
      const destination = flight.detail?.destinationCoordinates;
      if (origin && destination) goTo(routeFrame(origin, destination, stage()));
    },
    home: () => frameGlobe(),
    northUp() {
      if (entering && mode === 'orbit') {
        // The view looks past the aircraft, so its heading is not quite the bearing of the aircraft.
        if (target) orbit.wantedHeading = orbit.heading - orbitPose(target).heading;
        return;
      }
      const frame = currentFrame();
      const heading = poseOf(frame, 0).heading;
      const degrees = headingDelta(heading, 0);
      if (Math.abs(degrees) < 0.05 || (mode === 'chase' && !suspended)) return;
      if (mode === 'orbit' && locked) {
        // Circle to the south side, so the aircraft stays in its place on screen.
        if (target) orbitFrom(target, Matrix3.multiplyByVector(Matrix3.fromRotationZ(-degrees * DEG), camera.position, new Cartesian3()));
        return;
      }
      release();
      move = null;
      zoomingTo = null;
      opening = false;
      framedFor = null;
      turn = { frame, degrees, startedAt: null, seconds: reduced ? 0 : clamp(Math.abs(degrees) / 120, 0.5, 1.2) };
      if (reduced) advanceTurn(performance.now());
      scene.requestRender();
    },
    zoom(factor) {
      if (!(factor > 0)) return;
      if (following()) {
        zoomBy(factor);
        return;
      }
      const frame = zoomingTo ? frameOf(zoomingTo) : currentFrame();
      const { normal, height } = normalOf(frame.position);
      const next = clamp(height * factor, MIN_HEIGHT_M, MAX_HEIGHT_M);
      const distance = distanceToShell(frame);
      let pose: CameraPose;
      if (distance === null) {
        pose = describe({ ...frame, position: pointAt(normal, next) });
      } else {
        const here = poseOf(frame, distance);
        pose = { ...here, range: (here.range * next) / Math.max(1, height) };
      }
      travel(() => pose, { seconds: 0.45 });
      zoomingTo = move ? pose : null;
    },
    currentView() {
      const position = camera.positionWC;
      if (!position || !Number.isFinite(position.x) || Cartesian3.magnitudeSquared(position) === 0) return null;
      const { normal, height } = normalOf(position);
      const [longitude, latitude] = placeOf(normal);
      const pose = poseOf(currentFrame(), 0);
      return { longitude, latitude, height, heading: (pose.heading + 360) % 360, pitch: pose.pitch };
    },
    setReducedMotion(value) {
      reduced = value;
      if (value) scene.requestRender();
    },
    setAutoRotate(on) {
      if (on && !autoRotate) lastInput = -Infinity;
      autoRotate = on;
      scene.requestRender();
    },
    setFollow(wantedMode, nextSlot) {
      // With nothing to follow, a move already asked for (home, on closing a flight) must run on.
      const nextMode = nextSlot < 0 ? 'free' : wantedMode;
      const changed = nextMode !== mode || nextSlot !== slot;
      if (!changed) return;
      const sameMode = nextMode === mode;
      slot = nextSlot;
      if (nextMode === 'free') {
        if (mode !== 'free' && !suspended) {
          move = null;
          entering = false;
          release();
        }
        mode = 'free';
        suspended = false;
        target = null;
        scene.requestRender();
        return;
      }
      mode = nextMode;
      suspended = false;
      opening = false;
      if (!sameMode) chase.wanted = CHASE_RANGE_M;
      if (!sameMode) locked = entering = false;
      slotChanged = true;
      scene.requestRender();
    },
    update(state) {
      const now = performance.now();
      // Capped so that returning to a background tab does not lurch.
      const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000));
      lastTick = now;
      if (state) traffic = state;

      if (opening && state?.source.some((source) => source !== HIDDEN)) frameGlobe(undefined, MAX_MOVE_S);
      if (framedFor && !move) {
        const { size: sized, insets } = layout();
        if (framedFor.size !== sized) frameGlobe(placeBelow(), 0);
        else if (differ(framedFor.insets, insets)) frameGlobe(placeBelow(), 0.9);
      }

      if (mode !== 'free' && !suspended && traffic) follow(traffic, state !== null, dt);
      advanceMove(now);
      advanceTurn(now);
      advanceRotation(now, dt);
      if (move || turn || spin > 0) scene.requestRender();
      if (!move) zoomingTo = null;
    },
    destroy() {
      abort.abort();
      move = null;
      turn = null;
      if (!viewer.isDestroyed()) release();
    },
  };
}
