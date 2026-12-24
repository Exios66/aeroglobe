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

/**
 * How surely a Landsat pixel is water. Water returns next to no red, and is either nearly black or has
 * some blue in it, which forest and slopes in shade have not. Silty water returns more red, but is
 * bluer than plants and darker than snow in shade. Haze over forest looks the same, so silt counts
 * only as far as `near`, how close known water is.
 */
export function landsatWater(r: number, g: number, b: number, near: number): number {
  const brightest = Math.max(g, b);
  const red = r / (brightest + 6);
  const blue = b / (g + 1);
  const clear = clamp01((0.44 - red) / 0.16) * Math.max(clamp01((blue - 0.38) / 0.16), clamp01((30 - brightest) / 6));
  const mostRed = 0.74 + 0.08 * clamp01((blue - 0.74) / 0.08);
  const silty = clamp01((mostRed - red) / 0.1) * clamp01((blue - 0.62) / 0.08) * clamp01((120 - brightest) / 20);
  const murky = clamp01((0.62 - red) / 0.1) * clamp01((blue - 0.5) / 0.1) * clamp01((140 - brightest) / 20);
  return Math.max(clear, Math.max(silty, murky) * near);
}

/** How surely a Landsat pixel is ground, rather than cloud, ice, haze or silt: plants, or sand that is not white. */
function plainLand(r: number, g: number, b: number): number {
  const warmest = Math.max(r, g);
  return clamp01((r / (g + 1) - 0.5) / 0.15) * clamp01((warmest / (b + 1) - 1.15) / 0.15) * clamp01((225 - warmest) / 25);
}

/** What the Blue Marble says of the water in a tile. Both pictures have four channels and the same size. */
export interface Sea {
  /** The colour of the water, carried on over the land beside it. */
  colour: Uint8ClampedArray;
  /** Red: water here. Green: 0 far from any water, 128 beside it, 255 well out at sea. Blue: water or a dark lake. */
  mask: Uint8ClampedArray;
}

/** A Landsat pixel with no picture. Compression leaves a few levels of noise in the black. */
const BLANK = 6;
/** Blank ground is looked for in squares this many pixels across, so that a black lake is not taken for it. */
const BLANK_CELL = 32;

/** Marks the squares of a tile where all the land of the Blue Marble is blank in Landsat, and those beside them. */
function unphotographed(pixels: Uint8ClampedArray, mask: Uint8ClampedArray | undefined, size: number): Uint8Array {
  const across = Math.ceil(size / BLANK_CELL);
  const blank = new Uint16Array(across * across);
  const land = new Uint16Array(across * across);
  for (let i = 0; i < size * size; i++) {
    const cell = Math.floor(Math.floor(i / size) / BLANK_CELL) * across + Math.floor((i % size) / BLANK_CELL);
    if (mask && mask[i * 4 + 2] > 127) continue;
    land[cell] += 1;
    if (Math.max(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]) <= BLANK) blank[cell] += 1;
  }
  const marked = new Uint8Array(across * across);
  for (let y = 0; y < across; y++) {
    for (let x = 0; x < across; x++) {
      const cell = y * across + x;
      if (!land[cell] || blank[cell] < land[cell] * 0.9) continue;
      for (let v = Math.max(0, y - 1); v <= Math.min(across - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(across - 1, x + 1); u++) marked[v * across + u] = 1;
      }
    }
  }
  return marked;
}

/**
 * Grades a square Landsat tile in place. Its land is drawn over the water of the Blue Marble, because
 * Landsat's own was photographed in strips on different days, with cloud and ice, and the strips show.
 * Where Landsat has no picture, or the water is not known, the tile is left transparent.
 */
export function landsatGrade(theme: Theme): (pixels: Uint8ClampedArray, sea: Sea | null) => void {
  const land = landTone(theme);
  return (pixels, sea) => {
    const size = Math.round(Math.sqrt(pixels.length / 4));
    const across = Math.ceil(size / BLANK_CELL);
    const missing = unphotographed(pixels, sea?.mask, size);
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      const n = i / 4;
      if (Math.max(red, green, blue) <= BLANK * 2 && !(sea && sea.mask[i] > 127)
        && missing[Math.floor(Math.floor(n / size) / BLANK_CELL) * across + Math.floor((n % size) / BLANK_CELL)]) {
        pixels[i + 3] = 0;
        continue;
      }
      const toSea = sea ? sea.mask[i + 1] / 127.5 : 0;
      let water = landsatWater(red, green, blue, clamp01(toSea * 3));
      if (sea) {
        const { mask } = sea;
        const dark = clamp01((64 - Math.max(red, green, blue)) / 16);
        const hazy = clamp01((blue / Math.max(1, red, green) - 1.04) / 0.08);
        water = Math.max(water, Math.max(dark, hazy) * (mask[i] / 255), (1 - plainLand(red, green, blue)) * clamp01(toSea - 1));
      }
      // Snow stays white: the fitted curves would turn it khaki.
      const snow = clamp01((Math.min(red, green, blue) - 130) / 60) * clamp01((40 - (Math.max(red, green, blue) - Math.min(red, green, blue))) / 20);
      const r = LANDSAT_TONE[0][red] + (red * 0.98 - LANDSAT_TONE[0][red]) * snow;
      const g = LANDSAT_TONE[1][green] + (green * 0.98 - LANDSAT_TONE[1][green]) * snow;
      const b = LANDSAT_TONE[2][blue] + (blue * 0.98 - LANDSAT_TONE[2][blue]) * snow;
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const ground = land(c === 0 ? r : c === 1 ? g : b, luma, c);
        pixels[i + c] = sea ? ground + (sea.colour[i + c] - ground) * water : ground;
      }
      if (!sea) pixels[i + 3] = 255 * (1 - water);
    }
  };
}

