// @vitest-environment node
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zoneAt, zonesFromTopo, type TopoJson } from '../../src/globe/topojson';

const raw = readFileSync('public/geo/timezones.topo.json');
const zones = zonesFromTopo(JSON.parse(raw.toString('utf8')) as TopoJson);

/** Place, longitude, latitude, zone. */
const PLACES: [string, number, number, string][] = [
  ['Anchorage', -149.9, 61.22, 'America/Anchorage'],
  ['Honolulu', -157.86, 21.31, 'Pacific/Honolulu'],
  ['Los Angeles', -118.24, 34.05, 'America/Los_Angeles'],
  ['Phoenix', -112.07, 33.45, 'America/Phoenix'],
  ['Denver', -104.99, 39.74, 'America/Denver'],
  ['Regina', -104.62, 50.45, 'America/Regina'],
  ['Mexico City', -99.13, 19.43, 'America/Mexico_City'],
  ['Chicago', -87.63, 41.88, 'America/Chicago'],
  ['New York', -74.0, 40.71, 'America/New_York'],
  ['Halifax', -63.57, 44.65, 'America/Halifax'],
  ["St John's", -52.71, 47.56, 'America/St_Johns'],
  ['Havana', -82.38, 23.11, 'America/Havana'],
  ['Caracas', -66.9, 10.49, 'America/Caracas'],
  ['Bogota', -74.07, 4.71, 'America/Bogota'],
  ['Lima', -77.04, -12.05, 'America/Lima'],
  ['Manaus', -60.02, -3.12, 'America/Manaus'],
  ['Sao Paulo', -46.63, -23.55, 'America/Sao_Paulo'],
  ['Santiago', -70.67, -33.45, 'America/Santiago'],
  ['Buenos Aires', -58.38, -34.6, 'America/Argentina/Buenos_Aires'],
  ['Reykjavik', -21.94, 64.15, 'Atlantic/Reykjavik'],
  ['Ponta Delgada', -25.67, 37.74, 'Atlantic/Azores'],
  ['London', -0.13, 51.51, 'Europe/London'],
  ['Lisbon', -9.14, 38.72, 'Europe/Lisbon'],
  ['Paris', 2.35, 48.86, 'Europe/Paris'],
  ['Berlin', 13.4, 52.52, 'Europe/Berlin'],
  ['Vatican City', 12.4534, 41.9029, 'Europe/Vatican'],
  ['Kyiv', 30.52, 50.45, 'Europe/Kyiv'],
  ['Moscow', 37.62, 55.76, 'Europe/Moscow'],
  ['Cairo', 31.24, 30.04, 'Africa/Cairo'],
  ['Lagos', 3.38, 6.52, 'Africa/Lagos'],
  ['Nairobi', 36.82, -1.29, 'Africa/Nairobi'],
  ['Johannesburg', 28.05, -26.2, 'Africa/Johannesburg'],
  ['Maseru', 27.48, -29.35, 'Africa/Maseru'],
  ['Antananarivo', 47.51, -18.88, 'Indian/Antananarivo'],
  ['Dubai', 55.27, 25.2, 'Asia/Dubai'],
  ['Tehran', 51.39, 35.69, 'Asia/Tehran'],
  ['Kabul', 69.17, 34.53, 'Asia/Kabul'],
  ['Delhi', 77.21, 28.61, 'Asia/Kolkata'],
  ['Kathmandu', 85.32, 27.72, 'Asia/Kathmandu'],
  ['Yangon', 96.16, 16.84, 'Asia/Yangon'],
  ['Bangkok', 100.5, 13.76, 'Asia/Bangkok'],
  ['Singapore', 103.82, 1.35, 'Asia/Singapore'],
  ['Urumqi', 87.62, 43.83, 'Asia/Shanghai'],
  ['Beijing', 116.41, 39.9, 'Asia/Shanghai'],
  ['Tokyo', 139.69, 35.69, 'Asia/Tokyo'],
  ['Petropavlovsk-Kamchatsky', 158.65, 53.02, 'Asia/Kamchatka'],
  ['Perth', 115.86, -31.95, 'Australia/Perth'],
  ['Eucla', 128.88, -31.68, 'Australia/Eucla'],
  ['Adelaide', 138.6, -34.93, 'Australia/Adelaide'],
  ['Brisbane', 153.03, -27.47, 'Australia/Brisbane'],
  ['Sydney', 151.21, -33.87, 'Australia/Sydney'],
  ['Auckland', 174.76, -36.85, 'Pacific/Auckland'],
  ['Chatham Islands', -176.55, -43.95, 'Pacific/Chatham'],
  ['Suva', 178.44, -18.14, 'Pacific/Fiji'],
  ['Kiritimati', -157.4, 1.87, 'Pacific/Kiritimati'],
  ['McMurdo Station', 166.67, -77.85, 'Antarctica/McMurdo'],
  ['mid-Atlantic', -40, 30, 'Etc/GMT+3'],
  ['north Pacific', 175, 40, 'Etc/GMT-12'],
  ['Gulf of Guinea', 0, 0, 'Etc/GMT'],
];

describe('the bundled time-zone map', () => {
  it.each(PLACES)('puts %s in the right zone', (_place, lon, lat, tzid) => {
    expect(zoneAt(lon, lat, zones)?.tzid).toBe(tzid);
  });

  it('covers the whole world, so there is always a clock to show', () => {
    const uncovered: string[] = [];
    for (let lat = -89; lat <= 89; lat += 2) {
      for (let lon = -179; lon <= 179; lon += 2) if (!zoneAt(lon, lat, zones)) uncovered.push(`${lon},${lat}`);
    }
    expect(uncovered).toEqual([]);
  });

  it('names only zones the browser can tell the time in', () => {
    const unknown = [...new Set(zones.map((zone) => zone.tzid))].filter((timeZone) => {
      try {
        new Intl.DateTimeFormat('en-GB', { timeZone });
        return false;
      } catch {
        return true;
      }
    });
    expect(unknown).toEqual([]);
  });

  it('stays small enough to load on demand', () => {
    expect(gzipSync(raw).length).toBeLessThan(250_000);
  });
});
