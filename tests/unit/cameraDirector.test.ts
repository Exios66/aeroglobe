import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cartesian3, JulianDate, Matrix3, Matrix4, type Viewer } from 'cesium';
import { busiestCentre, createCameraDirector, routeFrame, stageOf, wholeGlobeHeight, type CameraDirector } from '../../src/globe/cameraDirector';
import { distanceToShell, frameOf, frameOver, normalOf, pathBetween, placeOf, pointAt, poseOf, type CameraFrame } from '../../src/globe/cameraPath';
import { HIDDEN, RECORDED, type FleetState } from '../../src/sim/fleet';
import { DEG, headingDelta, toNormal } from '../../src/sim/geodesy';
import type { Flight } from '../../src/types/flight';
import { globePage, place } from '../helpers/globePage';

const NONE = { left: 0, top: 0, right: 0, bottom: 0 };

/** Where a point lands on screen, in pixels right of and above the centre; null when behind. */
function onScreen(frame: CameraFrame, point: Cartesian3, focal: number): [number, number] | null {
  const right = Cartesian3.cross(frame.direction, frame.up, new Cartesian3());
  const to = Cartesian3.subtract(point, frame.position, new Cartesian3());
  const depth = Cartesian3.dot(to, frame.direction);
  return depth <= 0 ? null : [(Cartesian3.dot(to, right) / depth) * focal, (Cartesian3.dot(to, frame.up) / depth) * focal];
}

function fleetState(aircraft: { lon: number; lat: number; altitude?: number; heading?: number; hidden?: boolean }[]): FleetState {
  const count = aircraft.length;
  const state: FleetState = {
    time: Date.UTC(2026, 10, 8, 19) / 1000,
    source: new Uint8Array(count), position: new Float64Array(count * 3), tail: new Float64Array(count * 3),
    altitudeM: new Float32Array(count), headingDeg: new Float32Array(count), pitchDeg: new Float32Array(count),
    bankDeg: new Float32Array(count), onGround: new Uint8Array(count), certainty: new Float32Array(count),
  };
  aircraft.forEach(({ lon, lat, altitude = 10_000, heading = 90, hidden }, slot) => {
    state.source[slot] = hidden ? HIDDEN : RECORDED;
    const at = pointAt(toNormal(lon, lat), altitude);
    state.position.set([at.x, at.y, at.z], slot * 3);
    state.altitudeM[slot] = altitude;
    state.headingDeg[slot] = heading;
  });
  return state;
}

describe('camera poses', () => {
  it.each([
    ['straight down', frameOver(10, 50, 1_000_000, 0, -90)],
    ['turned and oblique', frameOver(-120, 30, 200_000, 215, -35)],
    ['near a pole', frameOver(40, 89.5, 3_000_000, 70, -80)],
  ])('survive a round trip: %s', (_name, frame) => {
    const back = frameOf(poseOf(frame, distanceToShell(frame)!));
    expect(Cartesian3.distance(back.position, frame.position)).toBeLessThan(0.01);
    expect(Cartesian3.dot(back.direction, frame.direction)).toBeCloseTo(1, 10);
    expect(Cartesian3.dot(back.up, frame.up)).toBeCloseTo(1, 10);
  });
});

describe('pathBetween', () => {
  const over = (lon: number, lat: number, height: number, heading = 0) => {
    const frame = frameOver(lon, lat, height, heading, -90);
    return poseOf(frame, distanceToShell(frame)!);
  };

  it('crosses the antimeridian the short way', () => {
    const [longitude] = placeOf(pathBetween(over(170, 0, 1e6), over(-170, 0, 1e6)).at(0.5).focus);
    expect(Math.abs(longitude)).toBeCloseTo(180, 3);
  });

  it('rises to cross an ocean and stays level for a short hop', () => {
    const far = pathBetween(over(0, 50, 5e5), over(-75, 40, 5e5)).at(0.5).range;
    const near = pathBetween(over(0, 50, 5e5), over(0.2, 50, 5e5)).at(0.5).range;
    expect(far).toBeGreaterThan(2e6);
    expect(near).toBeLessThan(5.2e5);
  });

  it('never jumps, and keeps north steady while crossing near a pole', () => {
    const path = pathBetween(over(0, 80, 2e6), over(170, 80, 2e6));
    let before = path.at(0);
    for (let i = 1; i <= 200; i++) {
      const next = path.at(i / 200);
      const a = frameOf(before);
      const b = frameOf(next);
      expect(Cartesian3.dot(a.up, b.up)).toBeGreaterThan(Math.cos(5 * DEG));
      before = next;
    }
    expect(headingDelta(before.heading, 0)).toBeCloseTo(0, 6);
  });
});

