import { chmod, cp, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { SCHEMA_VERSION } from '../shared/dataFormat';
import { mergeCatalog } from './catalog';
import type { Catalog } from './types';

async function readCatalog(dir: string): Promise<Catalog | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'catalog.json'), 'utf8')) as Catalog;
  } catch {
    return null;
  }
}

/**
 * Copies the newest day from any of the given sources, such as `opensky`, out of one data directory
 * and into another that already has a catalog. Returns its date, or null when there is no such day, any of
 * its files is missing, the target already has that date, or the origin is in an older format.
 */
export async function carryDay(from: string, into: string, sources: readonly string[], now = new Date()): Promise<string | null> {
  const [origin, target] = await Promise.all([readCatalog(from), readCatalog(into)]);
  if (!target) throw new Error(`${into} has no catalog to add a day to`);
  const day = (origin?.schemaVersion === SCHEMA_VERSION ? origin.days : [])
    .filter((candidate) => sources.includes(candidate.source) && candidate.hours.some((hour) => hour.aircraft > 0))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!day || target.days.some((existing) => existing.date === day.date)) return null;
  const files = [day.flightsFile, ...day.hours.map((hour) => hour.file)];
  const present = await Promise.all(files.map((file) => stat(join(from, file)).then(() => true, () => false)));
  if (present.includes(false)) return null;

  for (const file of files) await cp(join(from, file), join(into, file));
  const { catalog } = mergeCatalog(target, day, { window: Math.max(3, target.days.length + 1), now });
  await writeFile(join(into, 'catalog.json'), JSON.stringify(catalog, null, 2));
  return day.date;
}

/** Whether a data directory of any format version holds aircraft from one of the sources. */
export async function hasRecording(dir: string, sources: readonly string[]): Promise<boolean> {
  const days = (await readCatalog(dir))?.days ?? [];
  return days.some((day) => sources.includes(day.source) && day.hours?.some((hour) => hour.aircraft > 0));
}

/** Puts a copy of `source` in place of `target` in one rename, so a reader never sees half a directory. */
export async function replaceDir(source: string, target: string): Promise<void> {
  const path = resolve(target);
  const next = await mkdtemp(join(dirname(path), '.aeroglobe-next-'));
  const previous = `${next}-old`;
  try {
    await cp(source, next, { recursive: true });
    // Temporary directories are private to their owner; a web server may run as someone else.
    await chmod(next, 0o755);
    const existed = await rename(path, previous).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    try {
      await rename(next, path);
    } catch (error) {
      if (existed) await rename(previous, path);
      throw error;
    }
    await rm(previous, { recursive: true, force: true });
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}
