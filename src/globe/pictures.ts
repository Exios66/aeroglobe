import type { Theme } from '../hooks/useTheme';
import { CanvasTileProvider, createTileCanvas, TILE_PX, type Bounds } from './vectorTiles';

/**
 * Colour grading for the photographs of the Earth. The bundled pictures and the sharper tiles that
 * replace them up close pass through the same functions, so both sit in the interface's palette
 * and aircraft carry the colour.
 */

/** Reworks RGBA pixels in place. */
export type Grade = (pixels: Uint8ClampedArray) => void;

type Rgb = readonly [number, number, number];

interface DayPalette {
  /** Water from the deepest basin to the shallowest shelf. */
  deep: Rgb;
  shelf: Rgb;
  /** Land: how much of its own colour is kept, the tint over it, and its brightness. */
  saturation: number;
  tint: Rgb;
  gain: number;
  gamma: number;
}

const DAY: Record<Theme, DayPalette> = {
  night: { deep: [4, 8, 27], shelf: [15, 31, 70], saturation: 0.72, tint: [0.98, 0.96, 1.04], gain: 0.66, gamma: 1.02 },
  day: { deep: [44, 78, 146], shelf: [84, 136, 208], saturation: 0.9, tint: [1, 1, 1], gain: 0.92, gamma: 0.72 },
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Land in a daylight picture: muted, tinted and dimmed, so that the aircraft carry the colour. Returns one channel. */
function landTone(theme: Theme): (own: number, luma: number, channel: number) => number {
  const { saturation, tint, gain, gamma } = DAY[theme];
  const tone = Float32Array.from({ length: 256 }, (_, value) => 255 * gain * (value / 255) ** gamma);
  return (own, luma, channel) => tone[Math.min(255, Math.max(0, Math.round(luma + (own - luma) * saturation)))] * tint[channel];
}

/** How surely a pixel of the Blue Marble is water. Seas are blue in it and lakes nearly black, darker than any land. */
function marbleWater(r: number, g: number, b: number): number {
  const warmest = Math.max(r, g);
  return Math.max(clamp01((b - warmest * 1.12) / (b * 0.22 + 2)), clamp01((15 - warmest) / 6));
}

/** Grades a daylight picture: water is remapped to the theme's blues, land is muted and tinted. */
export function dayGrade(theme: Theme): Grade {
  const { deep, shelf } = DAY[theme];
  const land = landTone(theme);
  return (pixels) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const water = marbleWater(r, g, b);
      const depth = clamp01((b - 48) / 95);
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const ground = land(c === 0 ? r : c === 1 ? g : b, luma, c);
        const sea = deep[c] + (shelf[c] - deep[c]) * depth;
        pixels[i + c] = ground + (sea - ground) * water;
      }
    }
  };
}

/**
 * Per channel, the curve that turns Landsat's colours into the Blue Marble's, so that one picture can
 * replace the other without a jump. Fitted to 793 patches of land in 16 regions; half the patches
 * land within 8 levels out of 255.
 */
const LANDSAT_CURVE = [
  { gain: 0.717, gamma: 1.157 },
  { gain: 0.777, gamma: 1.315 },
  { gain: 0.597, gamma: 1.211 },
] as const;
const LANDSAT_TONE = LANDSAT_CURVE.map(({ gain, gamma }) => (
  Float32Array.from({ length: 256 }, (_, value) => 255 * gain * (value / 255) ** gamma)
));

/** What is known of the water in a tile. Both pictures have four channels and the tile's size. */
export interface Sea {
  /** The colour of the water, carried on over the land beside it. */
  colour: Uint8ClampedArray;
  /** Red: water on the map of water. Green: 0 far from any water, 128 at its edge, 255 well out in it. */
  mask: Uint8ClampedArray;
}

/** A Landsat pixel at or below this has no picture. Compression leaves a little noise in the black. */
const BLANK = 12;

/**
 * How surely a pixel is water, from Landsat's infrared picture (bands 7, 4 and 3 as red, green and blue).
 * Water takes in infrared whatever is in it: silt and shallows stay below 30 where plants, soil, concrete
 * and haze return 80 and more. Deep shade in the mountains is as dark, so it needs known water nearby.
 */
export function infraredWater(band7: number, band4: number, near: number): number {
  return clamp01((62 - Math.max(band7, band4)) / 25) * near;
}

