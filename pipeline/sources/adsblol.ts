import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseTraceFile, type ReadsbTrace } from '../readsb';
import type { TraceSource } from './types';

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

/** Returns the adsb.lol history repository for the year prefix of a YYYY-MM-DD date. */
export function releaseRepo(date: string): string {
  return `adsblol/globe_history_${date.slice(0, 4)}`;
}

/** Selects the production tag for a YYYY-MM-DD date with the lowest numeric suffix; null if none match. */
export function pickRelease(tags: string[], date: string): string | null {
  const prefix = `v${date.replaceAll('-', '.')}-planes-readsb-prod-`;
  const suffixes = tags
    .filter((t) => t.startsWith(prefix) && /^\d+$/.test(t.slice(prefix.length)))
    .map((t) => Number(t.slice(prefix.length)))
    .sort((a, b) => a - b);
  return suffixes.length ? `${prefix}${suffixes[0]}` : null;
}

/** Split tar parts (`.tar.aa`, `.tar.ab`, ...) or a plain `.tar`, in concatenation order. */
export function selectTarParts<T extends { name: string }>(assets: T[]): T[] {
  return assets
    .filter((a) => /\.tar\.[a-z]{2}$/.test(a.name) || a.name.endsWith('.tar'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Recognizes the trace_full_ basename prefix without checking the extension or file contents. */
export function isTraceFile(basename: string): boolean {
  return basename.startsWith('trace_full_');
}

/** Builds GitHub JSON request headers, using GITHUB_TOKEN for bearer authentication when set. */
function ghHeaders(): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

/** Formats a GET failure, adding token guidance for 403/429 based on whether a token was supplied. */
export function httpErrorMessage(url: string, status: number, statusText: string, hasToken: boolean): string {
  const base = `GET ${url} failed: ${status} ${statusText}`;
  if (status !== 403 && status !== 429) return base;
  return `${base} — GitHub API rate limit or access denied; ${
    hasToken ? 'GITHUB_TOKEN was set but rejected' : 'set GITHUB_TOKEN to raise the limit'
  }`;
}

/** Fetches with GitHub headers; rejects non-OK responses and propagates network errors. */
async function ghGet(url: string): Promise<Response> {
  const token = process.env.GITHUB_TOKEN;
  const res = await fetch(url, { headers: ghHeaders() });
  if (!res.ok) throw new Error(httpErrorMessage(url, res.status, res.statusText, Boolean(token)));
  return res;
}

interface ReleaseInfo {
  tag_name: string;
  assets?: ReleaseAsset[];
}

const MAX_RELEASE_PAGES = 4;

/** Fetches up to four pages of 100 releases from an owner/repo, propagating request and JSON parsing errors. */
async function listReleases(repo: string): Promise<ReleaseInfo[]> {
  const all: ReleaseInfo[] = [];
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    const res = await ghGet(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`);
    const batch = (await res.json()) as ReleaseInfo[];
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

/** True when the part is absent or its size differs from the release asset's size. */
export function needsDownload(existingSize: number | null, assetSize: number): boolean {
  return existingSize === null || existingSize !== assetSize;
}

/** Returns the stat-reported size in bytes, or null on any stat error. */
async function fileSize(p: string): Promise<number | null> {
  try {
    return (await stat(p)).size;
  } catch {
    return null;
  }
}

/**
 * Downloads an asset to dest, overwriting an existing file. Rejects non-OK responses or
 * a missing response body and propagates network/stream errors; a partial file may remain.
 */
async function download(asset: ReleaseAsset, dest: string): Promise<void> {
  const res = await fetch(asset.browser_download_url);
  if (!res.ok) throw new Error(httpErrorMessage(asset.browser_download_url, res.status, res.statusText, false));
  if (!res.body) throw new Error(`download ${asset.name} failed: empty body`);
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(dest));
}

/** Member filter args: GNU tar needs --wildcards; bsdtar (macOS, Windows) globs member patterns by default. */
function traceFilterArgs(): string[] {
  let version = '';
  try {
    version = execFileSync('tar', ['--version'], { encoding: 'utf8' });
  } catch {
    // Unknown tar: fall through to the bsdtar form; extraction errors surface below.
  }
  return version.includes('GNU tar') ? ['--wildcards', '*trace_full_*'] : ['*trace_full_*'];
}

/**
 * Extracts archive members matching *trace_full_* into the existing extractDir, reading
 * split parts in the supplied order. Requires tar on PATH and rejects launch failures
 * or an unsuccessful tar exit, including its exit code and stderr in the latter error.
 */
export async function extract(partPaths: string[], extractDir: string): Promise<void> {
  const tar = spawn('tar', ['-x', '-f', '-', '-C', extractDir, ...traceFilterArgs()], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  tar.stderr.on('data', (d: Buffer) => {
    stderr += d.toString();
  });
  const exited = new Promise<void>((resolve, reject) => {
    tar.on('error', reject);
    tar.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}: ${stderr.trim()}`))));
  });
  // tar may exit after the end-of-archive marker without draining stdin; writes then fail with
  // EPIPE and the source never ends, so stop feeding once tar's stdin is gone.
  let stdinGone = false;
  const stdinClosed = new Promise<void>((resolve) => {
    const done = () => {
      stdinGone = true;
      resolve();
    };
    tar.stdin.on('error', done);
    tar.stdin.on('close', done);
  });
  const feed = (async () => {
    for (const p of partPaths) {
      if (stdinGone) break;
      const src = createReadStream(p);
      // pipe() (not pipeline()) so per-part listeners are removed on unpipe and don't pile up on stdin.
      await Promise.race([
        new Promise<void>((resolve, reject) => {
          src.on('error', reject);
          src.on('end', resolve);
          src.pipe(tar.stdin, { end: false });
        }),
        stdinClosed,
      ]).finally(() => src.destroy());
    }
    if (!stdinGone) tar.stdin.end();
  })();
  // A failed feed must not leave tar waiting on stdin.
  feed.catch(() => tar.stdin.destroy());
  // If tar dies early, writes fail with EPIPE; surface tar's own error first.
  await Promise.all([exited, feed.catch(() => exited)]);
}

