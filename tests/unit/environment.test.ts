import { describe, expect, it, vi } from 'vitest';
import { blankEast, globeCredits, lampStrength, outlineStrength } from '../../src/globe/environment';
import {
  dayGrade, lampGrade, landsatGrade, landsatWater, missingPixels, narrowStars, partOfAncestor, seaTiles, skyGrade, splitSea,
  evenEdges, stretchEast, townShade, withMargin,
  type Sea,
} from '../../src/globe/pictures';

const graded = (grade: (pixels: Uint8ClampedArray) => void, rgb: [number, number, number]) => {
  const pixels = Uint8ClampedArray.from([...rgb, 255]);
  grade(pixels);
  return [...pixels];
};

describe('globeCredits', () => {
  it('names only the sources in use', () => {
    const labels = (globeStyle: 'satellite' | 'chart' | 'street', borders: boolean) => (
      globeCredits({ globeStyle, borders }).map((credit) => credit.label)
    );
    expect(labels('satellite', true)).toEqual(['NASA Earth Observatory', 'Landsat, NASA and USGS', 'Natural Earth']);
    expect(labels('satellite', false)).toEqual(['NASA Earth Observatory', 'Landsat, NASA and USGS']);
    expect(labels('chart', false)).toEqual(['Natural Earth']);
    expect(labels('street', true)).toContain('© OpenStreetMap contributors');
  });

  it('links the OpenStreetMap credit to its copyright page', () => {
    const osm = globeCredits({ globeStyle: 'street', borders: true }).find((credit) => credit.label.includes('OpenStreetMap'));
    expect(osm?.href).toBe('https://www.openstreetmap.org/copyright');
  });
});

describe('blankEast', () => {
  it('counts the dark columns at the date line, and only there', () => {
    expect([4, 5, 6, 8].map((level) => blankEast(2 ** level - 1, level))).toEqual([0, 1, 2, 8]);
    expect(blankEast(0, 6)).toBe(0);
  });
});

describe('lampStrength', () => {
  it('is full over a continent, faint low over a city, and steady in between', () => {
    expect(lampStrength(15_000_000)).toBe(1);
    expect(lampStrength(9_000_000)).toBeCloseTo(1, 6);
    expect(lampStrength(2_600_000)).toBeLessThan(0.9);
    expect(lampStrength(100_000)).toBeCloseTo(0.1, 6);
    expect(lampStrength(300)).toBe(0.1);
    const between = [700_000, 400_000, 200_000, 120_000].map(lampStrength);
    expect(between).toEqual([...between].sort((a, b) => b - a));
  });

  it('copes with a camera below sea level', () => {
    expect(lampStrength(-20)).toBe(0.1);
  });
});

describe('outlineStrength', () => {
  it('is full over a continent and gone where the drawn coast would cut across the real one', () => {
    expect(outlineStrength(15_000_000)).toBe(1);
    expect(outlineStrength(700_000)).toBeCloseTo(1, 6);
    expect(outlineStrength(400_000)).toBeGreaterThan(0.3);
    expect(outlineStrength(180_000)).toBeCloseTo(0, 6);
    expect(outlineStrength(-20)).toBe(0);
  });
});