/**
 * Grades a Landsat tile in place. Its land is drawn over the water of the Blue Marble, because Landsat's
 * own was photographed in strips on different days, with cloud and ice, and the strips show. The tile is
 * left transparent where Landsat has no picture or the water is not known. Without the infrared picture,
 * the map of water alone decides.
 */
export function landsatGrade(theme: Theme): (pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, sea: Sea | null) => void {
  const land = landTone(theme);
  return (pixels, infrared, sea) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      const band7 = infrared ? infrared[i] : 255;
      const band4 = infrared ? infrared[i + 1] : 255;
      const band3 = infrared ? infrared[i + 2] : 255;
      const known = sea ? sea.mask[i] / 255 : 0;
      // Where strips of Landsat meet, some channels stop short of the others.
      const brightest = Math.max(band7, band3);
      const torn = infrared !== null && brightest > 90 && Math.min(red, green, blue) < brightest * 0.35;
      const blank = torn || Math.max(red, green, blue) <= BLANK;
      if (blank && known < 0.5) {
        pixels[i + 3] = 0;
        continue;
      }
      const toSea = sea ? sea.mask[i + 1] / 127.5 : 0;
      let water = known;
      if (infrared) {
        // Out at sea everything is water but green islands: the rest is cloud, ice or a passing ship.
        const plants = clamp01((band4 - band7 - 15) / 20) * clamp01((band4 - band3) / 20);
        water = Math.max(infraredWater(band7, band4, clamp01(toSea * 2)), clamp01(toSea - 1) * (1 - plants));
      }
      // Snow is bright in all but band 7. It keeps its own colour: the fitted curves would turn it khaki.
      const snow = infrared
        ? clamp01((band3 - band7 - 40) / 60) * clamp01((band4 - 60) / 60)
        : clamp01((Math.min(red, green, blue) - 130) / 60);
      const r = LANDSAT_TONE[0][red] + (red * 0.98 - LANDSAT_TONE[0][red]) * snow;
      const g = LANDSAT_TONE[1][green] + (green * 0.98 - LANDSAT_TONE[1][green]) * snow;
      const b = LANDSAT_TONE[2][blue] + (blue * 0.98 - LANDSAT_TONE[2][blue]) * snow;
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const ground = land(c === 0 ? r : c === 1 ? g : b, luma, c);
        pixels[i + c] = sea ? ground + (sea.colour[i + c] - ground) * water : ground;
      }
    }
  };
}

/** Pixels of the map of water, about 600 m each, from the shore to open water and to where no water is near. */
const OFFSHORE = 2;
const INLAND = 4;

/** Distance in pixels from each pixel to the nearest one where `is` holds, counted along rows, columns and diagonals up to `most`. */
function distanceTo(is: (n: number) => boolean, size: number, most: number): Uint8Array {
  const far = new Uint8Array(size * size);
  for (let n = 0; n < far.length; n++) far[n] = is(n) ? 0 : most;
  const step = (n: number, x: number, y: number, back: 1 | -1) => {
    const row = y - back >= 0 && y - back < size ? n - back * size : -1;
    let least = far[n];
    if (x - back >= 0 && x - back < size) least = Math.min(least, far[n - back] + 1);
    if (row >= 0) for (let u = Math.max(0, x - 1); u <= Math.min(size - 1, x + 1); u++) least = Math.min(least, far[row - x + u] + 1);
    far[n] = least;
  };
  for (let n = 0; n < far.length; n++) step(n, n % size, Math.floor(n / size), 1);
  for (let n = far.length - 1; n >= 0; n--) step(n, n % size, Math.floor(n / size), -1);
  return far;
}

/**
 * Splits a square Blue Marble tile into the graded colour of its water, on transparency, and the mask
 * that `Sea` describes. `map` is the same tile of the map of water, which is opaque where there is any;
 * without it, water is told by its colour.
 */
