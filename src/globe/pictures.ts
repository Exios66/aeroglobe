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
  /**
   * Red: 255 for water on the map of water, 128 for a patch that may be mountain shade instead.
   * Green: 255 at the water and just beside it, falling to 0 further inland.
   * Blue: 255 where there is water for certain, whatever Landsat shows.
   */
  mask: Uint8ClampedArray;
}

/** A Landsat pixel at or below this is black. Compression leaves noise in the black, more so beside snow, where the infrared picture has to agree. */
const BLACK = 12;
const NEARLY_BLACK = 40;
/** Black pixels that hang together in at least this number have no picture. Fewer are shade or a small lake. */
const BLANK_AREA = 600;
/**
 * Smaller gaps are told by the ground around them, in squares of this size: where it is as bright as this
 * on average, shade is not black, and a few pixels without all of their channels are a torn edge.
 */
const TORN_CELL = 16;
const TORN_LEAST = 3;
const BRIGHT_GROUND = 120;

/**
 * How surely a pixel is water, from Landsat's true colours and its infrared picture (bands 7, 4 and 3 as
 * red, green and blue). Water is dark in bands 7 and 4 whatever is in it, and silt or glint that lifts
 * them lifts band 3 more. Three things on land are as dark: shade in the mountains, which is the blue of
 * the sky; black lava, which has no colour; and shade in towns. So the map of water has a say: `known` is
 * 1 for water on the map, 0.5 for a doubtful patch, and `near` tells how close a pixel off the map is to it.
 */
export function landsatWater(red: number, green: number, blue: number, infrared: ArrayLike<number>, known: number, near: number): number {
  const [band7, band4, band3] = [infrared[0], infrared[1], infrared[2]];
  const brightest = Math.max(band7, band4);
  const silty = clamp01((0.54 - band7 / (band3 + 1)) / 0.1) * clamp01((0.95 - band4 / (band3 + 1)) / 0.12) * clamp01((175 - brightest) / 30);
  const mapped = Math.max(clamp01((62 - brightest) / 25), silty);
  const dark = clamp01((45 - brightest) / 20);
  const black = clamp01((24 - Math.max(red, green, blue)) / 8);
  const beside = dark * near * Math.max(black, clamp01((green - red - 2) / 8));
  const doubtful = dark * clamp01((green - blue + 6) / 8);
  return known < 0.5 ? beside + (doubtful - beside) * known * 2 : Math.max(beside, doubtful + (mapped - doubtful) * (known * 2 - 1));
}

/** Marks the pixels of a square Landsat tile that have no picture with 1, and those without all of its channels with 2. */
export function missingPixels(pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, size: number): Uint8Array {
  const DEAD = 1;
  const TORN = 2;
  const kind = new Uint8Array(size * size);
  const across = Math.ceil(size / TORN_CELL);
  const torn = new Uint16Array(across * across);
  const light = new Float64Array(across * across);
  const lit = new Uint16Array(across * across);
  const cell = (n: number) => Math.floor(n / size / TORN_CELL) * across + Math.floor((n % size) / TORN_CELL);
  let dead = 0;
  for (let n = 0; n < kind.length; n++) {
    const i = n * 4;
    const least = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
    const most = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
    const dim = infrared ? Math.max(most, infrared[i], infrared[i + 1], infrared[i + 2]) : 255;
    if (most <= BLACK || dim <= NEARLY_BLACK) {
      kind[n] = DEAD;
      dead += 1;
    } else if (infrared && infrared[i + 2] > 100 && least < infrared[i + 2] * 0.25) {
      // Band 3 is the red of the true colours: where strips meet, it goes on without the others.
      kind[n] = TORN;
      torn[cell(n)] += 1;
    } else {
      light[cell(n)] += most;
      lit[cell(n)] += 1;
    }
  }
  const missing = new Uint8Array(kind.length);
  if (!dead && !torn.some((count) => count >= TORN_LEAST)) return missing;
  const seen = new Uint8Array(kind.length);
  for (let n = 0; n < kind.length; n++) {
    if (!kind[n]) continue;
    const at = cell(n);
    if (light[at] > BRIGHT_GROUND * lit[at]) {
      if (torn[at] >= TORN_LEAST) missing[n] = TORN;
      else if (kind[n] === DEAD) missing[n] = DEAD;
    }
    if (kind[n] !== DEAD || seen[n]) continue;
    const area = patchFrom(n, size, seen, (m) => kind[m] === DEAD);
    if (area.length >= BLANK_AREA) for (const m of area) missing[m] ||= DEAD;
  }
  return missing;
}

