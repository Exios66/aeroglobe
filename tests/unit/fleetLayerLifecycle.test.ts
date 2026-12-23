import { Cartesian2, Cartesian3, Cartographic, Event, Matrix4, PerspectiveFrustum, SceneMode, type Viewer } from 'cesium';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFleetLayer, type FleetStyle } from '../../src/globe/fleetLayer';
import { INSTANCE_FLOATS } from '../../src/globe/fleet/layout';
import type { FrameState, ScenePrimitive } from '../../src/globe/fleet/renderer';
import { Fleet } from '../../src/sim/fleet';
import type { Flight } from '../../src/types/flight';

const gpu = vi.hoisted(() => ({ uploads: [] as number[], sizes: [] as number[], live: 0 }));
vi.mock('../../src/globe/fleet/renderer', () => ({
  createVertexBuffer: (_context: unknown, source: Float32Array | number) => {
    if (typeof source === 'number') gpu.sizes.push(source);
    return { copyFromArrayView: (view: ArrayBufferView) => gpu.uploads.push(view.byteLength) };
  },
  createVertexArray: () => {
    gpu.live++;
    return { destroy: () => { gpu.live--; } };
  },
  createCommand: ({ vertexArray }: { vertexArray: object }) => ({ vertexArray, instanceCount: 0, shaderProgram: { destroy: () => undefined } }),
}));

const T = 1_700_000_000;
const RECORD_BYTES = INSTANCE_FLOATS * 4;
const STYLE: FleetStyle = { palette: 'dusk', scale: 1, trails: true, labels: true, theme: 'night', sunlit: true };

function flight(icao24: string, longitude: number, extra: Partial<Flight> = {}): Flight {
  return {
    icao24, callsign: icao24.toUpperCase(), originCountry: '', longitude, latitude: 0, baroAltitude: 10_000,
    velocity: 230, trueTrack: 90, onGround: false, lastContact: T, ...extra,
  } as Flight;
}

/** A scene that holds primitives and draws them on request, over (0, 0) looking down. */
function makeScene() {
  const primitives: ScenePrimitive[] = [];
  const position = Cartesian3.fromDegrees(0, 0, 3_000_000);
  const camera = {
    positionWC: position,
    positionCartographic: Cartographic.fromCartesian(position),
    viewMatrix: Matrix4.computeView(position, new Cartesian3(-1, 0, 0), Cartesian3.UNIT_Z, Cartesian3.UNIT_Y, new Matrix4()),
    frustum: new PerspectiveFrustum({ fov: 1, aspectRatio: 2, near: 1, far: 1e9 }),
  };
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: 1000 }, clientHeight: { value: 500 } });
  const requestRender = vi.fn();
  const scene = {
    canvas,
    requestRender,
    postRender: new Event(),
    primitives: {
      add: (primitive: ScenePrimitive) => primitives.push(primitive),
      remove: (primitive: ScenePrimitive) => {
        primitives.splice(primitives.indexOf(primitive), 1);
        primitive.destroy();
      },
    },
  };
  const context = { webgl2: true };
  return {
    viewer: { scene, isDestroyed: () => false } as unknown as Viewer,
    primitives,
    requestRender,
    camera,
    /** Draws one frame and returns the instance count of each command. */
    frame(mode = SceneMode.SCENE3D) {
      const commandList: FrameState['commandList'] = [];
      primitives[0]?.update({ context, commandList, mode, passes: { render: true }, camera: camera as unknown as FrameState['camera'] });
      return commandList.map((command) => command.instanceCount);
    },
  };
}

const evaluate = (fleet: Fleet, seconds = T) => fleet.evaluate(seconds, { project: true, horizonS: 3600, tailS: 150 });
const CENTRE = new Cartesian2(500, 250);

