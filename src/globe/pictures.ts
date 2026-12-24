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
   * Red: 255 for water on the map of water, 191 where the Blue Marble has none so close, but further on in
   * the same water, and 128 where it has none at all: silt, a lake, or no water.
   * Green: 255 at the water and just beside it, falling to 0 further inland; half that at doubtful water.
   * Blue: 255 where there is water for certain, whatever Landsat shows.
   */
  mask: Uint8ClampedArray;
}

/** A Landsat pixel at or below this is black. Compression leaves noise in the black, more so beside snow, where the infrared picture has to agree. */
const BLACK = 12;
const NEARLY_BLACK = 30;
/** Nearly black pixels that hang together have no picture if at least this many are black in both. Shade and small lakes have fewer. */
const BLANK_AREA = 100;
/** The ground around a pixel is judged in squares of this size. */
const CELL = 16;
/** A square as bright as this on average, with this many pixels that lack some of their channels, has a torn edge. */
const BRIGHT_GROUND = 120;
const TORN_LEAST = 3;

/**
 * How surely a pixel is water, from Landsat's true colours and its infrared picture (bands 7, 4 and 3 as
 * red, green and blue). Water is dark in bands 7 and 4 whatever is in it, and silt or glint that lifts
 * them lifts band 3 more. Two things on land are as dark: shade in the mountains, which is the blue of
 * the sky, and black lava, which has no colour. So the map of water has a say: `known` is 0.75 or
 * more for water on the map, 0.5 for doubtful water, and `near` tells how close a pixel off the map is to it. Water that is
 * pale in true colour needs no map: neither shade nor lava is. The map lacks many rivers of that kind.
 */
export function landsatWater(red: number, green: number, blue: number, infrared: ArrayLike<number>, known: number, near: number): number {
  const [band7, band4, band3] = [infrared[0], infrared[1], infrared[2]];
  const brightest = Math.max(band7, band4);
  if (brightest > 175) return 0;
  let water = clamp01((45 - brightest) / 20) * clamp01((green - 105) / 15) * clamp01((green - blue - 14) / 8);
  if (known > 0) {
    const silty = clamp01((0.54 - band7 / (band3 + 1)) / 0.1) * clamp01((0.95 - band4 / (band3 + 1)) / 0.12)
      * clamp01((175 - brightest) / 30) * clamp01((band3 - 70) / 20);
    const mapped = Math.max(clamp01((62 - brightest) / 25), silty);
    const notSky = clamp01((green - blue + 6) / 8);
    water = Math.max(water, mapped * (known < 0.5 ? notSky * known * 2 : notSky + (1 - notSky) * Math.min(1, known * 4 - 2)));
  }
  if (near > 0 && water < 1) {
    const black = clamp01((24 - Math.max(red, green, blue)) / 8);
    // Shade is blue and keeps some of its red. Beside certain water, any tint of green will do.
    const clear = Math.max(clamp01((0.6 - red / (green + 1)) / 0.15), clamp01((green - blue - 2) / 6));
    const tint = clamp01((green - red - 2) / 8) * Math.max(clear, near * 2 - 1);
    water = Math.max(water, clamp01((45 - brightest) / 20) * Math.min(1, near * 2) * Math.max(black, tint));
  }
  return water;
}

/** What `missingPixels` finds: no picture at all, or not all of its channels. */
const DEAD = 1;
const TORN = 2;

