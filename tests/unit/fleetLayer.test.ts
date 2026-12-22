import { describe, expect, it } from 'vitest';
import { buildAirframe, buildDistantAirframe, FLOATS_PER_VERTEX, Material, type Airframe } from '../../src/globe/fleet/airframe';
import { createBoxes, placeBox } from '../../src/globe/fleet/declutter';
import { createDensity } from '../../src/globe/fleet/density';
import { labelText } from '../../src/globe/fleet/labels';
import {
  AIRCRAFT_LENGTH_M, createLayout, drawnLengthPx, INSTANCE_FLOATS, layoutFleet, pickInstance, preferredLengthPx,
  type LayoutOptions,
} from '../../src/globe/fleet/layout';
import { fleetRgb } from '../../src/globe/fleet/primitive';
import { behindHorizon, createView, depthOf, updateView, windowX, windowY, type View } from '../../src/globe/fleet/projection';
import { HIDDEN, PROJECTED, RECORDED, type FleetState } from '../../src/sim/fleet';
import { toNormal, writeEcef } from '../../src/sim/geodesy';

const WIDTH = 1000;
const HEIGHT = 500;

function ecef(lon: number, lat: number, height: number): [number, number, number] {
  const out: number[] = [];
  writeEcef(out, 0, ...toNormal(lon, lat), height);
  return out as [number, number, number];
}

/** A camera over (0, 0) looking straight down with north up, with a 90 degree vertical field of view. */
function lookDown(height: number, view: View = createView()): View {
  const [x, y, z] = ecef(0, 0, height);
  // Right is east (+y), up is north (+z), and the view looks along -x. Column-major.
  const rotation = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const near = 1;
  const far = 1e9;
  const projection = [
    HEIGHT / WIDTH, 0, 0, 0, 0, 1, 0, 0,
    0, 0, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0,
  ];
  updateView(view, { x, y, z }, rotation, projection, WIDTH, HEIGHT);
  return view;
}

function project(view: View, [x, y, z]: [number, number, number]) {
  const [dx, dy, dz] = [x - view.x, y - view.y, z - view.z];
  const depth = depthOf(view, dx, dy, dz);
  return { depth, x: windowX(view, dx, dy, dz, depth), y: windowY(view, dx, dy, dz, depth), hidden: behindHorizon(view, dx, dy, dz) };
}

interface Craft { lon: number; lat: number; altitude?: number; onGround?: boolean; source?: number; certainty?: number; tail?: [number, number] }

function stateOf(craft: Craft[]): FleetState {
  const n = craft.length;
  const state: FleetState = {
    time: 0,
    source: Uint8Array.from(craft, (c) => c.source ?? RECORDED),
    position: new Float64Array(n * 3),
    tail: new Float64Array(n * 3),
    altitudeM: Float32Array.from(craft, (c) => c.altitude ?? 10_000),
    headingDeg: new Float32Array(n).fill(90),
    pitchDeg: new Float32Array(n),
    bankDeg: new Float32Array(n),
    onGround: Uint8Array.from(craft, (c) => (c.onGround ? 1 : 0)),
    certainty: Float32Array.from(craft, (c) => c.certainty ?? 1),
  };
  craft.forEach((c, slot) => {
    const at = ecef(c.lon, c.lat, c.altitude ?? 10_000);
    state.position.set(at, slot * 3);
    state.tail.set(c.tail ? ecef(...c.tail, c.altitude ?? 10_000) : at, slot * 3);
  });
  return state;
}

function lay(craft: Craft[], options: Partial<LayoutOptions> = {}, extra: { view?: View; mask?: Uint8Array; lastSeen?: Float64Array; spacing?: number } = {}) {
  const n = craft.length;
  const layout = createLayout(n);
  layoutFleet(
    layout, stateOf(craft), extra.view ?? lookDown(5_000_000), extra.mask ?? null, extra.lastSeen ?? new Float64Array(n * 3),
    new Float32Array(n).fill(extra.spacing ?? 1e6),
    { scale: 1, trails: true, selected: -1, hovered: -1, ...options },
  );
  return layout;
}