describe('framing', () => {
  it.each([[1368, 812], [390, 700], [2400, 1200]])('fits the whole globe in %i by %i', (width, height) => {
    const stage = stageOf(width, height, { ...NONE, top: 72 });
    const distance = 6_378_137 + wholeGlobeHeight(stage);
    const radius = Math.tan(Math.asin(6_378_137 / distance)) * stage.focal;
    expect(radius).toBeLessThan(Math.min(stage.width, stage.height) / 2);
    expect(radius).toBeGreaterThan(Math.min(stage.width, stage.height) * 0.35);
  });

  it.each([
    ['short', [2.55, 49.01], [-0.46, 51.47]],
    ['across the antimeridian', [139.78, 35.55], [-122.38, 37.62]],
    ['north to south', [-0.46, 51.47], [18.6, -33.97]],
  ] as [string, [number, number], [number, number]][])('shows both ends of a route: %s', (_name, origin, destination) => {
    const stage = stageOf(1368, 812, { left: 0, top: 72, right: 384, bottom: 0 });
    const frame = routeFrame(origin, destination, stage);
    for (const place of [origin, destination]) {
      const point = pointAt(toNormal(...place), 0);
      const [x, y] = onScreen(frame, point, stage.focal)!;
      expect(Math.abs(x - stage.right)).toBeLessThan(stage.width / 2);
      expect(Math.abs(y - stage.above)).toBeLessThan(stage.height / 2);
      const facing = Cartesian3.dot(Cartesian3.subtract(frame.position, point, new Cartesian3()), new Cartesian3(...toNormal(...place)));
      expect(facing).toBeGreaterThan(0);
    }
  });

  it('finds the busiest hemisphere, ignoring hidden aircraft', () => {
    const europe = Array.from({ length: 60 }, (_, i) => ({ lon: 5 + (i % 10), lat: 45 + (i % 6) }));
    const hidden = Array.from({ length: 300 }, () => ({ lon: 170, lat: -40, hidden: true }));
    const [longitude, latitude] = busiestCentre(fleetState([...europe, ...hidden]))!;
    expect(Math.abs(longitude - 10)).toBeLessThan(45);
    expect(latitude).toBeGreaterThan(20);
    expect(busiestCentre(fleetState(hidden))).toBeNull();
  });
});

