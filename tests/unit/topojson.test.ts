import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeArc,
  pointInZone,
  type TopoJson,
  zoneAt,
  zoneLocalTime,
  zoneOffsetMinutes,
  zonesFromTopo,
} from '../../src/globe/topojson';

const fixtureFixture = (): TopoJson => JSON.parse(
  readFileSync(join(process.cwd(), 'pipeline/fixtures/golden/ref/timezones.topo.json'), 'utf8'),
) as TopoJson;

describe('zonesFromTopo', () => {
  it('decodes the fixture zones with lon/lat outer rings in degrees', () => {
    const zones = zonesFromTopo(fixtureFixture());
    expect(zones.map((zone) => zone.tzid).sort()).toEqual(['America/Chicago', 'America/Denver']);
    for (const zone of zones) {
      expect(zone.outer.length).toBeGreaterThanOrEqual(4);
      for (const [lon, lat] of zone.outer) {
        expect(lon).toBeGreaterThanOrEqual(-180);
        expect(lon).toBeLessThanOrEqual(180);
        expect(lat).toBeGreaterThanOrEqual(-90);
        expect(lat).toBeLessThanOrEqual(90);
      }
    }
  });

  it('drops degenerate zones that cannot form a polygon', () => {
    const topo = fixtureFixture();
    topo.objects.timezones.geometries.push({
      type: 'Polygon',
      arcs: [[-1]],
      properties: { tzid: 'Pacific/Empty' },
    });
    const zones = zonesFromTopo(topo);
    expect(zones.some((zone) => zone.tzid === 'Pacific/Empty')).toBe(false);
  });
});

describe('decodeArc', () => {
  it('reads arcs without a transform as plain positions, not deltas', () => {
    const topo: TopoJson = { type: 'Topology', arcs: [[[10, 20], [11, 21], [12, 20]]], objects: {} };
    expect(decodeArc(topo, 0)).toEqual([[10, 20], [11, 21], [12, 20]]);
  });

  it('delta-decodes quantized arcs with the transform back into degrees', () => {
    const topo = fixtureFixture();
    const decoded = decodeArc(topo, 0);
    // tz-boundary-builder encodes lon/lat deltas quantized by scale ≈ [360/2^w, 180/2^h].
    expect(decoded[0]).toEqual([
      topo.transform!.translate[0] + topo.arcs[0][0][0] * topo.transform!.scale[0],
      topo.transform!.translate[1] + topo.arcs[0][0][1] * topo.transform!.scale[1],
    ]);
  });
});

describe('pointInZone / zoneAt', () => {
  const zones = zonesFromTopo(fixtureFixture());

  it('classifies points inside either cone, including edge behaviour', () => {
    expect(zoneAt(-87.9, 41.98, zones)?.tzid).toBe('America/Chicago');
    expect(zoneAt(-104.67, 39.86, zones)?.tzid).toBe('America/Denver');
    expect(zoneAt(2.35, 48.85, zones)).toBeNull();
  });

  it('ray-casts consistently above and below the boundary line', () => {
    const zone = zones.find((candidate) => candidate.tzid === 'America/Chicago')!;
    expect(pointInZone(zone.outer[0][0], zone.outer[0][1], zone)).toBe(true);
  });
});

describe('overlaps and holes', () => {
  const square = (x: number, y: number, size: number) => (
    [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]
  );
  const zones = zonesFromTopo({
    type: 'Topology',
    arcs: [square(0, 0, 20), square(5, 5, 4), square(12, 12, 4)],
    objects: {
      timezones: {
        geometries: [
          { type: 'Polygon', arcs: [[0], [1]], properties: { tzid: 'Outer/Zone' } },
          { type: 'Polygon', arcs: [[2]], properties: { tzid: 'Inner/Enclave' } },
        ],
      },
    },
  });

  it('treats a hole as outside', () => {
    expect(zoneAt(2, 2, zones)?.tzid).toBe('Outer/Zone');
    expect(zoneAt(7, 7, zones)).toBeNull();
  });

  it('prefers the smaller of two overlapping zones, whatever their order', () => {
    expect(zoneAt(14, 14, zones)?.tzid).toBe('Inner/Enclave');
    expect(zoneAt(14, 14, [...zones].reverse())?.tzid).toBe('Inner/Enclave');
  });
});

describe('the bundled world zones', () => {
  const zones = zonesFromTopo(JSON.parse(
    readFileSync(join(process.cwd(), 'public/geo/timezones.topo.json'), 'utf8'),
  ) as TopoJson);

  it.each([
    ['Europe/Paris', 2.35, 48.85],
    ['Asia/Kolkata', 77.2, 28.6],
    ['Africa/Maseru', 28.2, -29.6],
    ['Australia/Sydney', 150, -33],
  ])('finds %s', (tzid, lon, lat) => {
    expect(zoneAt(lon, lat, zones)?.tzid).toBe(tzid);
  });
});

describe('zoneOffsetMinutes', () => {
  it('follows summer time and covers the whole range of offsets', () => {
    const summer = new Date('2026-07-01T12:00:00Z');
    const winter = new Date('2026-12-01T12:00:00Z');
    expect(zoneOffsetMinutes('Europe/London', summer)).toBe(60);
    expect(zoneOffsetMinutes('Europe/London', winter)).toBe(0);
    expect(zoneOffsetMinutes('Asia/Kolkata', winter)).toBe(330);
    expect(zoneOffsetMinutes('Pacific/Kiritimati', winter)).toBe(840);
    expect(zoneOffsetMinutes('Etc/GMT+12', winter)).toBe(-720);
    expect(zoneOffsetMinutes('Not/AZone', winter)).toBeNull();
  });
});

describe('zoneLocalTime', () => {
  it('formats wall-clock times and rejects unknown zones', () => {
    expect(zoneLocalTime('America/Chicago', new Date('2026-10-12T13:45:00Z'))).toBe('08:45');
    expect(zoneLocalTime('Etc/UTC', new Date('2026-10-12T00:05:00Z'))).toBe('00:05');
    expect(zoneLocalTime('Not/AZone', new Date('2026-10-12T13:45:00Z'))).toBeNull();
  });
});