/** The pixels that hang together with pixel `from` where `is` holds. They are marked in `seen`. */
function patchFrom(from: number, size: number, seen: Uint8Array, is: (n: number) => boolean): number[] {
  const patch = [from];
  seen[from] = 1;
  const visit = (n: number) => {
    if (seen[n] || !is(n)) return;
    seen[n] = 1;
    patch.push(n);
  };
  for (let k = 0; k < patch.length; k++) {
    const n = patch[k];
    if (n % size > 0) visit(n - 1);
    if (n % size < size - 1) visit(n + 1);
    if (n >= size) visit(n - size);
    if (n < size * (size - 1)) visit(n + size);
  }
  return patch;
}

/**
 * Grades a square Landsat tile in place. Its land is drawn over the water of the Blue Marble, because
 * Landsat's own was photographed in strips on different days, with cloud and ice, and the strips show.
 * The tile is left transparent where Landsat has no picture, and at the water if its colour is not known.
 * Without the infrared picture, the map of water alone decides.
 */
export function landsatGrade(theme: Theme): (pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, sea: Sea | null) => void {
  const land = landTone(theme);
  const bands = new Uint8Array(3);
  return (pixels, infrared, sea) => {
    const missing = missingPixels(pixels, infrared, Math.sqrt(pixels.length / 4));
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      const known = sea ? sea.mask[i] / 255 : 1;
      const near = sea ? sea.mask[i + 1] / 255 : 1;
      let water = known;
      if (infrared) {
        for (let c = 0; c < 3; c++) bands[c] = infrared[i + c];
        water = known || near ? landsatWater(red, green, blue, bands, known, near) : 0;
        if (sea?.mask[i + 2]) {
          // Out at sea all that is not a green island is cloud, ice or a passing ship.
          const plants = clamp01((bands[1] - bands[0] - 15) / 20) * clamp01((bands[1] - bands[2]) / 20);
          water = Math.max(water, (sea.mask[i + 2] / 255) * (1 - plants));
        }
      }
      if (missing[i / 4]) {
        // Black beside water is most likely more of it: lakes and fjords are as black as a missing picture.
        if (sea && (known > 0.9 || (missing[i / 4] === 1 && near > 0.3))) water = 1;
        else {
          pixels[i + 3] = 0;
          continue;
        }
      }
      if (!sea) pixels[i + 3] = 255 * (1 - water);
      // Snow is bright in all but band 7, and the brightest is white in every picture. It keeps its own
      // colour: the fitted curves would turn it khaki.
      const least = Math.min(red, green, blue);
      const white = clamp01((least - 150) / 60) * clamp01((45 - Math.max(red, green, blue) + least) / 25);
      const snow = infrared ? Math.max(white, clamp01((bands[2] - bands[0] - 40) / 60) * clamp01((bands[1] - 60) / 60)) : white;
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

/** Pixels of the map of water, about 600 m each, from the shore to where no water is near. */
const INLAND = 3;
/** Pixels from the shore to certain water: where the Blue Marble has blue water, and where it has silt or weed. */
const OFFSHORE = 3;
const FAR_OUT = 8;
/** Patches of water smaller than this are doubtful, unless the Blue Marble has water there too. */
const SMALL_PATCH = 150;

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
 * Splits a square of the Blue Marble into the graded colour of its water, on transparency, and the mask
 * that `Sea` describes. `map` is the same square of the map of water, which is opaque where there is any,
 * and half so where the map is blank and there may be; without it, water is told by its colour.
 */
export function splitSea(
  pixels: Uint8ClampedArray, map: Uint8ClampedArray | null, size: number, theme: Theme,
): { water: Uint8ClampedArray; mask: Uint8ClampedArray } {
  const { deep, shelf } = DAY[theme];
  const water = Uint8ClampedArray.from(pixels);
  const mask = new Uint8ClampedArray(pixels.length);
  const wet = new Uint8Array(size * size);
  /** How surely the Blue Marble has water too: blue, or as dark as its lakes. */
  const blue = new Float32Array(size * size);
  dayGrade(theme)(water);
  for (let n = 0; n < wet.length; n++) {
    const i = n * 4;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const turquoise = clamp01((g - r * 1.25 - 8) / 12) * clamp01((b - g * 0.8) / 12);
    blue[n] = Math.max(marbleWater(r, g, b), turquoise, clamp01((34 - Math.max(r, g, b)) / 6));
    // The map counts the ice shelves of the Antarctic as sea.
    const ice = Math.min(r, g, b) > 150 && r < b + 10;
    wet[n] = !ice && (map ? map[i + 3] > 0 : Math.max(marbleWater(r, g, b), turquoise) > 0.5) ? 1 : 0;
    // How far the water is from blue and turquoise: silt, weed or a coast in the same pixel. Dark green
    // counts in full, because the compression of these tiles shifts its colour from one to the next.
    const murk = clamp01(Math.max((r * 1.25 + 8 - g) / 24, (g * 0.8 - b) / 24, (150 - b) / 90));
    // Each pixel is coloured from itself alone, so that the tiles meet without a seam.
    const depth = clamp01((b - 48) / 95);
    for (let c = 0; c < 3; c++) water[i + c] += (deep[c] + (shelf[c] - deep[c]) * depth - water[i + c]) * murk;
  }

  // Shade in the mountains leaves small patches on the map.
  const doubtful = new Uint8Array(wet.length);
  const seen = new Uint8Array(wet.length);
  for (let n = 0; n < wet.length; n++) {
    if (!wet[n] || seen[n]) continue;
    const patch = patchFrom(n, size, seen, (m) => wet[m] === 1);
    if (patch.length >= SMALL_PATCH) continue;
    const atEdge = patch.some((m) => m < size || m >= size * (size - 1) || m % size === 0 || m % size === size - 1);
    if (atEdge || patch.reduce((sum, m) => sum + blue[m], 0) > patch.length * 0.3) continue;
    for (const m of patch) doubtful[m] = 1;
  }

  const toWater = distanceTo((n) => wet[n] === 1 && !doubtful[n], size, INLAND);
  const toLand = distanceTo((n) => !wet[n], size, FAR_OUT);
  for (let n = 0; n < wet.length; n++) {
    const i = n * 4;
    // A murky pixel at the coast is part land: the water beside it gives a better colour.
    const coast = toLand[n] === 1 && marbleWater(pixels[i], pixels[i + 1], pixels[i + 2]) <= 0.9;
    water[i + 3] = wet[n] && !coast ? 255 : 0;
    // The map also has water on salt flats that are dry most years. They are pale; silt is brown.
    const dry = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 90;
    const certain = Math.max(blue[n] * clamp01((toLand[n] - 1) / (OFFSHORE - 1)), dry ? 0 : clamp01((toLand[n] - OFFSHORE) / (FAR_OUT - OFFSHORE)));
    mask[i] = wet[n] ? (doubtful[n] ? 128 : 255) : 0;
    mask[i + 1] = 255 * clamp01((INLAND - toWater[n]) / (INLAND - 1));
    mask[i + 2] = doubtful[n] || (map && map[i + 3] < 255) ? 0 : 255 * certain;
    mask[i + 3] = 255;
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

/** Pixels taken from the neighbours on each side of a sea tile, so that tiles meet without a seam. */
const SEA_MARGIN = 16;
/** Pixels averaged, in turn, so that the colour of the water runs on over the land beside it. */
const SEA_SPREAD = [8, 2];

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
 * for only if some of the tile is not certain to be water. Out at sea nothing of Landsat is used, so an
 * island that the map of water misses there is missing here too.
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
  if (sea?.mask.every((value) => value > 250)) return new ImageData(new Uint8ClampedArray(sea.colour), size, size);
  const picture = await infrared();
  const land = gradeTile(image, () => undefined);
  const bands = picture && pixelsOf(picture, size);
  picture?.close();
  landsatGrade(theme)(land.data, bands, sea);
  return land;
}

/** One tile of the Blue Marble and of the map of water. */
interface SeaSource {
  marble: Uint8ClampedArray;
  map: Uint8ClampedArray | null;
  size: number;
}

/** Joins the pixels of nine tiles, row by row, keeping only a margin of the outer eight. A missing one is filled from the edge of the middle one. */
export function withMargin(tiles: (Uint8ClampedArray | null)[], size: number, margin: number): Uint8ClampedArray {
  const across = size + margin * 2;
  const joined = new Uint32Array(across * across);
  const sources = tiles.map((tile) => tile && new Uint32Array(tile.buffer, tile.byteOffset, size * size));
  const middle = sources[4] as Uint32Array;
  const within = (v: number) => Math.min(size - 1, Math.max(0, v));
  for (let y = -margin; y < size + margin; y++) {
    const row = y < 0 ? 0 : y < size ? 3 : 6;
    for (let x = -margin; x < size + margin; x++) {
      const source = sources[row + (x < 0 ? 0 : x < size ? 1 : 2)];
      joined[(y + margin) * across + x + margin] = source
        ? source[((y + size) % size) * size + ((x + size) % size)]
        : middle[within(y) * size + within(x)];
    }
  }
  return new Uint8ClampedArray(joined.buffer);
}

/** Makes a sea tile from its source and those around it, given row by row. */
function seaTile(around: (SeaSource | null)[], theme: Theme): SeaTile {
  const { size, map } = around[4] as SeaSource;
  const fits = around.map((source) => (source?.size === size && (source.map || !map) ? source : null));
  const across = size + SEA_MARGIN * 2;
  const marble = withMargin(fits.map((source) => source && source.marble), size, SEA_MARGIN);
  const wet = map && withMargin(fits.map((source) => source && source.map), size, SEA_MARGIN);
  const { water, mask } = splitSea(marble, wet, across, theme);
  const put = (ctx: CanvasRenderingContext2D, data: Uint8ClampedArray, offset: number) => {
    const pixels = ctx.createImageData(across, across);
    pixels.data.set(data);
    ctx.putImageData(pixels, offset, offset);
  };
  const [flat, flatCtx] = createTileCanvas(across);
  put(flatCtx, water, 0);
  const [colour, ctx] = createTileCanvas(size);
  const [r, g, b] = DAY[theme].deep;
  ctx.fillStyle = `rgb(${r} ${g} ${b})`;
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  for (const spread of SEA_SPREAD) {
    const [small, shrink] = createTileCanvas(across / spread);
    shrink.imageSmoothingQuality = 'high';
    shrink.drawImage(flat, 0, 0, across / spread, across / spread);
    ctx.drawImage(small, -SEA_MARGIN, -SEA_MARGIN, across, across);
  }
  ctx.drawImage(flat, -SEA_MARGIN, -SEA_MARGIN);
  const [masks, maskCtx] = createTileCanvas(size);
  put(maskCtx, mask, -SEA_MARGIN);
  return { colour, mask: masks };
}

/** Milliseconds before each further try at a picture. */
const RETRIES_MS = [400, 1500];
const PICTURE_TIMEOUT_MS = 12_000;

/** Fetches a picture, trying again a little later if that fails. Null when it cannot be had, or once `signal` says to stop. */
export async function loadPatiently(url: string, signal: AbortSignal): Promise<ImageBitmap | null> {
  for (const wait of [...RETRIES_MS, null]) {
    if (signal.aborted) return null;
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    const timer = setTimeout(stop, PICTURE_TIMEOUT_MS);
    signal.addEventListener('abort', stop);
    try {
      return await loadPicture(url, attempt.signal);
    } catch {
      if (wait !== null) await new Promise((resolve) => { setTimeout(resolve, wait); });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
  return null;
}

/** Keeps what `make` gives for the last `most` keys. What `isGood` turns down is kept for a minute, to spare the server. */
function remembered<T>(most: number, make: (key: string) => Promise<T>, isGood: (value: T) => boolean): (key: string) => Promise<T> {
  const kept = new Map<string, { value: Promise<T>; until: number }>();
  return (key) => {
    const known = kept.get(key);
    if (known && known.until > Date.now()) return known.value;
    const entry = { value: make(key), until: Infinity };
    const retire = () => { entry.until = Date.now() + RETRY_AFTER_MS; };
    entry.value.then((value) => { if (!isGood(value)) retire(); }, retire);
    kept.delete(key);
    kept.set(key, entry);
    if (kept.size > most) kept.delete(kept.keys().next().value as string);
    return entry.value;
  };
}

const RETRY_AFTER_MS = 60_000;
const MAX_SEA_TILES = 24;
const MAX_SEA_SOURCES = 64;

/** Columns of the map of water left blank at the date line, on the eastern edge of its level-8 tiles. The Blue Marble has fewer. */
const BLANK_EAST = 13;

type TileUrl = (x: number, y: number, level: number) => string;

/**
 * Fetches Blue Marble tiles with the map of water, and keeps the last few. Null when the Blue Marble
 * cannot be had. Nothing more is fetched once `signal` says to stop.
 */
export function seaTiles(marble: TileUrl, water: TileUrl, theme: Theme, signal: AbortSignal): (x: number, y: number, level: number) => Promise<SeaTile | null> {
  const source = remembered<SeaSource | null>(MAX_SEA_SOURCES, async (key) => {
    const [level, x, y] = key.split('/').map(Number);
    const [picture, map] = await Promise.all([loadPatiently(marble(x, y, level), signal), loadPatiently(water(x, y, level), signal)]);
    try {
      if (!picture) return null;
      const size = picture.width;
      const blank = x === 2 ** level - 1 ? Math.ceil(BLANK_EAST * 2 ** (level - 8)) : 0;
      const wet = map && pixelsOf(map, size);
      for (let n = 0; wet && blank && n < size * size; n++) if (n % size >= size - blank) wet[n * 4 + 3] = 128;
      return { marble: stretchEast(pixelsOf(picture, size), size, blank), map: wet, size };
    } finally {
      picture?.close();
      map?.close();
    }
  }, (made) => made?.map != null);
  const tile = remembered<SeaTile | null>(MAX_SEA_TILES, async (key) => {
    const [level, x, y] = key.split('/').map(Number);
    const across = 2 ** level;
    const around = await Promise.all([-1, 0, 1].flatMap((down) => [-1, 0, 1].map((right) => (
      y + down < 0 || y + down >= across ? null : source(`${level}/${(x + right + across) % across}/${y + down}`)
    ))));
    return around[4] && seaTile(around, theme);
  }, (made) => made !== null);
  return (x, y, level) => tile(`${level}/${x}/${y}`).catch(() => null);
}

/** Copies the last good column of a square picture over the `blank` ones at its eastern edge. */
export function stretchEast(pixels: Uint8ClampedArray, size: number, blank: number): Uint8ClampedArray {
  for (let y = 0; blank && y < size; y++) {
    const good = (y * size + size - blank - 1) * 4;
    for (let x = size - blank; x < size; x++) pixels.copyWithin((y * size + x) * 4, good, good + 4);
  }
  return pixels;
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