describe('picture grading', () => {
  // Colours sampled from the bundled pictures.
  it('keeps lamps and drops moonlit ground', () => {
    const lamp = lampGrade(1);
    expect(graded(lamp, [120, 115, 116])[3]).toBeGreaterThan(180); // Paris
    expect(graded(lamp, [11, 58, 81])[3]).toBe(0); // the Sahara by moonlight
    expect(graded(lamp, [11, 60, 82])[3]).toBe(0); // Antarctica
    expect(graded(lamp, [1, 14, 30])[3]).toBe(0); // the Atlantic
  });

  it('gives the nearly black pixels of a lake one even blue, and leaves shaded forest alone', () => {
    const day = dayGrade('day');
    const lake = ([[0, 5, 9], [1, 7, 5], [2, 8, 4]] as [number, number, number][]).map((rgb) => graded(day, rgb));
    for (const pixel of lake) expect(pixel).toEqual(lake[0]);
    expect(lake[0][2]).toBeGreaterThan(lake[0][0] * 2);
    const [r, g, b] = graded(day, [6, 18, 0]);
    expect(g).toBeGreaterThan(Math.max(r, b));
  });

  it('keeps water blue and darker than land, and snow short of white', () => {
    const night = dayGrade('night');
    const [r, , b] = graded(night, [10, 27, 61]);
    expect(b).toBeGreaterThan(r * 2);
    const sahara = graded(night, [199, 168, 122]);
    expect(sahara[0]).toBeGreaterThan(sahara[2]);
    expect(sahara[0]).toBeGreaterThan(b);
    expect(Math.max(...graded(night, [241, 241, 241]).slice(0, 3))).toBeLessThan(200);
  });

  it('turns the grain between stars into plain space', () => {
    expect(graded(skyGrade([5, 8, 26]), [12, 11, 9]).slice(0, 3)).toEqual([5, 8, 26]);
  });

  it('leaves out stars too faint to tell from noise, and keeps bright ones', () => {
    const sky = skyGrade([5, 8, 26]);
    expect(graded(sky, [32, 32, 32]).slice(0, 3)).toEqual([5, 8, 26]);
    expect(Math.min(...graded(sky, [210, 210, 210]))).toBeGreaterThan(150);
  });

  it('narrows a bright star to its centre and leaves faint ones alone', () => {
    const row = [20, 124, 217, 124, 20, 40, 50];
    const image = { data: Uint8ClampedArray.from(row.flatMap((v) => [v, v, v, 255])), width: row.length, height: 1 };
    narrowStars(image);
    expect([0, 1, 2, 3, 4, 5, 6].map((x) => image.data[x * 4])).toEqual([20, 13, 217, 13, 20, 40, 50]);
  });
});