export function splitSea(
  pixels: Uint8ClampedArray, map: Uint8ClampedArray | null, size: number, theme: Theme,
): { water: Uint8ClampedArray; mask: Uint8ClampedArray } {
  const { deep, shelf } = DAY[theme];
  const water = Uint8ClampedArray.from(pixels);
  const mask = new Uint8ClampedArray(pixels.length);
  dayGrade(theme)(water);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    // How far the water is from blue and turquoise: silt, weed or a coast in the same pixel. Dark green
    // counts in full, because the compression of these tiles shifts its colour from one to the next.
    const murk = clamp01(Math.max((r * 1.25 + 8 - g) / 12, (g * 0.8 - b) / 12, (100 - b) / 30));
    const wet = map ? map[i + 3] > 127 : marbleWater(r, g, b) > 0.9 || murk < 0.5;
    // Each pixel is coloured from itself alone, so that the tiles meet without a seam.
    const depth = clamp01((b - 48) / 95);
    for (let c = 0; c < 3; c++) water[i + c] += (deep[c] + (shelf[c] - deep[c]) * depth - water[i + c]) * murk;
    water[i + 3] = wet ? 255 : 0;
    mask[i] = wet ? 255 : 0;
    mask[i + 3] = 255;
  }
  const toWater = distanceTo((n) => mask[n * 4] > 0, size, INLAND);
  const toLand = distanceTo((n) => mask[n * 4] === 0, size, OFFSHORE);
  for (let n = 0; n < size * size; n++) {
    // A murky pixel at the coast is part land: the water beside it gives a better colour.
    if (toLand[n] === 1 && marbleWater(pixels[n * 4], pixels[n * 4 + 1], pixels[n * 4 + 2]) <= 0.9) water[n * 4 + 3] = 0;
    mask[n * 4 + 1] = mask[n * 4] ? 128 + (127 * toLand[n]) / OFFSHORE : 128 * (1 - toWater[n] / INLAND);
  }
  return { water, mask };
}

const LAMP_DIM: Rgb = [255, 150, 72];
const LAMP_BRIGHT: Rgb = [255, 236, 204];

/**
 * Keeps only the lamps of a night picture, as warm light on transparency. Moonlit ground in these
 * pictures is blue and lamps are close to white, so the ratio of red to blue tells them apart.
 * `gain` allows for sources of different brightness.
 */
export function lampGrade(gain: number): Grade {
  return (pixels) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const luma = (0.3 * pixels[i] + 0.59 * pixels[i + 1] + 0.11 * pixels[i + 2]) * gain;
      const warmth = clamp01((pixels[i] / (pixels[i + 2] + 1) - 0.42) / 0.4);
      const lamp = clamp01((luma * warmth - 14) / 106);
      const white = lamp * lamp;
      for (let c = 0; c < 3; c++) pixels[i + c] = LAMP_DIM[c] + (LAMP_BRIGHT[c] - LAMP_DIM[c]) * white;
      pixels[i + 3] = 250 * lamp;
    }
  };
}

/** Ink on paper for a street map after dark: paper, lettering, and water. */
const STREET_NIGHT: Record<'paper' | 'ink' | 'water', Rgb> = { paper: [22, 30, 72], ink: [214, 224, 255], water: [9, 14, 46] };

/**
 * Street maps are drawn on white paper. For the night theme lightness is turned over onto indigo,
 * with some of each road's own colour kept; the day theme only quiets the colours.
 */
export function streetGrade(theme: Theme): Grade {
  const { paper, ink, water } = STREET_NIGHT;
  return (pixels) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const b = pixels[i + 2];
      const luma = 0.3 * r + 0.59 * pixels[i + 1] + 0.11 * b;
      const dark = clamp01((246 - luma) / 190);
      const wet = clamp01((b - r - 22) / 24) * clamp01((luma - 150) / 40);
      for (let c = 0; c < 3; c++) {
        const colour = pixels[i + c] - luma;
        if (theme === 'day') pixels[i + c] = luma + colour * 0.8;
        else {
          const land = paper[c] + (ink[c] - paper[c]) * dark + colour * 0.55;
          pixels[i + c] = land + (water[c] - land) * wet;
        }
      }
    }
  };
}