const drawn = (layout: ReturnType<typeof lay>) => [...layout.slots.subarray(0, layout.count)];

describe('fleet projection', () => {
  it('puts the point under the camera in the middle of the window', () => {
    const at = project(lookDown(1_000_000), ecef(0, 0, 0));
    expect(at.x).toBeCloseTo(WIDTH / 2, 6);
    expect(at.y).toBeCloseTo(HEIGHT / 2, 6);
    expect(at.depth).toBeCloseTo(1_000_000, 3);
  });

  it('puts east to the right and north above', () => {
    const view = lookDown(1_000_000);
    expect(project(view, ecef(2, 0, 0)).x).toBeGreaterThan(WIDTH / 2 + 50);
    expect(project(view, ecef(0, 2, 0)).y).toBeLessThan(HEIGHT / 2 - 50);
  });

  it('scales metres to pixels by depth', () => {
    const view = lookDown(1_000_000);
    const [x, y, z] = ecef(0, 0, 0);
    const east = project(view, [x, y + 10_000, z]);
    // Half the window's height spans 1,000 km at this depth.
    expect(east.x - WIDTH / 2).toBeCloseTo((10_000 / 1_000_000) * (HEIGHT / 2), 6);
    expect((10_000 * view.pixelsPerMetre) / east.depth).toBeCloseTo(east.x - WIDTH / 2, 6);
  });

  it('reports a change only when the camera or canvas changed', () => {
    const view = createView();
    const rotation = [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
    const projection = (near: number) => [0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -2 * near, 0];
    const at = { x: 7e6, y: 0, z: 0 };
    expect(updateView(view, at, rotation, projection(1), WIDTH, HEIGHT)).toBe(true);
    expect(updateView(view, at, rotation, projection(1), WIDTH, HEIGHT)).toBe(false);
    expect(updateView(view, at, rotation, projection(5), WIDTH, HEIGHT)).toBe(false);
    expect(updateView(view, at, rotation, projection(5), WIDTH, HEIGHT + 1)).toBe(true);
    expect(updateView(view, { ...at, x: 7e6 + 0.01 }, rotation, projection(5), WIDTH, HEIGHT + 1)).toBe(true);
  });
});

describe('fleet horizon test', () => {
  // From 5,000 km up, the ground is visible to acos(R / (R + h)), about 55.9 degrees away.
  const view = lookDown(5_000_000);
  const horizonDeg = (Math.acos(6_378_137 / 11_378_137) * 180) / Math.PI;

  it('hides ground points only past the horizon', () => {
    expect(project(view, ecef(horizonDeg - 0.2, 0, 0)).hidden).toBe(false);
    expect(project(view, ecef(horizonDeg + 0.2, 0, 0)).hidden).toBe(true);
    expect(project(view, ecef(180, 0, 0)).hidden).toBe(true);
  });

  it('keeps an aircraft above the limb that a ground point there would lose', () => {
    // At 10 km the aircraft stays above the horizon line for about another 3.2 degrees.
    expect(project(view, ecef(horizonDeg + 2.5, 0, 10_000)).hidden).toBe(false);
    expect(project(view, ecef(horizonDeg + 4, 0, 10_000)).hidden).toBe(true);
  });

  it('works from a chase camera and never hides anything from below the surface', () => {
    const low = lookDown(10_000);
    expect(project(low, ecef(0.5, 0, 10_000)).hidden).toBe(false);
    expect(project(low, ecef(10, 0, 10_000)).hidden).toBe(true);
    expect(project(lookDown(-50), ecef(10, 0, 0)).hidden).toBe(false);
  });
});

describe('fleet layout', () => {
  it('draws only aircraft that are present, on screen and on this side of the Earth', () => {
    const layout = lay([
      { lon: 0, lat: 0 },
      { lon: 1, lat: 0, source: HIDDEN },
      { lon: 180, lat: 0 },
      { lon: 0, lat: 45 },
      { lon: -3, lat: 1 },
    ], {}, { view: lookDown(1_000_000) });
    expect(drawn(layout).sort()).toEqual([0, 4]);
  });

  it('drops filtered aircraft but always keeps the selected one, first', () => {
    const craft = [{ lon: 0, lat: 0 }, { lon: 1, lat: 0 }, { lon: 2, lat: 0 }];
    const layout = lay(craft, { selected: 2, hovered: 0 }, { mask: Uint8Array.of(1, 0, 0) });
    expect(drawn(layout)).toEqual([2, 0]);
    expect(layout.emphasised).toBe(2);
    expect(Math.floor(layout.instances[15])).toBe(2);
    expect(Math.floor(layout.instances[INSTANCE_FLOATS + 15])).toBe(1);
    expect(layout.lengthPx[0]).toBeGreaterThan(layout.lengthPx[1]);
  });

  it('handles an empty fleet and one aircraft', () => {
    expect(lay([]).count).toBe(0);
    expect(lay([{ lon: 0, lat: 0 }]).count).toBe(1);
  });

  it('packs positions relative to the camera without losing centimetres', () => {
    const view = lookDown(10_300);
    const layout = lay([{ lon: 0.0001, lat: 0, altitude: 10_000 }], {}, { view });
    const [x, y] = ecef(0.0001, 0, 10_000);
    expect(layout.instances[0]).toBeCloseTo(x - view.x, 4);
    expect(layout.instances[1]).toBeCloseTo(y - view.y, 4);
    expect(layout.instances[8]).toBeCloseTo(Math.PI / 2, 6);
  });

  it('shows projections by their certainty and dashes only the part not observed', () => {
    const lastSeen = Float64Array.of(...ecef(0, 0, 10_000), ...ecef(0, 0, 10_000), ...ecef(-5, 0, 10_000));
    const layout = lay([
      { lon: 0.1, lat: 0, tail: [-0.1, 0], source: PROJECTED, certainty: 0.6 },
      { lon: 0.1, lat: 0, tail: [-0.1, 0], source: RECORDED },
      { lon: 0.1, lat: 0, tail: [-0.1, 0], source: PROJECTED },
    ], {}, { lastSeen });
    const instance = (slot: number) => drawn(layout).indexOf(slot) * INSTANCE_FLOATS;
    expect(layout.instances[instance(0) + 7]).toBeCloseTo(0.5, 2);
    expect(layout.instances[instance(0) + 11]).toBeCloseTo(0.6, 5);
    expect(layout.instances[instance(1) + 7]).toBe(0);
    expect(layout.instances[instance(1) + 11]).toBe(1);
    expect(layout.instances[instance(2) + 7]).toBe(1);
  });

  it('turns from points to airframes to detailed airframes on approach', () => {
    const at = (height: number) => lay([{ lon: 0, lat: 0, altitude: 0 }], {}, { view: lookDown(height) });
    const far = at(20_000_000);
    expect([far.airframes, far.detailed]).toEqual([0, 0]);
    const middle = at(800_000);
    expect([middle.airframes, middle.detailed]).toEqual([1, 0]);
    const near = at(500);
    expect([near.airframes, near.detailed]).toEqual([1, 1]);
  });

  it('shrinks crowded and parked aircraft, but not a selected one, below its minimum', () => {
    const alone = lay([{ lon: 0, lat: 0 }]).lengthPx[0];
    expect(lay([{ lon: 0, lat: 0 }], {}, { spacing: 1000 }).lengthPx[0]).toBeLessThan(alone * 0.6);
    expect(lay([{ lon: 0, lat: 0, onGround: true }]).lengthPx[0]).toBeLessThan(alone * 0.7);
    expect(lay([{ lon: 0, lat: 0 }], { selected: 0 }, { spacing: 1000 }).lengthPx[0]).toBeGreaterThan(16);
  });

  it('grows without steps and settles at the true size close up', () => {
    let previous = 0;
    for (let distance = 3e7; distance > 100; distance *= 0.97) {
      const px = drawnLengthPx(preferredLengthPx(distance), (AIRCRAFT_LENGTH_M * HEIGHT) / 2 / distance);
      expect(px).toBeGreaterThanOrEqual(previous);
      if (previous) expect(px / previous).toBeLessThan(1.05);
      previous = px;
    }
    const truePx = (AIRCRAFT_LENGTH_M * HEIGHT) / 2 / 100;
    expect(previous / truePx).toBeCloseTo(1, 1);
  });
});

describe('fleet picking', () => {
  const layout = lay([{ lon: 0, lat: 0 }, { lon: 4, lat: 0 }, { lon: 180, lat: 0 }]);
  const spot = (slot: number) => {
    const index = drawn(layout).indexOf(slot);
    return [layout.windowX[index], layout.windowY[index]] as const;
  };
  const pick = (x: number, y: number, radius = 14) => {
    const index = pickInstance(layout, x, y, radius);
    return index < 0 ? null : layout.slots[index];
  };

  it('returns the nearest aircraft within reach', () => {
    const [x, y] = spot(1);
    expect(pick(x, y)).toBe(1);
    expect(pick(x + 10, y)).toBe(1);
    expect(pick(x + 10, y, 5)).toBeNull();
    const middle = (spot(0)[0] + x) / 2;
    expect(pick(middle - 2, y, 100)).toBe(0);
    expect(pick(middle + 2, y, 100)).toBe(1);
  });

  it('reaches the wings of an aircraft that fills the view', () => {
    const near = lay([{ lon: 0, lat: 0, altitude: 0 }], {}, { view: lookDown(150) });
    expect(near.lengthPx[0]).toBeGreaterThan(80);
    expect(pickInstance(near, WIDTH / 2 + near.lengthPx[0] * 0.45, HEIGHT / 2, 14)).toBe(0);
    expect(pickInstance(near, WIDTH / 2 + near.lengthPx[0] * 0.7, HEIGHT / 2, 14)).toBe(-1);
  });
});

describe('fleet density', () => {
  it('measures the spacing of evenly spread traffic, wherever it is', () => {
    for (const centre of [0, 60]) {
      const craft: Craft[] = [];
      const step = 0.5;
      for (let lat = centre - 6; lat <= centre + 6; lat += step) {
        for (let lon = -6; lon <= 6; lon += step) craft.push({ lon: lon / Math.cos((lat * Math.PI) / 180), lat });
      }
      const spacing = new Float32Array(craft.length);
      createDensity().measure(stateOf(craft), null, spacing);
      const middle = spacing[Math.floor(craft.length / 2)];
      expect(middle).toBeGreaterThan(55_600 * 0.75);
      expect(middle).toBeLessThan(55_600 * 1.3);
    }
  });

  it('ignores hidden and filtered aircraft', () => {
    const craft = Array.from({ length: 50 }, (_, i) => ({ lon: i / 100, lat: 0, source: i === 1 ? HIDDEN : RECORDED }));
    const crowded = new Float32Array(50);
    const filtered = new Float32Array(50);
    const density = createDensity();
    density.measure(stateOf(craft), null, crowded);
    density.measure(stateOf(craft), Uint8Array.from(craft, (_, i) => (i === 0 ? 1 : 0)), filtered);
    expect(filtered[0]).toBeGreaterThan(crowded[0] * 5);
  });
});

describe('airframe', () => {
  const corners = ({ vertices, indices }: Airframe) => Array.from({ length: indices.length / 3 }, (_, t) => {
    const points = [0, 1, 2].map((k) => {
      const at = indices[t * 3 + k] * FLOATS_PER_VERTEX;
      return { p: [...vertices.subarray(at, at + 3)], material: vertices[at + 3], n: [...vertices.subarray(at + 4, at + 7)] };
    });
    const [a, b, c] = points.map(({ p }) => p);
    const u = b.map((value, i) => value - a[i]);
    const v = c.map((value, i) => value - a[i]);
    const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return { points, face, material: points[0].material, centre: [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3) };
  });

  it.each([['detailed', buildAirframe(), 500], ['distant', buildDistantAirframe(), 60]] as const)(
    'winds every %s face outward within its triangle budget',
    (_name, model, budget) => {
      expect(model.triangles).toBeLessThanOrEqual(budget);
      for (const { points, face } of corners(model)) {
        for (const { n } of points) expect(n[0] * face[0] + n[1] * face[1] + n[2] * face[2]).toBeGreaterThan(0);
      }
    },
  );

  it('encloses a positive volume, so nothing is inside out', () => {
    const wing = corners(buildAirframe()).filter(({ material }) => material === Material.WING);
    for (const side of [1, -1]) {
      const volume = wing.filter(({ centre }) => centre[0] * side > 0)
        .reduce((sum, { centre, face }) => sum + ((centre[0] - side * 0.03) * face[0] + centre[1] * face[1] + centre[2] * face[2]) / 6, 0);
      expect(volume).toBeGreaterThan(0);
    }
  });

  it('is one length long, symmetrical, with a red light to port and a green one to starboard', () => {
    const { vertices } = buildAirframe();
    const at = (axis: number, material?: number) => {
      const values: number[] = [];
      for (let i = 0; i < vertices.length; i += FLOATS_PER_VERTEX) if (material === undefined || vertices[i + 3] === material) values.push(vertices[i + axis]);
      return values;
    };
    expect(Math.max(...at(1))).toBeCloseTo(0.5, 2);
    expect(Math.min(...at(1))).toBeCloseTo(-0.5, 1);
    expect(Math.max(...at(0))).toBeCloseTo(-Math.min(...at(0)), 6);
    expect(Math.max(...at(0, Material.PORT_LIGHT))).toBeLessThan(0);
    expect(Math.min(...at(0, Material.STARBOARD_LIGHT))).toBeGreaterThan(0);
  });
});

describe('fleet labels and colour', () => {
  it('names an aircraft by callsign, or by its address when it sends none', () => {
    expect(labelText({ callsign: 'UAL754 ', icao24: 'a55785' })).toBe('UAL754');
    expect(labelText({ callsign: '  ', icao24: 'a55785' })).toBe('A55785');
    expect(labelText({ callsign: null, icao24: 'a55785' })).toBe('A55785');
  });

  it('refuses labels that would overlap, except forced ones, and stops when full', () => {
    const boxes = createBoxes(3);
    expect(placeBox(boxes, 0, 0, 50, 18)).toBe(true);
    expect(placeBox(boxes, 40, 10, 50, 18)).toBe(false);
    expect(placeBox(boxes, 40, 10, 50, 18, true)).toBe(true);
    expect(placeBox(boxes, 0, 40, 50, 18)).toBe(true);
    expect(placeBox(boxes, 0, 80, 50, 18)).toBe(false);
  });

  it('darkens every altitude on the day globe enough to read on pale ground', () => {
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ground = luminance([214, 226, 245].map((c) => c / 255));
    for (const palette of ['dusk', 'contrast'] as const) {
      for (let ft = 0; ft <= 45_000; ft += 1_500) {
        expect((ground + 0.05) / (luminance(fleetRgb(ft, palette, 'day')) + 0.05)).toBeGreaterThan(4.5);
        expect(fleetRgb(ft, palette, 'night').every((c) => c >= 0 && c <= 1)).toBe(true);
      }
    }
  });
});
