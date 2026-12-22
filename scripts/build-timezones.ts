/**
 * Rebuilds `public/geo/timezones.topo.json`: the world's IANA time zones on land and in territorial
 * waters, and nautical zones on the high seas, simplified for a globe.
 *
 *   npm run geo:tz
 *
 * The boundaries come from timezone-boundary-builder by way of the geo-tz npm package, which is
 * pinned below by version and checksum and downloaded into `pipeline/inputs/cache/`. It is not a
 * dependency: it is 74 MB unpacked, and only this script needs it. To move to newer boundaries, change
 * both constants (`npm view geo-tz version dist.integrity`), run this, and run the tests.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { geoTzPieces, nauticalZones, type GeoTzIndex } from '../pipeline/geoTz';

const VERSION = '8.1.11';
const INTEGRITY = 'sha512-doMZRmTm+UjqsgGJ/8ucx0RIZfuF2aRcdUGbyWVbgvWshzfanCBcFSDOzfGr/qR+kututu7casTszmNNm7wQqg==';
const CACHE = 'pipeline/inputs/cache';
const OUT = 'public/geo/timezones.topo.json';
const MAX_BYTES_GZ = 250_000;
/** Xinjiang keeps two clocks; the globe shows China's official one, Asia/Shanghai. */
const LEFT_OUT = 'Asia/Urumqi';
const MAPSHAPER = resolve('node_modules/.bin/mapshaper-xl');

const run = promisify(execFile);

/** Unpacks the pinned geo-tz package, downloading it on first use, and returns its data directory. */
async function geoTzData(scratch: string): Promise<string> {
  const archive = join(CACHE, `geo-tz-${VERSION}.tgz`);
  let body = await readFile(archive).catch(() => null);
  if (!body) {
    const response = await fetch(`https://registry.npmjs.org/geo-tz/-/geo-tz-${VERSION}.tgz`);
    if (!response.ok) throw new Error(`geo-tz download failed: HTTP ${response.status}`);
    body = Buffer.from(await response.arrayBuffer());
  }
  const integrity = `sha512-${createHash('sha512').update(body).digest('base64')}`;
  if (integrity !== INTEGRITY) throw new Error(`${archive} does not match the pinned checksum`);
  await mkdir(CACHE, { recursive: true });
  await writeFile(archive, body);
  await run('tar', ['-xzf', resolve(archive), '-C', scratch]);
  return join(scratch, 'package', 'data');
}

const scratch = await mkdtemp(join(tmpdir(), 'aeroglobe-tz-'));
try {
  const data = await geoTzData(scratch);
  const index = JSON.parse(await readFile(join(data, 'timezones.geojson.index.json'), 'utf8')) as GeoTzIndex;
  const geometry = await readFile(join(data, 'timezones.geojson.geo.dat'));

  const pieces = join(scratch, 'pieces.geojson');
  await pipeline(Readable.from((function* () {
    let separator = '{"type":"FeatureCollection","features":[\n';
    for (const piece of geoTzPieces(index, geometry)) {
      if (piece.properties.tzid === LEFT_OUT) continue;
      yield separator + JSON.stringify(piece);
      separator = ',\n';
    }
    yield ']}';
  })()), createWriteStream(pieces));
  const bands = join(scratch, 'bands.geojson');
  await writeFile(bands, JSON.stringify({ type: 'FeatureCollection', features: nauticalZones() }));

  const out = join(scratch, 'timezones.topo.json');
  await run(MAPSHAPER, [
    '6gb', '-quiet',
    '-i', pieces, 'name=land', 'snap-interval=0.00001',
    '-dissolve', 'tzid', 'allow-overlaps',
    // A disputed area keeps the smaller claimant's clock, so that zones never overlap.
    '-clean', 'overlap-rule=min-area', 'gap-width=200m',
    '-i', bands, 'name=sea',
    '-erase', 'land', 'target=sea',
    '-merge-layers', 'target=land,sea', 'name=timezones',
    '-clean', 'gap-width=1km',
    // Planar, in degrees: on a sphere the pole is one point, and the bands would lose their corners there.
    '-simplify', 'planar', 'weighted', 'interval=0.03', 'keep-shapes',
    '-clean', 'gap-width=100m',
    // Enclaves come before the zones around them, and the sea comes last, so that a reader that ignores
    // holes still finds the right zone first.
    '-each', 'sea = tzid.indexOf("Etc/GMT") === 0, size = this.area',
    '-sort', 'size + (sea ? 1e15 : 0)',
    '-filter-fields', 'tzid',
    '-o', out, 'format=topojson', 'quantization=20000',
  ], { maxBuffer: 64 * 1024 * 1024 });

  const topology = await readFile(out);
  const zones = (JSON.parse(topology.toString('utf8')) as { objects: { timezones: { geometries: unknown[] } } })
    .objects.timezones.geometries.length;
  const bytesGz = gzipSync(topology, { level: 9 }).length;
  if (bytesGz > MAX_BYTES_GZ) throw new Error(`${OUT} would be ${bytesGz} bytes gzipped, over ${MAX_BYTES_GZ}`);
  await writeFile(`${OUT}.tmp`, topology);
  await rename(`${OUT}.tmp`, OUT);
  console.log(`Wrote ${zones} zones to ${OUT}: ${topology.length} bytes, ${bytesGz} gzipped.`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