/** Marks the pixels of a square Landsat tile that have no picture with 1, and those at a torn edge with 2. */
export function missingPixels(pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, size: number): Uint8Array {
  const kind = new Uint8Array(size * size);
  const black = new Uint8Array(size * size);
  const missing = new Uint8Array(size * size);
  let dead = 0;
  let torn = 0;
  for (let n = 0, i = 0; n < kind.length; n++, i += 4) {
    const least = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
    const most = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (most <= BLACK || (infrared && most <= NEARLY_BLACK && Math.max(infrared[i], infrared[i + 1], infrared[i + 2]) <= NEARLY_BLACK)) {
      kind[n] = DEAD;
      if (most <= BLACK && (!infrared || Math.max(infrared[i], infrared[i + 1], infrared[i + 2]) <= BLACK)) {
        black[n] = 1;
        dead += 1;
      }
    } else if (infrared && infrared[i + 2] > 100 && least < infrared[i + 2] * 0.25) {
      // Band 3 is the red of the true colours: where strips meet, it goes on without the others.
      kind[n] = TORN;
      torn += 1;
    }
  }
  for (let top = 0; torn && top < size; top += CELL) {
    for (let left = 0; left < size; left += CELL) {
      let [light, lit, count] = [0, 0, 0];
      const inCell = (visit: (n: number) => void) => {
        for (let y = top; y < Math.min(size, top + CELL); y++) for (let x = left; x < Math.min(size, left + CELL); x++) visit(y * size + x);
      };
      inCell((n) => {
        if (kind[n] === TORN) count += 1;
        if (kind[n]) return;
        light += Math.max(pixels[n * 4], pixels[n * 4 + 1], pixels[n * 4 + 2]);
        lit += 1;
      });
      if (count >= TORN_LEAST && light > BRIGHT_GROUND * lit) inCell((n) => { if (kind[n]) missing[n] = TORN; });
    }
  }
  const seen = new Uint8Array(kind.length);
  for (let n = 0; dead >= BLANK_AREA && n < kind.length; n++) {
    if (kind[n] !== DEAD || seen[n]) continue;
    const area = patchFrom(n, size, seen, (m) => kind[m] === DEAD);
    if (area.reduce((sum, m) => sum + black[m], 0) >= BLANK_AREA) for (const m of area) missing[m] ||= DEAD;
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
    const x = patch[k] % size;
    const y = Math.floor(patch[k] / size);
    for (let v = Math.max(0, y - 1); v <= Math.min(size - 1, y + 1); v++) {
      for (let u = Math.max(0, x - 1); u <= Math.min(size - 1, x + 1); u++) visit(v * size + u);
    }
  }
  return patch;
}

/** The sum of the values within `reach` pixels of each pixel, across and down. */
function sumAround(values: ArrayLike<number>, size: number, reach: number): Float32Array {
  const rows = new Float32Array(size * size);
  const sums = new Float32Array(size * size);
  const slide = (from: ArrayLike<number>, to: Float32Array, start: number, step: number) => {
    let sum = 0;
    for (let k = 0; k < reach; k++) sum += from[start + k * step];
    for (let k = 0; k < size; k++) {
      if (k + reach < size) sum += from[start + (k + reach) * step];
      if (k > reach) sum -= from[start + (k - reach - 1) * step];
      to[start + k * step] = sum;
    }
  };
  for (let y = 0; y < size; y++) slide(values, rows, y * size, 1);
  for (let x = 0; x < size; x++) slide(rows, sums, x, size);
  return sums;
}

/** Shade is judged among the pixels this close to it, and a town by those this close. */
const SHADE_REACH = 6;
const TOWN_REACH = 20;
/** A place is a town if at least this share of it is as bright as walls and streets in band 7. */
const TOWN_SHARE = 0.2;
const TOWN_BAND_7 = 70;
/** Dark pixels are water if on average their green stands out from red and blue by this much, or if hardly any light ones are between them. */
const WATER_GREEN = 14.5;
const SOLID_SHARE = 0.98;
/** Shade is never as light as this. Silt and haze over water are. */
const PALE = 118;

/**
 * Marks shade between tall buildings, which is as dark as water and which the map of water takes for
 * water in Manhattan. Single pixels of the two look alike, so each is judged with the dark ones around
 * it: silty rivers are a little greener than shade, and wide water is not broken up by roofs and streets.
 */
export function townShade(pixels: Uint8ClampedArray, infrared: Uint8ClampedArray, size: number): Uint8Array {
  const count = size * size;
  const shade = new Uint8Array(count);
  const bright = new Uint8Array(count);
  let anyBright = 0;
  for (let n = 0; n < count; n++) if (infrared[n * 4] > TOWN_BAND_7) anyBright += bright[n] = 1;
  // Not even enough for a town in the corner of the tile, where the least of it is seen.
  if (anyBright < (TOWN_REACH + 1) ** 2 * TOWN_SHARE) return shade;
  const dark = new Uint8Array(count);
  const tinted = new Uint8Array(count);
  const green = new Float32Array(count);
  const ones = new Uint8Array(count).fill(1);
  for (let n = 0, i = 0; n < count; n++, i += 4) {
    if (Math.max(infrared[i], infrared[i + 1]) >= 62) continue;
    dark[n] = 1;
    if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) <= 24) continue; // too dark to have a colour
    tinted[n] = 1;
    // Blue water is no greener than shade, but shade in towns is never blue.
    green[n] = pixels[i + 2] > pixels[i + 1] + 4 ? 2 * WATER_GREEN : 2 * pixels[i + 1] - pixels[i] - pixels[i + 2];
  }
  const around = sumAround(ones, size, SHADE_REACH);
  const darkAround = sumAround(dark, size, SHADE_REACH);
  const solid = sumAround(darkAround.map((sum, n) => (sum >= around[n] * SOLID_SHARE ? 1 : 0)), size, SHADE_REACH);
  const tintedAround = sumAround(tinted, size, SHADE_REACH);
  const greenAround = sumAround(green, size, SHADE_REACH);
  const townAround = sumAround(ones, size, TOWN_REACH);
  const brightAround = sumAround(bright, size, TOWN_REACH);
  for (let n = 0; n < count; n++) {
    if (!dark[n] || solid[n] || Math.max(pixels[n * 4], pixels[n * 4 + 1], pixels[n * 4 + 2]) >= PALE) continue;
    // Black pixels have no colour to judge by. They are shade only among others that are: a dock is black throughout.
    if (!tinted[n] && tintedAround[n] < darkAround[n] * 0.4) continue;
    if (brightAround[n] > townAround[n] * TOWN_SHARE && greenAround[n] < tintedAround[n] * WATER_GREEN) shade[n] = 1;
  }
  return shade;
}

