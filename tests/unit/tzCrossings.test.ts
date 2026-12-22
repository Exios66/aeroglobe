import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zonesFromTopo, type TopoJson } from '../../src/globe/topojson';
import { tzBoundaryCrossings } from '../../src/globe/tzLayer';

function zones(): ReturnType<typeof zonesFromTopo> {
  return zonesFromTopo(JSON.parse(
    readFileSync(join(process.cwd(), 'pipeline/fixtures/golden/ref/timezones.topo.json'), 'utf8'),
  ) as TopoJson);
}

describe('tzBoundaryCrossings', () => {
  const { zones: loaded } = { zones: zones() };

  it('finds the Chicago -> Denver boundary on an ORD-DEN route', () => {
    const crossings = tzBoundaryCrossings([-87.9, 41.98], [-104.67, 39.86], loaded);
    expect(crossings.length).toBeGreaterThanOrEqual(1);
  });

  it('reports none inside a single zone and no zones at all', () => {
    // KORD -> KMDW both inside the Chicago cone.
    expect(tzBoundaryCrossings([-87.9, 41.98], [-87.75, 41.78], loaded)).toEqual([]);
    expect(tzBoundaryCrossings([-87.9, 41.98], [-104.67, 39.86], [])).toEqual([]);
  });

  it('degrades safely for missing endpoints', () => {
    expect(tzBoundaryCrossings(undefined, [-104.67, 39.86], loaded)).toEqual([]);
    expect(tzBoundaryCrossings([-87.9, 41.98], undefined, loaded)).toEqual([]);
  });

  it('places the crossing on the boundary itself', () => {
    const [[lon]] = tzBoundaryCrossings([-87.9, 41.98], [-104.67, 39.86], loaded);
    // The fixture's zones meet at the meridian where its first arc runs.
    expect(lon).toBeCloseTo(-97, 1);
  });

  it('counts changes of the clock, not of the zone name, across the real map', () => {
    const world = zonesFromTopo(JSON.parse(
      readFileSync(join(process.cwd(), 'public/geo/timezones.topo.json'), 'utf8'),
    ) as TopoJson);
    const winter = new Date('2026-11-08T18:58:00Z');
    // Paris to Berlin passes through three zones that share one clock.
    expect(tzBoundaryCrossings([2.55, 49.01], [13.5, 52.36], world, undefined, winter)).toEqual([]);
    // London to Paris changes once, whichever way the coast is met.
    expect(tzBoundaryCrossings([-0.46, 51.47], [2.55, 49.01], world, undefined, winter)).toHaveLength(1);
  });
});