describe('the close picture of the land', () => {
  type Rgb = [number, number, number];
  // Bands 7, 4 and 3, sampled from Landsat's infrared tiles.
  const WATER: Rgb = [0, 1, 49];
  const FOREST: Rgb = [11, 165, 69];
  const CONCRETE: Rgb = [137, 126, 140];
  const SNOW: Rgb = [10, 236, 250];

  it('tells water from the land that is as dark, or as pale', () => {
    // True colour and infrared.
    const water: [string, Rgb, Rgb][] = [
      ['a bay', [50, 87, 67], WATER], ['the Hudson', [60, 75, 50], [0, 7, 73]],
      ['the Parana, full of silt', [163, 157, 127], [54, 90, 158]], ['the Yangtze', [181, 173, 159], [43, 98, 163]],
    ];
    for (const [name, rgb, infrared] of water) expect(landsatWater(...rgb, infrared, 1, 1), name).toBeGreaterThan(0.9);
    const land: [string, Rgb, Rgb][] = [
      ['forest', [47, 71, 29], FOREST], ['the airport of Incheon', [163, 157, 131], [100, 96, 133]],
      ['the airport of Changi', [208, 196, 171], [181, 157, 188]], ['the airport of Haneda', [123, 130, 107], [88, 112, 129]],
    ];
    for (const [name, rgb, infrared] of land) expect(landsatWater(...rgb, infrared, 1, 1), name).toBeLessThan(0.1);
    // Black lava by the airport of Kona, beside the sea; a harbour the map has as land.
    expect(landsatWater(121, 116, 110, [38, 31, 127], 0, 1)).toBeLessThan(0.1);
    expect(landsatWater(20, 60, 45, WATER, 0, 1)).toBe(1);
    expect(landsatWater(20, 60, 45, WATER, 0, 0)).toBe(0);
    // Mountain shade is the blue of the sky, and a doubtful patch on the map; a small lake is not.
    expect(landsatWater(30, 50, 75, [4, 3, 72], 0.5, 0)).toBe(0);
    expect(landsatWater(60, 80, 62, [4, 3, 72], 0.5, 0)).toBe(1);
    // Mountain shade in Lyngen, just off a doubtful patch, and Pearl Harbor, which the map has only in part.
    expect(landsatWater(62, 78, 90, [8, 6, 65], 0, 0.5)).toBeLessThan(0.1);
    expect(landsatWater(8, 58, 66, [2, 4, 13], 0, 0.5)).toBe(1);
    // The Han, pale with silt, is not on the map. Lava, forest and shade are not taken for such a river.
    expect(landsatWater(141, 141, 114, [3, 12, 107], 0, 0)).toBe(1);
    expect(landsatWater(121, 116, 110, [38, 31, 127], 0, 0)).toBe(0);
    expect(landsatWater(47, 71, 29, FOREST, 0, 0)).toBe(0);
  });

  it('comes close to the colours of the picture it replaces', () => {
    const grade = landsatGrade('night');
    const sea: Sea = { colour: Uint8ClampedArray.from([0, 0, 255, 255]), mask: Uint8ClampedArray.from([0, 0, 0, 255]) };
    // Mean colours of the same ground in Landsat and in the Blue Marble.
    for (const [near, far] of [[[92, 105, 70], [48, 56, 26]], [[176, 157, 127], [120, 108, 77]], [[224, 195, 158], [175, 143, 105]]]) {
      const pixels = Uint8ClampedArray.from([...near, 255]);
      grade(pixels, Uint8ClampedArray.from([...CONCRETE, 255]), sea);
      const wanted = graded(dayGrade('night'), far as [number, number, number]);
      for (let c = 0; c < 3; c++) expect(Math.abs(pixels[c] - wanted[c])).toBeLessThan(16);
    }
  });

  const BLUE = [9, 20, 60];
  it('leaves no dark line along the shore, where the enlarged map fades', () => {
    for (const rgb of [[20, 45, 60], [50, 87, 67]] as Rgb[]) {
      for (let known = 0; known <= 1; known += 0.05) expect(landsatWater(...rgb, WATER, known, 1), `${rgb} ${known}`).toBeGreaterThan(0.9);
    }
  });

  /** Grades one Landsat pixel, given its infrared and what the mask holds there. */
  const over = (rgb: number[], infrared: Rgb | null, mask: Rgb) => {
    const pixels = Uint8ClampedArray.from([...rgb, 255]);
    landsatGrade('night')(pixels, infrared && Uint8ClampedArray.from([...infrared, 255]), {
      colour: Uint8ClampedArray.from([...BLUE, 255]),
      mask: Uint8ClampedArray.from([...mask, 255]),
    });
    return [...pixels];
  };
  const INLAND: Rgb = [0, 0, 0];
  const SHORE: Rgb = [255, 255, 0];
  const OPEN_SEA: Rgb = [255, 255, 255];

  it('paints the water with that of the other picture, and leaves the land alone', () => {
    for (const rgb of [[60, 75, 50], [50, 87, 67], [107, 143, 133]]) expect(over(rgb, WATER, SHORE), rgb.join()).toEqual([...BLUE, 255]);
    expect(over([10, 43, 24], FOREST, SHORE)).toEqual(over([10, 43, 24], FOREST, INLAND));
    // An airport built on land that the map of water does not know yet.
    expect(over([176, 157, 127], CONCRETE, SHORE)).toEqual(over([176, 157, 127], CONCRETE, INLAND));
    // Shade in the mountains, far from water.
    expect(over([44, 52, 53], [8, 11, 46], INLAND)).not.toEqual([...BLUE, 255]);
  });

  it('leaves out cloud and ice on the open sea, and keeps green islands', () => {
    expect(over([248, 250, 251], [180, 220, 230], OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([248, 250, 251], SNOW, OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([47, 71, 29], FOREST, OPEN_SEA)).toEqual(over([47, 71, 29], FOREST, INLAND));
  });

  it('keeps snow white, in the sun and in shade', () => {
    const wanted = graded(dayGrade('night'), [250, 250, 250]);
    // The brightest snow is white in band 7 too.
    for (const infrared of [SNOW, [223, 254, 253] as Rgb]) {
      const snow = over([255, 255, 255], infrared, INLAND);
      for (let c = 0; c < 3; c++) expect(Math.abs(snow[c] - wanted[c])).toBeLessThan(6);
    }
    const shade = over([149, 178, 208], [6, 150, 180], INLAND);
    expect(shade[2]).toBeGreaterThanOrEqual(shade[0]); // not khaki
    expect(shade[1]).toBeGreaterThan(80);
  });

  /** A square of one colour, with `spot` in the pixels that `where` picks. */
  const square = (size: number, rgb: number[], spot: number[], where: (x: number, y: number) => boolean) => (
    Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => {
      const n = Math.floor(i / 4);
      return [...(where(n % size, Math.floor(n / size)) ? spot : rgb), 255][i % 4];
    })
  );
  const DESERT = { rgb: [200, 180, 150], infrared: [180, 170, 175] };
  const count = (missing: Uint8Array, kind: number) => missing.filter((value) => value === kind).length;

  it('finds where Landsat has no picture, or only some of its channels', () => {
    const size = 64;
    const strip = (x: number) => x >= 10 && x < 20;
    // A whole strip without a picture, in dark forest.
    expect(count(missingPixels(square(size, [47, 71, 29], [0, 0, 0], strip), square(size, FOREST, [0, 0, 0], strip), size), 1)).toBe(640);
    // A small lake there, or shade, is as black, and stays; so does a black pixel in the desert.
    const pond = (x: number, y: number) => x < 9 && y < 9;
    expect(count(missingPixels(square(size, [47, 71, 29], [0, 0, 0], pond), square(size, FOREST, [0, 0, 0], pond), size), 1)).toBe(0);
    const one = (x: number, y: number) => x === 5 && y === 5;
    expect(count(missingPixels(square(size, DESERT.rgb, [0, 0, 0], one), square(size, DESERT.infrared, [0, 0, 0], one), size), 1)).toBe(0);
    // The end of a strip in the Atacama, where red goes on alone.
    const tooth = (x: number, y: number) => x < 6 && y === 3;
    expect(count(missingPixels(square(size, DESERT.rgb, [118, 0, 0], tooth), square(size, DESERT.infrared, [112, 119, 147], tooth), size), 2)).toBe(6);
    // Fields with little blue, on light ground, have all of their channels.
    expect(count(missingPixels(square(size, DESERT.rgb, [80, 110, 32], tooth), square(size, DESERT.infrared, [73, 184, 92], tooth), size), 2)).toBe(0);
  });

  it('keeps the streets of Manhattan dry, though the map has them as water', () => {
    const size = 48;
    const street = (x: number) => x % 2 === 0;
    const pixels = square(size, [150, 140, 120], [50, 51, 45], street);
    const infrared = square(size, CONCRETE, [8, 11, 46], street);
    expect(count(townShade(pixels, infrared, size), 1)).toBe(size * size / 2);
    // The East River, and the same shade far from any town.
    expect(count(townShade(square(size, [150, 140, 120], [51, 75, 54], street), infrared, size), 1)).toBe(0);
    expect(count(townShade(pixels, square(size, FOREST, [8, 11, 46], street), size), 1)).toBe(0);
    const graded = pixels.slice();
    landsatGrade('night')(graded, infrared, { colour: square(size, BLUE, BLUE, street), mask: square(size, [128, 128, 255], [128, 128, 255], street) });
    expect([...graded.slice(0, 3)]).not.toEqual(BLUE);
  });

  it('keeps silty rivers between the houses, which are as grey as shade', () => {
    const size = 64;
    const banks: Rgb = [150, 140, 120];
    const middle = (32 * size + 32);
    const shaded = (river: Rgb, infrared: Rgb, wide: number) => {
      const wet = (x: number) => Math.abs(x - 32) <= wide;
      return townShade(square(size, banks, river, wet), square(size, CONCRETE, infrared, wet), size)[middle];
    };
    expect(shaded([93, 93, 71], [10, 20, 93], 3)).toBe(0); // the Thames, 200 m wide
    expect(shaded([64, 70, 47], [5, 10, 64], 3)).toBe(0); // the Elbe
    expect(shaded([106, 106, 97], [10, 20, 106], 9)).toBe(0); // the Mersey, greyer, but wide
    expect(shaded([106, 106, 97], [10, 20, 106], 3)).toBe(1);
    expect(shaded([155, 147, 134], [0, 30, 129], 3)).toBe(0); // the Yangtze, pale
    expect(shaded([40, 55, 75], [0, 0, 40], 3)).toBe(0); // blue
    // A dock in Amsterdam is black, and only its edges are grey.
    const dock = square(size, banks, [50, 51, 45], (x) => Math.abs(x - 32) <= 5);
    const infrared = square(size, CONCRETE, [8, 11, 46], (x) => Math.abs(x - 32) <= 5);
    for (let n = 0; n < size * size; n++) if (Math.abs((n % size) - 32) <= 4) dock.set([8, 14, 10], n * 4);
    expect(townShade(dock, infrared, size)[middle]).toBe(0);
  });

  it('paints black patches in doubtful water, and trusts sure water in a town', () => {
    const size = 32;
    const all = () => true;
    const first = (rgb: Rgb, infrared: Rgb, mask: Rgb) => {
      const pixels = square(size, rgb, rgb, all);
      landsatGrade('night')(pixels, square(size, infrared, infrared, all), { colour: square(size, BLUE, BLUE, all), mask: square(size, mask, mask, all) });
      return [...pixels.slice(0, 4)];
    };
    expect(first([0, 0, 0], [0, 0, 0], [128, 0, 0])).toEqual([...BLUE, 255]);
    const street = (x: number) => x % 2 === 0;
    const pixels = square(size, [150, 140, 120], [50, 51, 45], street);
    landsatGrade('night')(pixels, square(size, CONCRETE, [8, 11, 46], street), {
      colour: square(size, BLUE, BLUE, all), mask: square(size, SHORE, SHORE, all),
    });
    expect([...pixels.slice(0, 3)]).toEqual(BLUE);
  });

  it('takes out glint: bright pixels by themselves in the water', () => {
    const size = 8;
    const glint = (x: number, y: number) => x === 4 && y === 4;
    const pixels = square(size, [50, 87, 67], [240, 240, 235], glint);
    const infrared = square(size, WATER, [200, 190, 220], glint);
    const at = (mask: Rgb) => {
      const graded = pixels.slice();
      landsatGrade('night')(graded, infrared, { colour: square(size, BLUE, BLUE, glint), mask: square(size, mask, mask, glint) });
      return [...graded.slice((4 * size + 4) * 4, (4 * size + 4) * 4 + 3)];
    };
    expect(at(SHORE)).toEqual(BLUE);
    expect(at([0, 255, 0])).not.toEqual(BLUE); // a pier off the map
  });

  it('is transparent where there is no picture, except beside water', () => {
    const size = 32;
    const black = square(size, [0, 0, 0], [0, 0, 0], () => true);
    const alpha = (mask: Rgb) => {
      const pixels = black.slice();
      landsatGrade('night')(pixels, black, { colour: square(size, BLUE, BLUE, () => true), mask: square(size, mask, mask, () => true) });
      return [...pixels.slice(0, 4)];
    };
    expect(alpha(INLAND)[3]).toBe(0);
    expect(alpha(SHORE)).toEqual([...BLUE, 255]);
    expect(alpha([0, 128, 0])).toEqual([...BLUE, 255]);
  });

  it('makes do without the infrared picture, or without the colour of the water', () => {
    expect(over([107, 143, 133], null, OPEN_SEA)).toEqual([...BLUE, 255]);
    expect(over([92, 105, 70], null, INLAND)[2]).toBeLessThan(BLUE[2]);
    const alone = (rgb: Rgb, infrared: Rgb | null) => {
      const pixels = Uint8ClampedArray.from([...rgb, 255]);
      landsatGrade('night')(pixels, infrared && Uint8ClampedArray.from([...infrared, 255]), null);
      return pixels[3];
    };
    expect(alone([50, 87, 67], WATER)).toBe(0);
    expect(alone([92, 105, 70], CONCRETE)).toBe(255);
    expect(alone([92, 105, 70], null)).toBe(0);
  });

  it('finds the water of the other picture, and how far from the shore it is', () => {
    const size = 16;
    const land = [48, 56, 26, 255];
    const pixels = Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => (
      (Math.floor(i / 4) % size < 8 ? land : [10, 27, 61, 255])[i % 4]
    ));
    // Two columns of the bay are murky, and look like land.
    for (let y = 0; y < size; y++) for (const x of [8, 9]) pixels.set([27, 44, 20, 255], (y * size + x) * 4);
    const map = new Uint8ClampedArray(size * size * 4).map((_, i) => (Math.floor(i / 4) % size < 8 ? 0 : 255));
    const { water, mask } = splitSea(pixels, map, size, 'night');
    const at = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
    expect(at(mask, 2, 10)).toEqual([0, 0, 0, 255]);
    expect(at(mask, 6, 10)[1]).toBeLessThan(at(mask, 7, 10)[1]);
    expect(at(mask, 7, 10)[1]).toBe(255);
    expect(at(mask, 8, 10)).toEqual([255, 255, 0, 255]);
    expect(at(mask, 12, 10)).toEqual([255, 255, 255, 255]);
    expect(at(water, 2, 10)[3]).toBe(0);
    expect(at(water, 8, 10)[3]).toBe(0); // part land: the water beside it will do
    const [r, g, b, alpha] = at(water, 9, 10);
    expect(alpha).toBe(255);
    expect(b).toBeGreaterThan(Math.max(r, g) * 1.5);
    // Without the map, water is told by its colour.
    const one = (rgb: number[]) => splitSea(Uint8ClampedArray.from([...rgb, 255]), null, 1, 'night').mask[0];
    expect(one([10, 27, 61])).toBe(255);
    expect(one([40, 130, 140])).toBe(255);
    expect(one([48, 56, 26])).toBe(0);
  });

  it('does not trust the map of water on ice shelves, salt flats and mountain shade', () => {
    const size = 24;
    const middle = (12 * size + 12) * 4;
    const mask = (rgb: number[], wet: (x: number, y: number) => boolean, alpha = 255) => {
      const map = new Uint8ClampedArray(size * size * 4);
      for (let n = 0; n < size * size; n++) map[n * 4 + 3] = wet(n % size, Math.floor(n / size)) ? alpha : 0;
      return [...splitSea(square(size, rgb, rgb, () => false), map, size, 'night').mask.slice(middle, middle + 3)];
    };
    const all = () => true;
    const patch = (x: number, y: number) => Math.abs(x - 12) < 3 && Math.abs(y - 12) < 3;
    expect(mask([10, 27, 61], all)).toEqual(OPEN_SEA);
    expect(mask([72, 71, 36], all)[2]).toBe(255); // silt, far from the shore
    expect(mask([241, 241, 241], all)).toEqual(INLAND); // the Ross ice shelf
    expect(mask([192, 180, 165], all)[2]).toBe(0); // Lake Eyre: for the infrared to decide
    expect(mask([55, 55, 36], patch)).toEqual([128, 128, 0]); // shade
    expect(mask([10, 27, 61], patch)[0]).toBe(255); // a lake
    expect(mask([10, 27, 61], all, 128)).toEqual(OPEN_SEA); // where the map is blank, blue will do
    expect(mask([72, 71, 36], all, 128)[2]).toBe(0); // and nothing else
  });

  it('trusts a strait that opens into the sea, and not a patch by itself', () => {
    const size = 40;
    const map = new Uint8ClampedArray(size * size * 4);
    const pixels = square(size, [72, 71, 46], [10, 27, 61], (_, y) => y < 6);
    // Sea at the top, a strait three pixels wide down from it, and a patch beside it.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (y < 6 || Math.abs(x - 10) < 2 || (Math.abs(x - 30) < 2 && y > 20 && y < 34)) map[(y * size + x) * 4 + 3] = 255;
    }
    const { mask } = splitSea(pixels, map, size, 'night');
    const at = (x: number, y: number) => [...mask.slice((y * size + x) * 4, (y * size + x) * 4 + 2)];
    expect(at(10, 2)).toEqual([255, 255]);
    expect(at(10, 30)).toEqual([191, 255]);
    expect(at(30, 28)).toEqual([128, 128]);
    expect(landsatWater(41, 66, 74, [0, 0, 41], 191 / 255, 0)).toBeGreaterThan(0.95); // the Bosphorus
  });

  it('joins a tile with the edges of its neighbours, and does without those that are missing', () => {
    const tile = (value: number) => new Uint8ClampedArray(2 * 2 * 4).map((_, i) => value * 10 + Math.floor(i / 4));
    const around = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => (n === 5 ? null : tile(n)));
    const joined = withMargin(around, 2, 1).filter((_, i) => i % 4 === 0);
    expect([...joined]).toEqual([3, 12, 13, 22, 31, 40, 41, 41, 33, 42, 43, 43, 61, 70, 71, 80]);
  });

  it('evens out a step in the sea between two tiles, and leaves the land', () => {
    const [size, margin] = [48, 8];
    const step = (_: number, y: number) => y >= margin;
    const pixels = square(size, [31, 47, 70], [24, 66, 114], step);
    const level = (data: Uint8ClampedArray, y: number) => data[(y * size + 24) * 4 + 2];
    const dry = pixels.slice();
    evenEdges(dry, () => false, size, margin);
    expect(dry).toEqual(pixels);
    evenEdges(pixels, () => true, size, margin);
    expect(Math.abs(level(pixels, margin) - level(pixels, margin - 1))).toBeLessThan(4);
    for (let y = 1; y < size; y++) expect(Math.abs(level(pixels, y) - level(pixels, y - 1)), `row ${y}`).toBeLessThan(5);
    expect(level(pixels, 24)).toBe(114);
  });

  it('evens out all four edges, up to the corners', () => {
    const [size, margin] = [48, 8];
    const inside = (x: number, y: number) => Math.min(x, y) >= margin && Math.max(x, y) < size - margin;
    const pixels = square(size, [31, 47, 70], [24, 66, 114], inside);
    evenEdges(pixels, () => true, size, margin);
    const blue = (x: number, y: number) => pixels[(y * size + x) * 4 + 2];
    for (const [low, high] of [[margin - 1, margin], [size - margin, size - margin - 1]]) {
      for (let u = margin; u < size - margin; u++) {
        expect(Math.abs(blue(u, low) - blue(u, high)), `row ${low}, ${u}`).toBeLessThan(4);
        expect(Math.abs(blue(low, u) - blue(high, u)), `column ${low}, ${u}`).toBeLessThan(4);
      }
    }
  });

  it('fills the blank columns at the date line', () => {
    const pixels = Uint8ClampedArray.from({ length: 4 * 4 * 4 }, (_, i) => Math.floor(i / 4));
    stretchEast(pixels, 4, 2);
    expect([...pixels.filter((_, i) => i % 4 === 0)]).toEqual([0, 1, 1, 1, 4, 5, 5, 5, 8, 9, 9, 9, 12, 13, 13, 13]);
    expect([...stretchEast(Uint8ClampedArray.from([1, 2, 3, 4]), 1, 0)]).toEqual([1, 2, 3, 4]);
  });

  it('colours murky water alike whatever the compression made of it, so that tiles meet without a seam', () => {
    const map = Uint8ClampedArray.from([255, 255, 255, 255]);
    const colour = (rgb: number[]) => [...splitSea(Uint8ClampedArray.from([...rgb, 255]), map, 1, 'night').water.slice(0, 3)];
    // San Francisco Bay on either side of the edge between two tiles.
    const [west, east] = [colour([27, 44, 36]), colour([27, 46, 18])];
    for (let c = 0; c < 3; c++) expect(Math.abs(west[c] - east[c])).toBeLessThan(3);
  });

  it('finds the part of an ancestor tile that a tile covers', () => {
    expect(partOfAncestor(1206, 1539, 2, 256)).toEqual({ left: 128, top: 192, side: 64 });
    expect(partOfAncestor(7, 5, 0, 256)).toEqual({ left: 0, top: 0, side: 256 });
  });

  it('stops the requests under way when the picture is taken away', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason as Error)); });
    }));
    try {
      const work = new AbortController();
      const tile = seaTiles(() => 'sea', () => 'map', 'night', work.signal)(9, 9, 8);
      await vi.waitFor(() => expect(signals).toHaveLength(18));
      work.abort();
      await expect(tile).resolves.toBeNull();
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(signals).toHaveLength(18);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('asks for a sea tile and its neighbours once at a time, and tries again a minute after a failure', async () => {
    vi.useFakeTimers();
    try {
      const fetched = vi.fn().mockResolvedValue({ ok: false, status: 503 });
      vi.stubGlobal('fetch', fetched);
      const address = (kind: string) => (x: number, y: number, level: number) => `${kind}/${level}/${y}/${x}`;
      const work = new AbortController();
      const tile = seaTiles(address('sea'), address('map'), 'night', work.signal);
      const both = Promise.all([tile(0, 4, 8), tile(0, 4, 8)]);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(both).resolves.toEqual([null, null]);
      const urls = fetched.mock.calls.map(([url]) => url as string);
      expect(urls).toHaveLength(9 * 2 * 3);
      // Around the date line, and three times each.
      expect(new Set(urls).size).toBe(18);
      expect(urls).toContain('sea/8/3/255');
      await expect(tile(0, 4, 8)).resolves.toBeNull();
      expect(fetched).toHaveBeenCalledTimes(54);
      await vi.advanceTimersByTimeAsync(60_000);
      const again = tile(0, 4, 8);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(again).resolves.toBeNull();
      expect(fetched).toHaveBeenCalledTimes(108);
      // Nothing is fetched for a picture that has been taken away.
      await vi.advanceTimersByTimeAsync(60_000);
      work.abort();
      await expect(tile(9, 9, 8)).resolves.toBeNull();
      expect(fetched).toHaveBeenCalledTimes(108);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