/** How surely each pixel of a square Landsat tile is water, from 0 to 1. Without the infrared picture, the map of water alone decides. */
function waterOf(pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, sea: Sea | null, size: number): Float32Array {
  const water = new Float32Array(size * size);
  if (!infrared) return sea ? water.map((_, n) => sea.mask[n * 4] / 255) : water.fill(1);
  const shade = townShade(pixels, infrared, size);
  const bands = [0, 0, 0];
  for (let n = 0, i = 0; n < water.length; n++, i += 4) {
    const known = sea ? sea.mask[i] / 255 : 1;
    const near = sea ? sea.mask[i + 1] / 255 : 1;
    // Where the Blue Marble has water as well, it is no street.
    if (shade[n] && known < 0.9) continue;
    for (let c = 0; c < 3; c++) bands[c] = infrared[i + c];
    water[n] = landsatWater(pixels[i], pixels[i + 1], pixels[i + 2], bands, known, near);
    if (sea?.mask[i + 2]) {
      // Out at sea all that is not a green island is cloud, ice or a passing ship.
      const plants = clamp01((bands[1] - bands[0] - 15) / 20) * clamp01((bands[1] - bands[2]) / 20);
      water[n] = Math.max(water[n], (sea.mask[i + 2] / 255) * (1 - plants));
    }
  }
  // Glint and boats leave bright pixels by themselves in the water.
  const before = water.slice();
  for (let y = 1; sea && y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const n = y * size + x;
      if (before[n] > 0.5 || sea.mask[n * 4] < 128) continue;
      let around = 0;
      for (const m of [n - size - 1, n - size, n - size + 1, n - 1, n + 1, n + size - 1, n + size, n + size + 1]) if (before[m] > 0.5) around += 1;
      if (around >= 6) water[n] = 1;
    }
  }
  return water;
}

/**
 * Grades a square Landsat tile in place. Its land is drawn over the water of the Blue Marble, because
 * Landsat's own was photographed in strips on different days, with cloud and ice, and the strips show.
 * The tile is left transparent where Landsat has no picture, and at the water if its colour is not known.
 */
export function landsatGrade(theme: Theme): (pixels: Uint8ClampedArray, infrared: Uint8ClampedArray | null, sea: Sea | null) => void {
  const land = landTone(theme);
  return (pixels, infrared, sea) => {
    const size = Math.sqrt(pixels.length / 4);
    const missing = missingPixels(pixels, infrared, size);
    const water = waterOf(pixels, infrared, sea, size);
    for (let n = 0, i = 0; n < water.length; n++, i += 4) {
      if (missing[n]) {
        // Black at or beside water is most likely more of it: lakes and fjords are as black as a missing picture.
        if (sea && missing[n] === DEAD && Math.max(sea.mask[i], sea.mask[i + 1]) > 76) water[n] = 1;
        else if (water[n] < 1 || !sea) {
          pixels[i + 3] = 0;
          continue;
        }
      }
      if (!sea) pixels[i + 3] = 255 * (1 - water[n]);
      else if (water[n] === 1) {
        for (let c = 0; c < 3; c++) pixels[i + c] = sea.colour[i + c];
        continue;
      }
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      // Snow is bright in all but band 7, and the brightest is white in every picture. It keeps its own
      // colour: the fitted curves would turn it khaki.
      const least = Math.min(red, green, blue);
      const white = clamp01((least - 150) / 60) * clamp01((45 - Math.max(red, green, blue) + least) / 25);
      const cold = infrared ? clamp01((infrared[i + 2] - infrared[i] - 40) / 60) * clamp01((infrared[i + 1] - 60) / 60) : 0;
      const snow = Math.max(white, cold);
      const r = LANDSAT_TONE[0][red] + (red * 0.98 - LANDSAT_TONE[0][red]) * snow;
      const g = LANDSAT_TONE[1][green] + (green * 0.98 - LANDSAT_TONE[1][green]) * snow;
      const b = LANDSAT_TONE[2][blue] + (blue * 0.98 - LANDSAT_TONE[2][blue]) * snow;
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const ground = land(c === 0 ? r : c === 1 ? g : b, luma, c);
        pixels[i + c] = sea ? ground + (sea.colour[i + c] - ground) * water[n] : ground;
      }
    }
  };
}

