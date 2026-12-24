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
 * bluer than plants and darker than snow in shade.
 */
export function landsatWater(r: number, g: number, b: number): number {
  const brightest = Math.max(g, b);
  const red = r / (brightest + 6);
  const blue = b / (g + 1);
  const clear = clamp01((0.44 - red) / 0.16) * Math.max(clamp01((blue - 0.38) / 0.16), clamp01((30 - brightest) / 6));
  const silty = clamp01((0.74 - red) / 0.1) * clamp01((blue - 0.62) / 0.08) * clamp01((115 - brightest) / 20);
  return Math.max(clear, silty);
}

/**
 * Grades Landsat land in place and lays it over `sea`, a graded picture of the water of the same size.
 * Landsat's own water is left out: it was photographed in strips on different days, and the strips show.
 * `atSea` is opaque where the Blue Marble has water. There, pixels too dark to have a colour and bluish
 * haze are water as well, while inland they are shadow and snow.
 */
export function landsatGrade(theme: Theme): (pixels: Uint8ClampedArray, sea: Uint8ClampedArray, atSea?: Uint8ClampedArray) => void {
  const land = landTone(theme);
  return (pixels, sea, atSea) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i];
      const green = pixels[i + 1];
      const blue = pixels[i + 2];
      let water = landsatWater(red, green, blue);
      if (atSea && atSea[i + 3] > 0) {
        const dark = clamp01((64 - Math.max(red, green, blue)) / 16);
        const hazy = clamp01((blue / Math.max(1, red, green) - 1.04) / 0.08);
        water = Math.max(water, Math.max(dark, hazy) * (atSea[i + 3] / 255));
      }
      const r = LANDSAT_TONE[0][red];
      const g = LANDSAT_TONE[1][green];
      const b = LANDSAT_TONE[2][blue];
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const ground = land(c === 0 ? r : c === 1 ? g : b, luma, c);
        pixels[i + c] = ground + (sea[i + c] - ground) * water;
      }
    }
  };
}

/** Keeps only the water of a Blue Marble picture, graded, on transparency. */
export function seaGrade(theme: Theme): Grade {
  const day = dayGrade(theme);
  return (pixels) => {
    const alpha = new Uint8Array(pixels.length / 4);
    for (let i = 0; i < alpha.length; i++) {
      // Nearly black is a lake, or the gap at the date line: both take the plain colour underneath.
      const lit = Math.max(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]) >= 15;
      alpha[i] = lit && marbleWater(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]) > 0.9 ? 255 : 0;
    }
    day(pixels);
    for (let i = 0; i < alpha.length; i++) pixels[i * 4 + 3] = alpha[i];
  };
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
export async function loadPicture(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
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

/** Sizes, in pixels, that the water is shrunk to so that its colour runs on over the land beside it. */
const SEA_SPREAD = [4, 16, 64];

/** Joins one Landsat tile with the water of the Blue Marble tile above it, or with plain water if that is missing. */
export function landsatTile(
  image: ImageBitmap | HTMLImageElement | HTMLCanvasElement,
  sea: HTMLCanvasElement | null,
  part: { left: number; top: number; side: number },
  theme: Theme,
): ImageData {
  const { width, height } = image;
  const land = gradeTile(image, () => undefined);
  const [, ctx] = createTileCanvas(width, true);
  const [r, g, b] = DAY[theme].deep;
  ctx.fillStyle = `rgb(${r} ${g} ${b})`;
  ctx.fillRect(0, 0, width, height);
  let atSea: Uint8ClampedArray | undefined;
  if (sea) {
    const [, sharp] = createTileCanvas(width, true);
    sharp.drawImage(sea, part.left, part.top, part.side, part.side, 0, 0, width, height);
    atSea = sharp.getImageData(0, 0, width, height).data;
    ctx.imageSmoothingQuality = 'high';
    for (const size of SEA_SPREAD) {
      const [small, shrink] = createTileCanvas(size);
      shrink.imageSmoothingQuality = 'high';
      shrink.drawImage(sea, part.left, part.top, part.side, part.side, 0, 0, size, size);
      ctx.drawImage(small, 0, 0, width, height);
    }
  }
  landsatGrade(theme)(land.data, ctx.getImageData(0, 0, width, height).data, atSea);
  return land;
}

const MAX_SEA_TILES = 24;

/** Fetches Blue Marble tiles and keeps the water of the last few. */
export function seaTiles(
  url: (x: number, y: number, level: number) => string,
  theme: Theme,
): (x: number, y: number, level: number) => Promise<HTMLCanvasElement | null> {
  const kept = new Map<string, Promise<HTMLCanvasElement | null>>();
  const grade = seaGrade(theme);
  return (x, y, level) => {
    const key = `${level}/${x}/${y}`;
    const known = kept.get(key);
    if (known) return known;
    const tile = loadPicture(url(x, y, level)).then((picture) => {
      const [canvas, ctx] = createTileCanvas(picture.width, true);
      ctx.drawImage(picture, 0, 0);
      picture.close();
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      grade(pixels.data);
      ctx.putImageData(pixels, 0, 0);
      return canvas;
    }).catch(() => null);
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