/** Yields regular-file paths depth-first with names sorted within each directory; directory read errors propagate. */
async function* walk(dir: string): AsyncGenerator<string> {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

/** Lists the archive parts of the release for a YYYY-MM-DD date. */
async function findParts(date: string): Promise<ReleaseAsset[]> {
  const repo = releaseRepo(date);
  const releases = await listReleases(repo);
  const tag = pickRelease(
    releases.map((r) => r.tag_name),
    date,
  );
  if (!tag) {
    const capped = releases.length >= MAX_RELEASE_PAGES * 100;
    throw new Error(
      `No adsb.lol release for ${date}${capped ? ` (searched the newest ${releases.length} releases)` : ''}`,
    );
  }
  const parts = selectTarParts(releases.find((r) => r.tag_name === tag)?.assets ?? []);
  if (parts.length === 0) throw new Error(`Release ${tag} has no tar assets`);
  return parts;
}

/** Downloads parts into workDir, reusing those already there with the right size. */
async function downloadParts(parts: ReleaseAsset[], workDir: string): Promise<string[]> {
  const partPaths: string[] = [];
  for (const a of parts) {
    const dest = join(workDir, a.name);
    if (needsDownload(await fileSize(dest), a.size)) {
      console.log(`downloading ${a.name} (${(a.size / 1e6).toFixed(0)} MB)`);
      await download(a, dest);
    } else {
      console.log(`reusing ${a.name}`);
    }
    partPaths.push(dest);
  }
  return partPaths;
}

/** Finds the parts of one date's archive in a directory. Parts of two archives would join into nonsense. */
async function localParts(date: string, dir: string): Promise<string[]> {
  const prefix = `v${date.replaceAll('-', '.')}-`;
  const parts = selectTarParts((await readdir(dir)).filter((name) => name.startsWith(prefix)).map((name) => ({ name })));
  if (parts.length === 0) throw new Error(`${dir} has no ${prefix}*.tar files`);
  if (new Set(parts.map(({ name }) => name.replace(/\.tar.*$/, ''))).size > 1) throw new Error(`${dir} has more than one archive for ${date}`);
  return parts.map(({ name }) => join(dir, name));
}

/**
 * Creates a source that reads adsb.lol traces on iteration, using workDir for downloaded archive parts and extraction.
 * With archiveDir, the parts are read from there, without asking GitHub, and left in place. It must be outside workDir.
 */
export function adsblolSource(workDir: string, archiveDir?: string): TraceSource {
  const toArchive = archiveDir ? relative(resolve(workDir), resolve(archiveDir)) : '..';
  if (!toArchive.startsWith('..') && !isAbsolute(toArchive)) {
    throw new Error(`--archive ${archiveDir} is inside the work directory ${workDir}, which is emptied. Choose another --work-dir`);
  }
  return {
    name: 'adsblol',
    attribution: '© adsb.lol contributors, ODbL',
    /**
     * Yields parsed trace_full_ files for a YYYY-MM-DD date without validating their schema.
     * Recreates workDir/x and deletes downloaded parts after extraction; extracted files remain. Unreadable or unparseable traces
     * are skipped. Rejects a missing release, missing tar assets, or no readable traces,
     * and propagates release lookup, download, extraction, and filesystem errors.
     */
    async *traces(date: string): AsyncGenerator<ReadsbTrace> {
      const local = archiveDir ? await localParts(date, archiveDir) : null;
      const parts = local ? [] : await findParts(date);
      const extractDir = join(workDir, 'x');
      // Downloaded parts are reused across runs; extracted traces never are.
      await rm(extractDir, { recursive: true, force: true });
      await mkdir(extractDir, { recursive: true });
      const partPaths = local ?? await downloadParts(parts, workDir);
      console.log('extracting…');
      await extract(partPaths, extractDir);
      if (!local) await Promise.all(partPaths.map((p) => rm(p, { force: true })));

      let found = 0;
      let skipped = 0;
      for await (const file of walk(extractDir)) {
        if (!isTraceFile(basename(file))) continue;
        let trace: ReadsbTrace;
        try {
          trace = parseTraceFile(await readFile(file));
        } catch {
          skipped++;
          continue;
        }
        found++;
        yield trace;
      }
      if (skipped > 0) console.warn(`skipped ${skipped} unreadable trace files`);
      if (found === 0) throw new Error(`No readable trace_full_* files in the archive of ${date}`);
    },
  };
}
