// @vitest-environment node
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { geoTzPieces, nauticalZones, type GeoTzIndex } from '../../pipeline/geoTz';

const require = createRequire(import.meta.url);
const Pbf = require('pbf') as new () => object;
const geobuf = require('geobuf') as { encode(data: unknown, pbf: object): Uint8Array };

describe('geoTzPieces', () => {
  const shape = (tzid: string, coordinates: [number, number][]) => ({
    type: 'Feature', properties: { tzid }, geometry: { type: 'Polygon', coordinates: [coordinates] },
  });
  const block = geobuf.encode({
    type: 'FeatureCollection',
    features: [shape('Test/Coast', [[100, 10], [179.9999, 10], [179.9999, 40], [100, 10]])],
  }, new Pbf());
  // Leading bytes stand in for the blocks before this one.
  const geometry = new Uint8Array([9, 9, 9, ...block]);
  const index: GeoTzIndex = {
    timezones: ['Test/Whole', 'Test/Shared', 'Test/Coast'],
    lookup: { a: { pos: 3, len: block.length }, c: [0], d: { b: [0, 1] } },
  };
  const pieces = [...geoTzPieces(index, geometry)];
  const ringOf = (piece: (typeof pieces)[number]) => (piece.geometry.coordinates as [number, number][][])[0];

  it('turns a whole cell into its rectangle, carried out to the pole and the antimeridian', () => {
    const southWest = pieces.find((piece) => piece.properties.tzid === 'Test/Whole' && ringOf(piece)[0][0] === -180)!;
    expect(ringOf(southWest)).toEqual([[-180, -90], [-180, 0], [0, 0], [0, -90], [-180, -90]]);
  });

  it('yields a cell once for each zone that claims it', () => {
    const shared = pieces.filter((piece) => ringOf(piece)[0][0] === 0);
    expect(shared.map((piece) => piece.properties.tzid)).toEqual(['Test/Whole', 'Test/Shared']);
    expect(ringOf(shared[0])).toEqual(ringOf(shared[1]));
  });

  it('reads detailed geometry from its place in the file', () => {
    const coast = pieces.find((piece) => piece.properties.tzid === 'Test/Coast')!;
    expect(ringOf(coast)).toEqual([[100, 10], [180, 10], [180, 40], [100, 10]]);
  });
});

describe('nauticalZones', () => {
  it('covers every longitude once and signs names the way the tz database does', () => {
    const zones = nauticalZones();
    expect(zones).toHaveLength(25);
    const spans = zones.map((zone) => {
      const lons = (zone.geometry.coordinates as [number, number][][])[0].map(([lon]) => lon);
      return [zone.properties.tzid, Math.min(...lons), Math.max(...lons)] as const;
    });
    expect(spans[0]).toEqual(['Etc/GMT+12', -180, -172.5]);
    expect(spans[12]).toEqual(['Etc/GMT', -7.5, 7.5]);
    expect(spans[24]).toEqual(['Etc/GMT-12', 172.5, 180]);
    for (let i = 1; i < spans.length; i++) expect(spans[i][1]).toBe(spans[i - 1][2]);
  });
});