/** Pixels of the map of water, about 600 m each, from the shore to where no water is near. */
const INLAND = 3;
/** Pixels from the shore to certain water where the Blue Marble has blue water, and where it has silt or weed. */
const OFFSHORE = 3;
const SILT_OFFSHORE = [6, 10];
/** Water on the map is certain if the Blue Marble has some within this many pixels. */
const BESIDE_BLUE = 4;
/** Water on the map is likely if it hangs together with this many pixels of blue water, and doubtful otherwise. */
const JOINED_BLUE = 3;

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

  const toWater = distanceTo((n) => wet[n] === 1, size, INLAND);
  const toLand = distanceTo((n) => !wet[n], size, SILT_OFFSHORE[1]);
  // The map takes some mountain shade for water, but the Blue Marble does not. Its glaciers are a greyer blue than any sea.
  const seaBlue = (n: number) => wet[n] === 1 && blue[n] > 0.5 && pixels[n * 4] < pixels[n * 4 + 2] * 0.5;
  const toBlue = distanceTo(seaBlue, size, BESIDE_BLUE + INLAND);
  // A strait is too narrow for the Blue Marble, but it opens into the sea.
  const likely = new Uint8Array(wet.length);
  const seen = new Uint8Array(wet.length);
  for (let n = 0; n < wet.length; n++) {
    if (!wet[n] || seen[n]) continue;
    const patch = patchFrom(n, size, seen, (m) => wet[m] === 1);
    if (patch.reduce((sum, m) => sum + (seaBlue(m) ? 1 : 0), 0) >= JOINED_BLUE) for (const m of patch) likely[m] = 1;
  }
  const toLikely = distanceTo((n) => likely[n] === 1, size, INLAND);
  for (let n = 0; n < wet.length; n++) {
    const i = n * 4;
    // A murky pixel at the coast is part land: the water beside it gives a better colour.
    const coast = toLand[n] === 1 && marbleWater(pixels[i], pixels[i + 1], pixels[i + 2]) <= 0.9;
    water[i + 3] = wet[n] && !coast ? 255 : 0;
    // The map also has water on salt flats that are dry most years. They are pale; silt is brown.
    const dry = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 90;
    const open = clamp01((toLand[n] - SILT_OFFSHORE[0]) / (SILT_OFFSHORE[1] - SILT_OFFSHORE[0]));
    // Where the map is blank, only blue water is certain.
    const blank = map !== null && map[i + 3] < 255;
    const certain = Math.max(blue[n] * clamp01((toLand[n] - 1) / (OFFSHORE - 1)), dry || blank ? 0 : open);
    const beside = toBlue[n] < BESIDE_BLUE + (wet[n] ? 0 : INLAND);
    mask[i] = wet[n] ? 255 * (beside ? 1 : likely[n] ? 0.75 : 0.5) : 0;
    mask[i + 1] = 255 * (beside || toLikely[n] < INLAND ? 1 : 0.5) * clamp01((INLAND - toWater[n]) / (INLAND - 1));
    mask[i + 2] = 255 * certain;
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

/** Pixels on either side of the edge of a tile that are averaged to tell how its water differs from the next. */
const EDGE_ACROSS = 2;
const EDGE_ALONG = 3;

/**
 * NASA graded its tiles one by one, and the water of some differs from the next. Evens out the step at the
 * four edges of the middle tile, `margin` pixels in, sharing it between both sides. `wet` tells where there is water.
 */
export function evenEdges(pixels: Uint8ClampedArray, wet: (n: number) => boolean, size: number, margin: number): void {
  const step = new Float32Array(size * 3);
  const known = new Uint8Array(size);
  for (const [along, across] of [[1, size], [size, 1]]) {
    for (const edge of [margin, size - margin]) {
      for (let u = 0; u < size; u++) {
        known[u] = 1;
        for (let k = -EDGE_ACROSS; k < EDGE_ACROSS; k++) if (!wet(u * along + (edge + k) * across)) known[u] = 0;
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let k = 0; k < EDGE_ACROSS; k++) sum += pixels[(u * along + (edge + k) * across) * 4 + c] - pixels[(u * along + (edge - 1 - k) * across) * 4 + c];
          step[u * 3 + c] = sum / EDGE_ACROSS;
        }
      }
      for (let u = 0; u < size; u++) {
        const mean = [0, 0, 0];
        let count = 0;
        for (let v = Math.max(0, u - EDGE_ALONG); v <= Math.min(size - 1, u + EDGE_ALONG); v++) {
          // Past a corner lies the edge between two other tiles.
          if (!known[v] || (v < margin) !== (u < margin) || (v < size - margin) !== (u < size - margin)) continue;
          const weight = EDGE_ALONG + 1 - Math.abs(v - u);
          count += weight;
          for (let c = 0; c < 3; c++) mean[c] += step[v * 3 + c] * weight;
        }
        for (let k = -margin; count && k < margin; k++) {
          const n = u * along + (edge + k) * across;
          if (!wet(n)) continue;
          const share = (k < 0 ? 0.5 : -0.5) * (1 - (k < 0 ? -1 - k : k) / margin);
          for (let c = 0; c < 3; c++) pixels[n * 4 + c] += (mean[c] / count) * share;
        }
      }
    }
  }
}

