/**
 * Checks a finished build: every asset it names exists under the app base, and the data has aircraft to show.
 *
 *   VITE_BASE=/aeroglobe/ npm run build:check            checks dist/
 *   VITE_BASE=/aeroglobe/ npm run build:check -- other/  checks another directory
 */
import assert from 'node:assert/strict';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { decodeSamples, type HourChunk } from '../shared/trackCodec';
import { latestDay, latestHour, type Catalog, type FlightRecord } from '../src/services/staticData';

const MIN_SAMPLE_FLIGHTS = 1000;
const FONTS = ['b612', 'archivo'];

const base = process.env.VITE_BASE ?? '/';
const dist = process.argv[2] ?? 'dist';

const readJson = async <T>(file: string) => JSON.parse(await readFile(join(dist, file), 'utf8')) as T;

async function requireFile(file: string, why: string): Promise<void> {
  const size = await stat(join(dist, file)).then((entry) => entry.size, () => 0);
  assert(size > 0, `${why}: ${file} is missing or empty`);
}

/** The path inside the build that a URL on the page points to, or null when it is on another site. */
function localPath(url: string, site: string | null): string | null {
  const own = site && url.startsWith(site) ? base + url.slice(site.length) : url;
  if (/^(?:https?:)?\/\/|^(?:data|mailto|tel):|^#/.test(own)) return null;
  const path = own.replace(/[?#].*$/, '');
  if (!path.startsWith('/')) return path;
  assert(path.startsWith(base), `asset outside app base: ${url}`);
  return path.slice(base.length);
}

const html = await readFile(join(dist, 'index.html'), 'utf8');
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const canonical = [...html.matchAll(/<link\b[^>]*>/g)].map((match) => match[0]).find((tag) => attribute(tag, 'rel') === 'canonical');
const site = canonical ? attribute(canonical, 'href') : null;
for (const [tag] of html.matchAll(/<(?:script|link|img|source)\b[^>]*>/g)) {
  if (tag === canonical) continue;
  const url = attribute(tag, 'src') ?? attribute(tag, 'href');
  const file = url && localPath(url, site);
  if (file) await requireFile(file, 'index.html');
}
let previews = 0;
for (const [tag] of html.matchAll(/<meta\b[^>]*>/g)) {
  const name = attribute(tag, 'property') ?? attribute(tag, 'name') ?? '';
  if (!/^(?:og|twitter):image(?::url|:secure_url)?$/.test(name)) continue;
  const file = localPath(attribute(tag, 'content') ?? '', site);
  if (!file) continue;
  await requireFile(file, `link preview (${name})`);
  previews++;
}

const manifest = /<link\b[^>]*rel="manifest"[^>]*>/.exec(html)?.[0];
if (manifest) {
  const file = localPath(attribute(manifest, 'href') ?? '', site)!;
  const { icons = [] } = await readJson<{ icons?: { src: string }[] }>(file);
  for (const icon of icons) await requireFile(icon.src.startsWith('/') ? localPath(icon.src, site)! : posix.join(posix.dirname(file), icon.src), 'web manifest');
}

const assets = await readdir(join(dist, 'assets'));
for (const sheet of assets.filter((name) => name.endsWith('.css'))) {
  const css = await readFile(join(dist, 'assets', sheet), 'utf8');
  for (const [, raw] of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
    const file = localPath(raw, site);
    if (file) await requireFile(raw.startsWith('/') ? file : posix.join('assets', file), sheet);
  }
}
for (const font of FONTS) {
  assert(assets.some((name) => name.toLowerCase().startsWith(font) && name.endsWith('.woff2')), `font ${font} is not bundled`);
}

for (const asset of ['Cesium.js', 'Widgets/widgets.css', 'Workers', 'Assets', 'ThirdParty']) await access(join(dist, 'cesium', asset));
for (const texture of ['earth-day.webp', 'earth-night.webp']) await requireFile(`textures/${texture}`, 'globe imagery');
for (const [file, object] of [['geo/countries-50m.json', 'countries'], ['geo/timezones.topo.json', 'timezones']]) {
  const topology = await readJson<{ objects?: Record<string, { geometries?: unknown[] }> }>(file);
  assert((topology.objects?.[object]?.geometries?.length ?? 0) > 100, `${file} has too few ${object} to be the world`);
}

const catalog = await readJson<Catalog>('data/catalog.json');
const day = latestDay(catalog);
const hour = day && latestHour(day);
assert(hour, 'build has no aircraft hour');
const chunk = await readJson<HourChunk>(join('data', hour.file));
const tracks = chunk.a.map((entry) => decodeSamples(entry.p, chunk.t0));
assert(tracks.some((points) => points.some((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))), 'build has no renderable aircraft');
const observedTrails = tracks.filter((points) =>
  points.some((point) => point.t > points[0].t && (point.lat !== points[0].lat || point.lon !== points[0].lon))).length;
assert(observedTrails > 0, 'build has no observed flight trails');
for (const file of [catalog.airportsFile, catalog.airlinesFile, catalog.timezonesFile]) await requireFile(join('data', file), 'reference data');
for (const catalogDay of catalog.days) {
  for (const file of [catalogDay.flightsFile, ...catalogDay.hours.map((entry) => entry.file)]) await requireFile(join('data', file), catalogDay.date);
}

const sample = catalog.days.find((candidate) => candidate.source === 'simulated');
assert(sample, 'build has no sample day');
const { flights } = await readJson<{ flights: FlightRecord[] }>(join('data', sample.flightsFile));
assert(flights.length >= MIN_SAMPLE_FLIGHTS, `sample day has ${flights.length} flights, expected at least ${MIN_SAMPLE_FLIGHTS}`);
assert(sample.hours.every((entry) => entry.aircraft > 0), 'sample day has an hour with no aircraft');

console.log([
  `Build in ${dirname(join(dist, 'index.html'))} verified at ${base}`,
  `opens on ${day.date} (${day.source}) with ${chunk.a.length} aircraft entries and ${observedTrails} observed trails`,
  `sample day has ${flights.length} flights`,
  previews > 0 ? 'link preview image present' : 'no local link preview image named',
].join('; ') + '.');