/** Pixels of the Blue Marble, about 500 m each, from the shore to open water and to where nothing is near the sea. */
const OFFSHORE = 3;
const INLAND = 40;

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

/** Splits a square Blue Marble tile into the mask of its water and, on transparency, the graded water itself. */
export function splitSea(pixels: Uint8ClampedArray, size: number, theme: Theme): { water: Uint8ClampedArray; mask: Uint8ClampedArray } {
  const water = Uint8ClampedArray.from(pixels);
  const mask = new Uint8ClampedArray(pixels.length);
  dayGrade(theme)(water);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    // Nearly black is a lake, or the gap at the date line: both take the plain colour underneath.
    const brightest = Math.max(r, g, b);
    const lit = brightest >= 15;
    const shallow = brightest >= 28 && g > r * 1.25 + 8 && b > g * 0.8;
    const wet = marbleWater(r, g, b);
    const open = lit && (wet > 0.9 || shallow);
    water[i + 3] = open ? 255 : 0;
    mask[i] = open ? 255 : 0;
    // Black rivers and lakes are a neutral or bluish dark, where forest is green.
    mask[i + 2] = open || wet > 0.5 || (brightest < 45 && (g < r * 1.2 + 3 || b > g * 0.7)) ? 255 : 0;
    mask[i + 3] = 255;
  }
  const toWater = distanceTo((n) => mask[n * 4 + 2] > 0, size, INLAND);
  const toLand = distanceTo((n) => mask[n * 4] === 0, size, OFFSHORE);
  for (let n = 0; n < size * size; n++) {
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
const SEA_SPREAD = [8, 32, 128];

/** The water of one Blue Marble tile, ready to be cut into the Landsat tiles below it. */
export interface SeaTile {
  colour: HTMLCanvasElement;
  mask: HTMLCanvasElement;
}

/** Joins one Landsat tile with the water of the Blue Marble tile above it. */
export function landsatTile(
  image: ImageBitmap | HTMLImageElement | HTMLCanvasElement,
  tile: SeaTile | null,
  part: { left: number; top: number; side: number },
  theme: Theme,
): ImageData {
  const { width, height } = image;
  const land = gradeTile(image, () => undefined);
  let sea: Sea | null = null;
  if (tile) {
    const [, ctx] = createTileCanvas(width, true);
    ctx.imageSmoothingQuality = 'high';
    const cut = (canvas: HTMLCanvasElement) => {
      ctx.drawImage(canvas, part.left, part.top, part.side, part.side, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    };
    sea = { colour: cut(tile.colour), mask: cut(tile.mask) };
  }
  landsatGrade(theme)(land.data, sea);
  return land;
}

function seaTile(picture: ImageBitmap, theme: Theme): SeaTile {
  const size = picture.width;
  const [flat, flatCtx] = createTileCanvas(size, true);
  flatCtx.drawImage(picture, 0, 0);
  picture.close();
  const { water, mask } = splitSea(flatCtx.getImageData(0, 0, size, size).data, size, theme);
  const put = (ctx: CanvasRenderingContext2D, data: Uint8ClampedArray) => {
    const pixels = ctx.createImageData(size, size);
    pixels.data.set(data);
    ctx.putImageData(pixels, 0, 0);
  };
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

const MAX_SEA_TILES = 24;
/** Milliseconds before each further try at a sea tile. */
const SEA_RETRIES = [400, 1500];
const SEA_TIMEOUT_MS = 12_000;

/** Fetches Blue Marble tiles and keeps the water of the last few. A tile that cannot be had is null, and asked for afresh next time. */
export function seaTiles(
  url: (x: number, y: number, level: number) => string,
  theme: Theme,
): (x: number, y: number, level: number) => Promise<SeaTile | null> {
  const kept = new Map<string, Promise<SeaTile | null>>();
  const fetchTile = async (address: string): Promise<SeaTile | null> => {
    for (const wait of [...SEA_RETRIES, null]) {
      try {
        return seaTile(await loadPicture(address, AbortSignal.timeout(SEA_TIMEOUT_MS)), theme);
      } catch {
        if (wait !== null) await new Promise((resolve) => { setTimeout(resolve, wait); });
      }
    }
    return null;
  };
  return (x, y, level) => {
    const key = `${level}/${x}/${y}`;
    const known = kept.get(key);
    if (known) return known;
    const tile = fetchTile(url(x, y, level)).then((made) => {
      if (!made && kept.get(key) === tile) kept.delete(key);
      return made;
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
