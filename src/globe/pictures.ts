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

/** Grades a daylight picture: water is remapped to the theme's blues, land is muted and tinted. */
export function dayGrade(theme: Theme): Grade {
  const { deep, shelf, saturation, tint, gain, gamma } = DAY[theme];
  const tone = Float32Array.from({ length: 256 }, (_, value) => 255 * gain * (value / 255) ** gamma);
  return (pixels) => {
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const warmest = Math.max(r, g);
      // Seas are blue in these pictures and lakes nearly black, darker than any land.
      const water = Math.max(clamp01((b - warmest * 1.12) / (b * 0.22 + 2)), clamp01((15 - warmest) / 6));
      const depth = clamp01((b - 48) / 95);
      const luma = 0.3 * r + 0.59 * g + 0.11 * b;
      for (let c = 0; c < 3; c++) {
        const own = c === 0 ? r : c === 1 ? g : b;
        const land = tone[Math.min(255, Math.max(0, Math.round(luma + (own - luma) * saturation)))] * tint[c];
        const sea = deep[c] + (shelf[c] - deep[c]) * depth;
        pixels[i + c] = land + (sea - land) * water;
      }
    }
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