describe('createCameraDirector', () => {
  let now = 0;
  let director: CameraDirector;
  let canvas: HTMLCanvasElement;
  const controller = { enableInputs: true, enableZoom: true, minimumZoomDistance: 0 };
  const requestRender = vi.fn();
  const aircraft = { longitude: 10, latitude: 50, altitudeM: 10_000, headingDeg: 90 };

  /** Enough of a Cesium camera to hold a pose, in the world frame or around an aircraft. */
  const camera = {
    position: new Cartesian3(), direction: new Cartesian3(), up: new Cartesian3(), right: new Cartesian3(),
    transform: Matrix4.clone(Matrix4.IDENTITY),
    get positionWC() { return Matrix4.multiplyByPoint(this.transform, this.position, new Cartesian3()); },
    get directionWC() { return Matrix4.multiplyByPointAsVector(this.transform, this.direction, new Cartesian3()); },
    get upWC() { return Matrix4.multiplyByPointAsVector(this.transform, this.up, new Cartesian3()); },
    lookAtTransform(transform: Matrix4, offset?: Cartesian3) {
      const world = { position: this.positionWC, direction: this.directionWC, up: this.upWC };
      const inverse = Matrix4.inverseTransformation(transform, new Matrix4());
      this.transform = Matrix4.clone(transform);
      if (offset) {
        this.position = Cartesian3.clone(offset);
        this.direction = Cartesian3.normalize(Cartesian3.negate(offset, new Cartesian3()), new Cartesian3());
        const right = Cartesian3.cross(this.direction, Cartesian3.UNIT_Z, new Cartesian3());
        this.up = Cartesian3.normalize(Cartesian3.cross(right, this.direction, new Cartesian3()), new Cartesian3());
      } else {
        this.position = Matrix4.multiplyByPoint(inverse, world.position, new Cartesian3());
        this.direction = Matrix4.multiplyByPointAsVector(inverse, world.direction, new Cartesian3());
        this.up = Matrix4.multiplyByPointAsVector(inverse, world.up, new Cartesian3());
      }
    },
  };

  const play = (seconds: number, state: FleetState | null = null) => {
    for (let t = 0; t < seconds; t += 0.05) {
      now += 50;
      director.update(state);
    }
  };
  const distanceTo = (state: FleetState) =>
    Cartesian3.distance(camera.positionWC, new Cartesian3(...state.position.slice(0, 3)));
  const facing = (state: FleetState) => {
    const to = Cartesian3.subtract(new Cartesian3(...state.position.slice(0, 3)), camera.positionWC, new Cartesian3());
    return Cartesian3.dot(Cartesian3.normalize(to, to), camera.directionWC);
  };

  beforeEach(() => {
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    canvas = document.createElement('canvas');
    camera.transform = Matrix4.clone(Matrix4.IDENTITY);
    controller.enableInputs = true;
    const viewer = {
      camera, canvas, isDestroyed: () => false,
      clock: { currentTime: JulianDate.fromDate(new Date(Date.UTC(2026, 10, 8, 19))) },
      scene: { screenSpaceCameraController: controller, requestRender },
    } as unknown as Viewer;
    director = createCameraDirector(viewer, () => aircraft);
  });

  afterEach(() => {
    director.destroy();
    vi.restoreAllMocks();
  });

  it('opens on the whole globe, then settles over the traffic once it is known', () => {
    expect(director.currentView()!.height).toBeGreaterThan(8e6);
    play(4, fleetState([{ lon: 10, lat: 50 }, { lon: 12, lat: 48 }]));
    const view = director.currentView()!;
    expect(view.height).toBeGreaterThan(8e6);
    expect(Math.abs(view.longitude - 10)).toBeLessThan(60);
  });

  it('leaves the camera alone once something else has moved it', () => {
    director.flyTo({ longitude: 100, latitude: -20, height: 500_000 }, 0);
    play(4, fleetState([{ lon: 10, lat: 50 }]));
    expect(director.currentView()).toMatchObject({ longitude: expect.closeTo(100, 5), latitude: expect.closeTo(-20, 5) });
  });

  it('reports the view it was asked for', () => {
    const view = { longitude: -30, latitude: 40, height: 80_000, heading: 210, pitch: -25 };
    director.flyTo(view);
    play(4);
    const now = director.currentView()!;
    for (const key of ['longitude', 'latitude', 'heading', 'pitch'] as const) expect(now[key]).toBeCloseTo(view[key], 4);
    expect(now.height).toBeCloseTo(view.height, 0);
  });

  it('looks along the flight from behind, some 900 km up', () => {
    director.setReducedMotion(true);
    director.flyToFlight('abc123');
    const view = director.currentView()!;
    expect(view.height).toBeGreaterThan(850_000);
    expect(view.height).toBeLessThan(950_000);
    expect(view.longitude).toBeLessThan(aircraft.longitude);
    expect(Math.abs(headingDelta(view.heading!, 90))).toBeLessThan(15);
    expect(view.pitch).toBeGreaterThan(-52);
    expect(view.pitch).toBeLessThan(-36);
  });

  it('moves at once under reduced motion', () => {
    director.setReducedMotion(true);
    director.flyTo({ longitude: 5, latitude: 6, height: 70_000 });
    expect(director.currentView()!.height).toBeCloseTo(70_000, 0);
  });

  it('adds up quick zoom steps and stays within its limits', () => {
    director.flyTo({ longitude: 0, latitude: 0, height: 1_000_000 }, 0);
    director.zoom(0.5);
    director.zoom(0.5);
    play(1);
    expect(director.currentView()!.height / 250_000).toBeCloseTo(1, 1);
    for (let i = 0; i < 40; i++) director.zoom(0.5);
    play(1);
    expect(director.currentView()!.height).toBeGreaterThan(240);
    for (let i = 0; i < 60; i++) director.zoom(2);
    play(1);
    expect(director.currentView()!.height).toBeLessThanOrEqual(55_000_001);
  });

  it('turns north up without leaving its place', () => {
    director.flyTo({ longitude: 20, latitude: 30, height: 300_000, heading: 140, pitch: -50 }, 0);
    director.northUp();
    play(2);
    const view = director.currentView()!;
    expect(headingDelta(view.heading!, 0)).toBeCloseTo(0, 4);
    expect(view).toMatchObject({ longitude: expect.closeTo(20, 5), latitude: expect.closeTo(30, 5), pitch: expect.closeTo(-50, 4) });
  });

  it('chases from close behind, follows turns gradually, and lets go without a jump', () => {
    play(4, fleetState([{ lon: 10, lat: 50 }]));
    director.setFollow('chase', 0);
    const state = fleetState([{ lon: 10, lat: 50, heading: 90 }]);
    play(5, state);
    expect(distanceTo(state)).toBeCloseTo(320, 0);
    expect(facing(state)).toBeGreaterThan(0.98);
    expect(director.currentView()!.heading).toBeCloseTo(90, 0);
    expect(controller.enableInputs).toBe(false);

    const turned = fleetState([{ lon: 10, lat: 50, heading: 120 }]);
    play(0.1, turned);
    expect(director.currentView()!.heading).toBeLessThan(105);
    play(6);
    expect(director.currentView()!.heading).toBeCloseTo(120, 0);

    const before = director.currentView()!;
    director.setFollow('free', 0);
    play(1);
    expect(director.currentView()).toEqual(before);
    expect(controller.enableInputs).toBe(true);
  });

  it('changes the chase distance with the wheel', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('chase', 0);
    play(5, state);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 400 }));
    play(3);
    expect(distanceTo(state)).toBeGreaterThan(500);
  });

  it.each([
    ['chase', 'zoom'], ['chase', 'northUp'], ['orbit', 'zoom'], ['orbit', 'northUp'],
  ] as const)('still holds the aircraft in %s after %s on the way there', (mode, button) => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow(mode, 0);
    play(1, state);
    if (button === 'zoom') director.zoom(0.5);
    else director.northUp();
    play(5, state);
    const wanted = { chase: { zoom: 160, northUp: 320 }, orbit: { zoom: 35_000, northUp: 70_000 } }[mode][button];
    expect(distanceTo(state) / wanted).toBeCloseTo(1, 1);
    const moved = fleetState([{ lon: 11, lat: 50 }]);
    play(0.1, moved);
    expect(distanceTo(moved) / wanted).toBeCloseTo(1, 1);
    expect(facing(moved)).toBeGreaterThan(0.98);
  });

  it('never jumps when a button is pressed on the way to an aircraft', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('orbit', 0);
    play(2.5, state);
    const before = distanceTo(state);
    director.zoom(0.5);
    director.northUp();
    play(0.05, state);
    const step = distanceTo(state) / before;
    expect(step).toBeLessThan(1);
    expect(step).toBeGreaterThan(0.7);
    play(3, state);
    expect(headingDelta(director.currentView()!.heading!, 0)).toBeCloseTo(0, 0);
  });

  it('finishes a zoom asked for just before it arrives', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('orbit', 0);
    let pressed = false;
    for (let i = 0; i < 100; i++) {
      play(0.05, state);
      if (!pressed && distanceTo(state) < 70_100) {
        director.zoom(0.5);
        pressed = true;
      }
    }
    expect(distanceTo(state) / 35_000).toBeCloseTo(1, 1);
  });

  it('takes up an aircraft again when it reappears, whatever was pressed while it was away', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('orbit', 0);
    play(5, state);
    play(0.1, fleetState([{ lon: 10, lat: 50, hidden: true }]));
    director.zoom(2);
    play(1);
    const back = fleetState([{ lon: 12, lat: 50 }]);
    play(5, back);
    expect(facing(back)).toBeCloseTo(1, 6);
  });

  it('keeps the visitor’s own angle on an orbited aircraft as it moves', () => {
    director.setFollow('orbit', 0);
    const state = fleetState([{ lon: 10, lat: 50 }]);
    play(5, state);
    const offset = Cartesian3.clone(camera.position);
    const moved = fleetState([{ lon: 11, lat: 50 }]);
    play(0.1, moved);
    expect(Cartesian3.distance(camera.position, offset)).toBeLessThan(1e-3);
    expect(facing(moved)).toBeCloseTo(1, 9);
  });

  describe('orbiting beside an open card', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    const stage = stageOf(390, 684, { ...NONE, top: 40, bottom: 300 });
    /** How far the aircraft is from the middle of the free area, in pixels. */
    const offMiddle = (now = state) => {
      const [x, y] = onScreen(
        { position: camera.positionWC, direction: camera.directionWC, up: camera.upWC },
        new Cartesian3(...now.position.slice(0, 3)), stage.focal,
      )!;
      return Math.hypot(x - stage.right, y - stage.above);
    };
    const tilt = () => poseOf({ position: camera.positionWC, direction: camera.directionWC, up: camera.upWC }, distanceTo(state)).lean;
    const openCard = (page = globePage({ width: 390, height: 684 }, 40, canvas)) => {
      page.shell.dataset.card = 'true';
      page.add('flight-card', { top: 384, width: 390, height: 300 });
    };

    it('puts the aircraft in the middle of the free area, without a jump on arrival', () => {
      openCard();
      director.setFollow('orbit', 0);
      play(1, state);
      let before = Cartesian3.clone(camera.directionWC);
      let largest = 0;
      for (let i = 0; i < 100; i++) {
        play(0.05, state);
        largest = Math.max(largest, Cartesian3.angleBetween(before, camera.directionWC));
        before = Cartesian3.clone(camera.directionWC);
      }
      expect(offMiddle()).toBeLessThan(1);
      expect(largest / DEG).toBeLessThan(5);
      const moved = fleetState([{ lon: 11, lat: 50 }]);
      play(0.1, moved);
      expect(offMiddle(moved)).toBeLessThan(1);
    });

    it('makes room for a card opened while the clock is stopped, then rests', () => {
      const page = globePage({ width: 390, height: 684 }, 40, canvas);
      director.setFollow('orbit', 0);
      play(5, state);
      expect(offMiddle()).toBeGreaterThan(100);
      openCard(page);
      play(4);
      expect(offMiddle()).toBeLessThan(1);
      requestRender.mockClear();
      camera.position.x += 1e-7;
      play(2);
      expect(requestRender).not.toHaveBeenCalled();
    });

    it('keeps the aircraft in its place, and the angle on it, through a zoom', () => {
      openCard();
      director.setFollow('orbit', 0);
      play(5, state);
      const bearing = Cartesian3.normalize(camera.position, new Cartesian3());
      expect(controller.enableZoom).toBe(false);
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -400 }));
      play(0.2);
      expect(offMiddle()).toBeLessThan(1);
      play(3);
      director.zoom(0.5);
      play(3);
      expect(distanceTo(state) / (70_000 * Math.exp(-0.56) * 0.5)).toBeCloseTo(1, 2);
      expect(offMiddle()).toBeLessThan(1);
      expect(Cartesian3.angleBetween(bearing, camera.position)).toBeLessThan(1e-6);
      director.setFollow('free', 0);
      expect(controller.enableZoom).toBe(true);
    });

    it('turns about the aircraft with a drag, and keeps the horizon level', () => {
      const page = globePage({ width: 844, height: 302 }, 40, canvas);
      page.shell.dataset.card = 'true';
      page.add('flight-card', { left: 460, width: 384, height: 302 });
      director.setFollow('orbit', 0);
      play(5, state);
      const range = distanceTo(state);
      expect(Math.abs(tilt())).toBeLessThan(1);
      // What Cesium does to the camera between two frames.
      const turn = Matrix3.fromRotationZ(0.7);
      for (const part of ['position', 'direction', 'up'] as const) Matrix3.multiplyByVector(turn, camera[part], camera[part]);
      const local = Cartesian3.clone(camera.position);
      play(0.1);
      expect(Cartesian3.distance(camera.position, local)).toBeLessThan(1e-3);
      expect(distanceTo(state)).toBeCloseTo(range, 2);
      expect(Math.abs(tilt())).toBeLessThan(1);
      director.northUp();
      play(0.1);
      // North at the aircraft and at the camera, 70 km away, differ by most of a degree.
      expect(Math.abs(headingDelta(director.currentView()!.heading!, 0))).toBeLessThan(1);
    });
  });

  it('makes room for a panel opened behind a chased aircraft while the clock is stopped', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    const page = globePage({ width: 1368, height: 812 }, 64, canvas);
    director.setFollow('chase', 0);
    play(8, state);
    const before = Cartesian3.clone(camera.directionWC);
    page.shell.dataset.card = 'true';
    page.add('flight-card', { left: 984, width: 384, height: 812 });
    play(4);
    expect(Cartesian3.angleBetween(before, camera.directionWC) / DEG).toBeGreaterThan(5);
  });

  it('moves from orbit to chase, and stops following an aircraft that disappears', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('orbit', 0);
    play(5, state);
    director.setFollow('chase', 0);
    play(5);
    expect(distanceTo(state)).toBeCloseTo(320, 0);
    const before = director.currentView()!;
    play(1, fleetState([{ lon: 10, lat: 50, hidden: true }]));
    expect(director.currentView()).toEqual(before);
    expect(controller.enableInputs).toBe(true);
  });

  it('still goes home when the followed flight is closed in the same moment', () => {
    const state = fleetState([{ lon: 10, lat: 50 }]);
    director.setFollow('orbit', 0);
    play(5, state);
    director.home();
    // Closing clears the aircraft first and the mode a render later.
    director.setFollow('orbit', -1);
    director.setFollow('free', -1);
    play(5, state);
    expect(director.currentView()!.height).toBeGreaterThan(5_000_000);
  });

  it('drifts east when idle, and holds still for a while after input', () => {
    director.flyTo({ longitude: 0, latitude: 20, height: 18_000_000 }, 0);
    director.setAutoRotate(true);
    play(4);
    const drifted = director.currentView()!;
    expect(drifted.longitude).toBeGreaterThan(5);
    expect(drifted.latitude).toBeCloseTo(20, 4);
    canvas.dispatchEvent(new Event('pointerdown'));
    play(5);
    expect(director.currentView()!.longitude).toBeCloseTo(drifted.longitude, 6);
    play(4);
    expect(director.currentView()!.longitude).toBeGreaterThan(drifted.longitude + 1);
  });

  it('gives way when the visitor takes hold of the globe mid-move', () => {
    director.flyTo({ longitude: 90, latitude: 0, height: 1_000_000 });
    play(0.8);
    canvas.dispatchEvent(new Event('pointerdown'));
    const held = director.currentView();
    play(3);
    expect(director.currentView()).toEqual(held);
  });

  it('shows a place in the middle of what a sheet leaves free, from higher up where that is little', () => {
    const page = globePage({ width: 390, height: 684 }, 40, canvas);
    page.shell.dataset.card = 'true';
    page.add('flight-card', { top: 384, width: 390, height: 300 });
    director.flyOver({ longitude: -30, latitude: 50, height: 5_000_000 });
    play(4);
    const { focal } = stageOf(390, 684, NONE);
    const [x, y] = onScreen(
      { position: camera.positionWC, direction: camera.directionWC, up: camera.upWC }, pointAt(toNormal(-30, 50), 0), focal,
    )!;
    expect(x).toBeCloseTo(0, 0);
    expect(y).toBeCloseTo((300 - 40) / 2, 0);
    expect(director.currentView()!.height).toBeGreaterThan(5_250_000);
  });

  it('frames the whole globe again when a panel opens, but not for a line of text', () => {
    const page = globePage({ left: 72, width: 1368, height: 812 }, 64, canvas);
    director.home();
    play(4);
    const { height } = director.currentView()!;
    place(page.title, { width: 1368, height: 81 });
    play(2);
    expect(director.currentView()!.height).toBe(height);
    place(page.title, { width: 1368, height: 140 });
    play(2);
    expect(director.currentView()!.height).toBeGreaterThan(height * 1.05);
  });

  it('frames a route only when both ends are known', () => {
    const before = director.currentView();
    director.viewRoute({ detail: { originCoordinates: [0, 50] } } as unknown as Flight);
    play(1);
    expect(director.currentView()).toEqual(before);
    director.setReducedMotion(true);
    director.viewRoute({ detail: { originCoordinates: [0, 0], destinationCoordinates: [20, 0] } } as unknown as Flight);
    expect(placeOf(normalOf(camera.positionWC).normal)[0]).toBeCloseTo(10, 4);
  });
});