/** Fetches and decodes a picture without blocking the page. */
export async function loadPicture(url: string, signal?: AbortSignal): Promise<ImageBitmap> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url} failed to load (${response.status})`);
  return createImageBitmap(await response.blob());
}

/** The deepest level of a 2:1 world picture that still has pixels of its own. */
function nativeLevel(width: number): number {
  return Math.max(0, Math.ceil(Math.log2(width / (2 * TILE_PX))));
}

/** Levels made past the picture's own detail: enlarging before grading keeps edges round, not blocky. */
const ENLARGED_LEVELS = 2;
/** Source pixels drawn beyond each edge of a tile, so that enlarged neighbours meet without a seam. */
const MARGIN = 4;

/** Cuts a graded world picture (longitude across, latitude down) into tiles. */
export class PictureTileProvider extends CanvasTileProvider {
  constructor(picture: ImageBitmap, grade: Grade, onTile: () => void) {
    const perDegree = picture.width / 360;
    const [, ctx] = createTileCanvas(TILE_PX, true);
    ctx.imageSmoothingQuality = 'high';
    super({
      paint: (tile: Bounds) => {
        const size = (tile.east - tile.west) * perDegree;
        const zoom = TILE_PX / size;
        const left = (tile.west + 180) * perDegree - MARGIN;
        const top = (90 - tile.north) * perDegree - MARGIN;
        const source = size + MARGIN * 2;
        // Parts of the margin off the edge of the picture are left unpainted, outside the tile.
        ctx.drawImage(picture, left, top, source, source, -MARGIN * zoom, -MARGIN * zoom, source * zoom, source * zoom);
        const image = ctx.getImageData(0, 0, TILE_PX, TILE_PX);
        grade(image.data);
        return image;
      },
      maximumLevel: nativeLevel(picture.width) + ENLARGED_LEVELS,
      onTile,
    });
  }
}

/** The part of a map tile's ancestor, `levels` above it, that covers the tile, in pixels of the ancestor. */
export function partOfAncestor(x: number, y: number, levels: number, size: number): { left: number; top: number; side: number } {
  const across = 2 ** levels;
  const side = size / across;
  return { left: (x % across) * side, top: (y % across) * side, side };
}

/** Sizes, in pixels, that a whole sea tile is shrunk to so that its colour runs on over the land beside it. */
const SEA_SPREAD = [32, 128];

/** The water of one Blue Marble tile, ready to be cut into the Landsat tiles below it. */
export interface SeaTile {
  colour: HTMLCanvasElement;
  mask: HTMLCanvasElement;
}

type Tile = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

/** The pixels of a picture, or of part of it, drawn at `size`. */
function pixelsOf(picture: Tile, size: number, part = { left: 0, top: 0, side: picture.width }): Uint8ClampedArray {
  const [, ctx] = createTileCanvas(size, true);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, part.left, part.top, part.side, part.side, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

/**
 * Joins one Landsat tile with the water of the Blue Marble tile above it. The infrared picture is asked
 * for only if there is land in the tile: out at sea nothing of Landsat is used.
 */
export async function landsatTile(
  image: Tile,
  infrared: () => Promise<ImageBitmap | null>,
  tile: SeaTile | null,
  part: { left: number; top: number; side: number },
  theme: Theme,
): Promise<ImageData> {
  const size = image.width;
  const sea: Sea | null = tile && { colour: pixelsOf(tile.colour, size, part), mask: pixelsOf(tile.mask, size, part) };
  if (sea?.mask.every((value, i) => i % 4 > 1 || value > 250)) return new ImageData(new Uint8ClampedArray(sea.colour), size, size);
  const picture = await infrared();
  const land = gradeTile(image, () => undefined);
  const bands = picture && pixelsOf(picture, size);
  picture?.close();
  landsatGrade(theme)(land.data, bands, sea);
  return land;
}

function seaTile(picture: ImageBitmap, map: ImageBitmap | null, theme: Theme): SeaTile {
  const size = picture.width;
  const { water, mask } = splitSea(pixelsOf(picture, size), map && pixelsOf(map, size), size, theme);
  picture.close();
  map?.close();
  const put = (ctx: CanvasRenderingContext2D, data: Uint8ClampedArray) => {
    const pixels = ctx.createImageData(size, size);
    pixels.data.set(data);
    ctx.putImageData(pixels, 0, 0);
  };
  const [flat, flatCtx] = createTileCanvas(size);
  put(flatCtx, water);
  const [colour, ctx] = createTileCanvas(size);
  const [r, g, b] = DAY[theme].deep;
  ctx.fillStyle = `rgb(${r} ${g} ${b})`;
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  for (const spread of SEA_SPREAD) {
    const [small, shrink] = createTileCanvas(spread);
    shrink.imageSmoothingQuality = 'high';
    shrink.drawImage(flat, 0, 0, spread, spread);
    ctx.drawImage(small, 0, 0, size, size);
  }
  ctx.drawImage(flat, 0, 0);
  const [masks, maskCtx] = createTileCanvas(size);
  put(maskCtx, mask);
  return { colour, mask: masks };
}

/** Milliseconds before each further try at a picture. */
const RETRIES_MS = [400, 1500];
const PICTURE_TIMEOUT_MS = 12_000;

/** Fetches a picture, trying again a little later if that fails. Null when it cannot be had. */
export async function loadPatiently(url: string): Promise<ImageBitmap | null> {
  for (const wait of [...RETRIES_MS, null]) {
    try {
      return await loadPicture(url, AbortSignal.timeout(PICTURE_TIMEOUT_MS));
    } catch {
      if (wait !== null) await new Promise((resolve) => { setTimeout(resolve, wait); });
    }
  }
  return null;
}

const MAX_SEA_TILES = 24;

type TileUrl = (x: number, y: number, level: number) => string;

/** Fetches Blue Marble tiles with the map of water, and keeps the last few. One that cannot be had is null, and asked for afresh next time. */
export function seaTiles(marble: TileUrl, water: TileUrl, theme: Theme): (x: number, y: number, level: number) => Promise<SeaTile | null> {
  const kept = new Map<string, Promise<SeaTile | null>>();
  return (x, y, level) => {
    const key = `${level}/${x}/${y}`;
    const known = kept.get(key);
    if (known) return known;
    const tile = Promise.all([loadPatiently(marble(x, y, level)), loadPatiently(water(x, y, level))]).then(([picture, map]) => {
      if (!(picture && map) && kept.get(key) === tile) kept.delete(key);
      return picture && seaTile(picture, map, theme);
    });
    kept.set(key, tile);
    if (kept.size > MAX_SEA_TILES) kept.delete(kept.keys().next().value as string);
    return tile;
  };
}

/** Grades one tile fetched from a server. Bitmaps from Cesium arrive upside down, ready for WebGL. */
export function gradeTile(image: ImageBitmap | HTMLImageElement | HTMLCanvasElement, grade: Grade, blankEast = 0): ImageData {
  const { width, height } = image;
  const [, ctx] = createTileCanvas(Math.max(width, height), true);
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    ctx.translate(0, height);
    ctx.scale(1, -1);
  }
  ctx.drawImage(image, 0, 0);
  if (blankEast) {
    // Smoothing would mix the stretched column with the blank ones beside it.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, width - blankEast - 1, 0, 1, height, width - blankEast, 0, blankEast, height);
  }
  const pixels = ctx.getImageData(0, 0, width, height);
  grade(pixels.data);
  return pixels;
}

const SKY_FACES = { positiveX: 'px', negativeX: 'mx', positiveY: 'py', negativeY: 'my', positiveZ: 'pz', negativeZ: 'mz' } as const;

export type SkyFaces = Record<keyof typeof SKY_FACES, ImageData>;

/**
 * Brightness, out of 255, below which the star map holds grain, and stars so faint and many that they
 * look like noise behind the headline.
 */
const SKY_FLOOR = 34;

/** The stars of Cesium's Tycho sky map over the interface's own space colour, without its grey grain. */
export function skyGrade(space: Rgb): Grade {
  return (pixels) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const luma = 0.3 * pixels[i] + 0.59 * pixels[i + 1] + 0.11 * pixels[i + 2];
      const star = clamp01((luma - SKY_FLOOR) / 200) ** 0.65;
      for (let c = 0; c < 3; c++) {
        const own = 150 + (pixels[i + c] - luma) * 1.6 + 60 * star + (c === 2 ? 22 : 0);
        pixels[i + c] = space[c] + own * star;
      }
    }
  };
}

/** Stars brighter than this spread over several pixels of the map, which close up is a square. */
const SPREAD_STAR = 70;

/** Narrows bright stars to their centre: a pixel keeps less the further it is below its brightest neighbour. */
export function narrowStars({ data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>): void {
  const luma = new Uint8ClampedArray(width * height);
  for (let i = 0; i < luma.length; i++) luma[i] = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
  for (let i = 0; i < luma.length; i++) {
    if (luma[i] < SPREAD_STAR) continue;
    const x = i % width;
    const y = (i - x) / width;
    let peak = luma[i];
    for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
      for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) peak = Math.max(peak, luma[row * width + column]);
    }
    const kept = (luma[i] / peak) ** 4;
    for (let c = 0; c < 3; c++) data[i * 4 + c] *= kept;
  }
}

/** Loads and grades the six faces of the star map, one at a time to stay out of the way. */
export async function loadSky(urlOf: (face: string) => string, space: Rgb): Promise<SkyFaces> {
  const grade = skyGrade(space);
  const faces: Partial<SkyFaces> = {};
  for (const [name, suffix] of Object.entries(SKY_FACES) as [keyof SkyFaces, string][]) {
    const picture = await loadPicture(urlOf(suffix));
    const [, ctx] = createTileCanvas(picture.width, true);
    ctx.drawImage(picture, 0, 0);
    picture.close();
    const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    narrowStars(image);
    grade(image.data);
    faces[name] = image;
  }
  return faces as SkyFaces;
}