describe('fleet layer lifecycle', () => {
  let scene: ReturnType<typeof makeScene>;
  beforeEach(() => {
    gpu.uploads.length = 0;
    gpu.sizes.length = 0;
    gpu.live = 0;
    scene = makeScene();
  });

  it('draws nothing, and picks nothing, without a fleet, with an empty one, or before the first update', () => {
    const layer = createFleetLayer(scene.viewer);
    layer.setStyle(STYLE);
    expect(scene.frame()).toEqual([]);
    layer.setFleet(new Fleet([]));
    expect(scene.frame()).toEqual([]);
    layer.setFleet(new Fleet([flight('a', 0)]));
    expect(scene.frame()).toEqual([]);
    expect(layer.pick(CENTRE)).toBeNull();
    layer.setFleet(null);
    expect(scene.frame()).toEqual([]);
  });

  it('asks for a frame after every change, because the scene only draws on request', () => {
    const layer = createFleetLayer(scene.viewer);
    const fleet = new Fleet([flight('a', 0), flight('b', 1)]);
    const changes = [
      () => layer.setFleet(fleet),
      () => layer.setVisible(Uint8Array.of(1, 0)),
      () => layer.setSelected('a'),
      () => layer.setHovered('b'),
      () => layer.setStyle({ ...STYLE, theme: 'day' }),
      () => layer.update(evaluate(fleet)),
    ];
    for (const change of changes) {
      scene.requestRender.mockClear();
      change();
      expect(scene.requestRender).toHaveBeenCalled();
    }
  });

  it('uploads only when the aircraft or the camera moved', () => {
    const layer = createFleetLayer(scene.viewer);
    const fleet = new Fleet([flight('a', 0), flight('b', 1)]);
    layer.setFleet(fleet);
    layer.update(evaluate(fleet));
    scene.frame();
    scene.frame();
    expect(gpu.uploads).toEqual([2 * RECORD_BYTES]);
    layer.update(evaluate(fleet, T + 1));
    scene.frame();
    expect(gpu.uploads).toHaveLength(2);
    scene.camera.positionWC.x += 10;
    scene.frame();
    expect(gpu.uploads).toHaveLength(3);
  });

  it('picks what is drawn, in window coordinates', () => {
    const layer = createFleetLayer(scene.viewer);
    const fleet = new Fleet([flight('a', 0), flight('b', 5)]);
    layer.setFleet(fleet);
    layer.update(evaluate(fleet));
    scene.frame();
    expect(layer.pick(CENTRE)).toBe('a');
    expect(layer.pick(new Cartesian2(20, 20))).toBeNull();
    layer.setVisible(Uint8Array.of(0, 1));
    scene.frame();
    expect(layer.pick(CENTRE)).toBeNull();
    layer.setSelected('a');
    scene.frame();
    expect(layer.pick(CENTRE)).toBe('a');
  });

  it('reallocates for a fleet of another size and refuses a state that is not its own', () => {
    const layer = createFleetLayer(scene.viewer);
    const small = new Fleet([flight('a', 0)]);
    const large = new Fleet([flight('a', 0), flight('b', 1), flight('c', 2)]);
    layer.setFleet(small);
    layer.update(evaluate(small));
    scene.frame();
    const live = gpu.live;
    layer.setFleet(large);
    layer.update(evaluate(small));
    expect(scene.frame()).toEqual([]);
    layer.update(evaluate(large));
    expect(Math.max(...scene.frame())).toBe(3);
    expect(gpu.sizes).toEqual([RECORD_BYTES, 3 * RECORD_BYTES]);
    expect(gpu.live).toBe(live);
  });

  it('releases everything once, and ignores calls that arrive late', () => {
    const layer = createFleetLayer(scene.viewer);
    const fleet = new Fleet([flight('a', 0)]);
    layer.setFleet(fleet);
    layer.update(evaluate(fleet));
    scene.frame();
    layer.destroy();
    layer.destroy();
    expect(scene.primitives).toEqual([]);
    expect(gpu.live).toBe(0);
    expect(() => {
      layer.update(evaluate(fleet));
      layer.setSelected('a');
      layer.setStyle(STYLE);
    }).not.toThrow();
    expect(layer.pick(CENTRE)).toBeNull();
  });
});