/** Makes a sea tile from its source and those around it, given row by row. */
function seaTile(around: (SeaSource | null)[], theme: Theme): SeaTile {
  const { size, map } = around[4] as SeaSource;
  const fits = around.map((source) => (source?.size === size && (source.map || !map) ? source : null));
  const across = size + SEA_MARGIN * 2;
  const marble = withMargin(fits.map((source) => source && source.marble), size, SEA_MARGIN);
  const wet = map && withMargin(fits.map((source) => source && source.map), size, SEA_MARGIN);
  if (wet) evenEdges(marble, (n) => wet[n * 4 + 3] > 0, across, SEA_MARGIN);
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

/** Columns left blank at the date line in level-8 tiles: by the map of water on both sides, by the Blue Marble on the eastern edge. */
const BLANK_MAP = 13;
const BLANK_MARBLE = 8;

/** How long a sea tile waits for the tiles around it once it has its own. */
const NEIGHBOUR_WAIT_MS = 3000;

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
      const last = x === 2 ** level - 1;
      const columns = (atLevel8: number) => Math.ceil(atLevel8 * 2 ** (level - 8));
      const wet = map && pixelsOf(map, size);
      const blank = last || x === 0 ? columns(BLANK_MAP) : 0;
      for (let n = 0; wet && blank && n < size * size; n++) if ((last ? size - 1 - (n % size) : n % size) < blank) wet[n * 4 + 3] = 128;
      return { marble: stretchEast(pixelsOf(picture, size), size, last ? columns(BLANK_MARBLE) : 0), map: wet, size };
    } finally {
      picture?.close();
      map?.close();
    }
  }, (made) => made?.map != null);
  let turn: Promise<unknown> = Promise.resolve();
  const tile = remembered<{ made: SeaTile | null; whole: boolean }>(MAX_SEA_TILES, async (key) => {
    const [level, x, y] = key.split('/').map(Number);
    const across = 2 ** level;
    const wanted = [-1, 0, 1].flatMap((down) => [-1, 0, 1].map((right) => (
      y + down < 0 || y + down >= across ? null : source(`${level}/${(x + right + across) % across}/${y + down}`)
    )));
    const own = await wanted[4];
    if (!own) return { made: null, whole: false };
    const late = new Promise<null>((resolve) => { setTimeout(resolve, NEIGHBOUR_WAIT_MS, null); });
    const around = await Promise.all(wanted.map((one) => one && Promise.race([one, late])));
    // One at a time, with a pause between, so that the globe can turn meanwhile.
    const made = turn.then(() => new Promise((resolve) => { setTimeout(resolve, 0); })).then(() => (signal.aborted ? null : seaTile(around, theme)));
    turn = made.catch(() => null);
    return { made: await made, whole: around.every((one, n) => one?.map || !wanted[n]) };
  }, ({ whole }) => whole);
  return (x, y, level) => tile(`${level}/${x}/${y}`).then(({ made }) => made, () => null);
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
