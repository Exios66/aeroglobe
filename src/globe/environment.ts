import {
  Cartesian3,
  Color,
  ImageryLayer,
  Material,
  OpenStreetMapImageryProvider,
  SkyBox,
  UrlTemplateImageryProvider,
  buildModuleUrl,
  type ImageryProvider,
  type PostProcessStageComposite,
  type Viewer,
} from 'cesium';
import type { DisplaySettings } from '../store/settingsStore';
import type { Theme } from '../hooks/useTheme';
import { createGlowStage } from './glow';
import {
  dayGrade, gradeTile, lampGrade, landsatTile, loadPatiently, loadPicture, loadSky, partOfAncestor, PictureTileProvider, seaTiles, streetGrade,
} from './pictures';
import { CanvasTileProvider, createTileCanvas, drawTile, graticule, loadWorld, VectorTileProvider, type VectorLayer, type WorldGeometry } from './vectorTiles';

/** Everything that is not traffic: imagery, vector coastlines, light, atmosphere, stars, glow. */
export interface Environment {
  /** Applies the settings; cheap when nothing relevant changed. */
  update(settings: DisplaySettings, theme: Theme): void;
  destroy(): void;
}

export interface GlobeCredit {
  label: string;
  href?: string;
}

const NATURAL_EARTH: GlobeCredit = { label: 'Natural Earth', href: 'https://www.naturalearthdata.com/' };
const NASA: GlobeCredit = { label: 'NASA Earth Observatory', href: 'https://earthobservatory.nasa.gov/' };
const LANDSAT: GlobeCredit = { label: 'Landsat, NASA and USGS', href: 'https://landsat.gsfc.nasa.gov/' };
const OSM: GlobeCredit = { label: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };

/** Who made the imagery and outlines on the globe with these settings. */
export function globeCredits(settings: Pick<DisplaySettings, 'globeStyle' | 'borders'>): GlobeCredit[] {
  if (settings.globeStyle === 'chart') return [NATURAL_EARTH];
  if (settings.globeStyle === 'street') return [OSM, NASA];
  return settings.borders ? [NASA, LANDSAT, NATURAL_EARTH] : [NASA, LANDSAT];
}

/** Drawn from the bottom up in this order, always beneath layers added by anyone else. */
const SLOTS = ['day', 'dayDetail', 'dayClose', 'night', 'nightDetail', 'chart', 'street', 'lines', 'graticule'] as const;
type Slot = (typeof SLOTS)[number];

/** Adjustments the globe shader makes to a layer. */
export interface LayerLook {
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  alpha: number;
  dayAlpha: number;
  nightAlpha: number;
}

export const PLAIN: LayerLook = { brightness: 1, contrast: 1, saturation: 1, hue: 0, alpha: 1, dayAlpha: 1, nightAlpha: 1 };

/** Lamps are lifted by this, since the globe shader draws the night side at 30% and tints it. */
const LAMP_LIFT = 4.8;

/** Lamps show in full from the first height up, and at the least strength from the second down. */
const LAMPS_FULL_FROM_M = 9_000_000;
const LAMPS_FAINT_BELOW_M = 100_000;
const LAMPS_FAINT = 0.1;

/** 0 at the lower height, 1 at the upper, and an even, eased climb in the logarithm between them. */
function riseWithHeight(cameraHeightM: number, lowM: number, highM: number): number {
  const t = Math.min(1, Math.max(0, Math.log(Math.max(1, cameraHeightM) / lowM) / Math.log(highM / lowM)));
  return t * t * (3 - 2 * t);
}

/** Strength of the city lights. Low over a city their pictures blur into a wash that hides the traffic. */
export function lampStrength(cameraHeightM: number): number {
  return LAMPS_FAINT + (1 - LAMPS_FAINT) * riseWithHeight(cameraHeightM, LAMPS_FAINT_BELOW_M, LAMPS_FULL_FROM_M);
}

/** Coasts and borders show in full from the first height up, and not at all from the second down. */
const OUTLINES_FULL_FROM_M = 700_000;
const OUTLINES_GONE_BELOW_M = 180_000;

/** Strength of the coasts and borders over the satellite picture, whose own coast is truer up close. */
export function outlineStrength(cameraHeightM: number): number {
  return riseWithHeight(cameraHeightM, OUTLINES_GONE_BELOW_M, OUTLINES_FULL_FROM_M);
}

/** Colour of space, matching `--space` in index.css. */
const SPACE: Record<Theme, string> = { night: '#05081a', day: '#d6e2f5' };

/** What shows before any imagery has arrived. */
const SEA: Record<Theme, string> = { night: '#0a1134', day: '#b9cdeb' };

/**
 * Blended over the imagery by the globe shader, before its own day and night shading:
 * indigo in the dark with a faint edge that keeps its outline, a warm band where the Sun is
 * setting, its reflection on open water, and, for maps that are not lit, a tint over the night side.
 */
const SURFACE_SHADER = `
uniform vec4 shade;
uniform vec4 rim;
uniform float light;
uniform sampler2D water;

vec4 over(vec4 top, vec4 under) {
  float alpha = top.a + under.a * (1.0 - top.a);
  return alpha <= 0.0 ? vec4(0.0) : vec4((top.rgb * top.a + under.rgb * under.a * (1.0 - top.a)) / alpha, alpha);
}

czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  vec3 eye = normalize(materialInput.positionToEyeEC);
  vec3 up = normalize(-materialInput.positionToEyeEC - czm_view[3].xyz);
  float sun = dot(up, czm_sunDirectionEC);

  float night = 1.0 - smoothstep(-0.12, 0.16, sun);
  float edge = pow(clamp(1.0 - dot(up, eye), 0.0, 1.0), 3.0);

  vec4 result = vec4(shade.rgb, shade.a * (1.0 - smoothstep(-0.26, 0.03, sun)));
  result = over(vec4(0.13, 0.17, 0.5, 0.26 * night * light), result);

  // Multiplied out, because pow() is undefined for the negative values found all over the night side.
  float low = (sun - 0.07) / 0.09;
  float dusk = exp(-low * low) * (0.06 + 0.42 * edge) * light;
  result = over(vec4(mix(vec3(0.6, 0.26, 0.62), vec3(1.0, 0.54, 0.32), smoothstep(0.0, 0.14, sun)), dusk), result);
  result = over(vec4(rim.rgb, rim.a * edge * mix(1.0, night, light)), result);

  if (light > 0.0 && sun > 0.0) {
    vec3 place = normalize((czm_inverseView * vec4(up, 0.0)).xyz);
    vec2 st = vec2(atan(place.y, place.x) / czm_twoPi + 0.5, asin(clamp(place.z, -1.0, 1.0)) / czm_pi + 0.5);
    float mirror = max(dot(up, normalize(eye + czm_sunDirectionEC)), 0.0);
    float glint = (0.34 * pow(mirror, 160.0) + 0.08 * pow(mirror, 18.0)) * texture(water, st).r * smoothstep(0.0, 0.15, sun);
    result = over(vec4(mix(vec3(1.0, 0.66, 0.42), vec3(0.8, 0.9, 1.0), smoothstep(0.05, 0.5, sun)), glint * light), result);
  }

  material.diffuse = result.rgb;
  material.alpha = result.a;
  return material;
}`;

interface SurfaceUniforms {
  shade: Color;
  rim: Color;
  light: number;
  water: string | HTMLCanvasElement;
}

const CLEAR = new Color(0, 0, 0, 0);
/** Edge of a lit globe's dark side. */
const NIGHT_RIM = new Color(0.36, 0.4, 0.95, 0.6);
/** Edge of a drawn map, which has no air over it to round it off. */
const MAP_RIM: Record<Theme, Color> = { night: new Color(0.38, 0.47, 1, 0.5), day: new Color(0.3, 0.46, 0.86, 0.5) };
/** Tint over the night side of a drawn map. */
const NIGHT_SHADE: Record<Theme, Color> = { night: new Color(0.01, 0.015, 0.06, 0.45), day: new Color(0.14, 0.2, 0.48, 0.28) };

/** White where there is open water, for the Sun's reflection. */
function waterMask(world: WorldGeometry): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const whole = canvas.getContext('2d');
  if (!whole) return null;
  const [half, ctx] = createTileCanvas(1024);
  for (const west of [-180, 0]) {
    drawTile(ctx, { west, east: west + 180, south: -90, north: 90 }, 1024, [{ kind: 'fill', shapes: world.land, color: '#000' }], '#fff');
    whole.drawImage(half, west === 0 ? 1024 : 0, 0);
  }
  return canvas;
}

interface Ink {
  coast: string;
  border: string;
  haze: string;
  grid: string;
  circle: string;
}

const LINE_INK: Record<Theme, Ink> = {
  night: {
    coast: 'rgb(178 196 255 / 0.62)',
    border: 'rgb(178 196 255 / 0.4)',
    haze: 'rgb(178 196 255 / 0.012)',
    grid: 'rgb(164 181 240 / 0.2)',
    circle: 'rgb(164 181 240 / 0.42)',
  },
  day: {
    coast: 'rgb(255 255 255 / 0.75)',
    border: 'rgb(255 255 255 / 0.55)',
    haze: 'rgb(255 255 255 / 0.012)',
    grid: 'rgb(255 255 255 / 0.3)',
    circle: 'rgb(255 255 255 / 0.55)',
  },
};

const CHART_INK: Record<Theme, Ink & { sea: string; shelf: string; land: string }> = {
  night: {
    sea: '#0a1134',
    shelf: 'rgb(96 124 235 / 0.1)',
    land: '#202b66',
    coast: '#93a8f2',
    border: 'rgb(164 181 240 / 0.6)',
    haze: '',
    grid: 'rgb(164 181 240 / 0.17)',
    circle: 'rgb(164 181 240 / 0.38)',
  },
  day: {
    sea: '#b9cdeb',
    shelf: 'rgb(255 255 255 / 0.2)',
    land: '#eef1f4',
    coast: '#3a4f9e',
    border: 'rgb(52 70 140 / 0.65)',
    haze: '',
    grid: 'rgb(34 52 118 / 0.16)',
    circle: 'rgb(34 52 118 / 0.36)',
  },
};

function chartLayers(world: WorldGeometry, theme: Theme, borders: boolean): VectorLayer[] {
  const ink = CHART_INK[theme];
  const layers: VectorLayer[] = [
    // Rings of lighter water along the coast; the land then covers their inner halves.
    { kind: 'line', paths: world.coast, color: ink.shelf, width: 34 },
    { kind: 'line', paths: world.coast, color: ink.shelf, width: 20 },
    { kind: 'line', paths: world.coast, color: ink.shelf, width: 9 },
    { kind: 'fill', shapes: world.land, color: ink.land },
  ];
  if (borders) layers.push({ kind: 'line', paths: world.borders, color: ink.border, width: 1.5, dash: [9, 6] });
  layers.push({ kind: 'line', paths: world.coast, color: ink.coast, width: 2 });
  return layers;
}

function overlayLayers(world: WorldGeometry, theme: Theme): VectorLayer[] {
  const ink = LINE_INK[theme];
  return [
    { kind: 'line', paths: world.borders, color: ink.border, width: 1.5 },
    { kind: 'line', paths: world.coast, color: ink.coast, width: 1.7 },
  ];
}

/**
 * For lines and tints over a lit globe: bright enough to survive the night side's dimming, and
 * thinned on the day side to look the same there.
 */
export const LIT_OVERLAY: LayerLook = { ...PLAIN, brightness: 2.6, dayAlpha: 0.45, nightAlpha: 1 };

/** Coasts and borders are quieter: at full strength they are as bright as the aircraft that cross them. */
const LIT_OUTLINES: LayerLook = { ...LIT_OVERLAY, dayAlpha: 0.28, nightAlpha: 0.7 };

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

/**
 * NASA's tiled versions of the two bundled pictures: 500 m pixels against the bundled 10 km. They
 * are asked for only from the terrain level at which they are the sharper of the two.
 */
const DETAIL = {
  dayDetail: `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg`,
  nightDetail: `${GIBS}/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg`,
};
const DETAIL_TERRAIN_LEVEL = 4;

/** The deepest level of those tiles. */
const DETAIL_LEVEL = 8;

const LANDSAT_TILES = 'Global_Annual/default/1999-12-01/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpeg';

/**
 * NASA and the USGS's Landsat picture of the land in 1999, with 30 m pixels, and the same in infrared,
 * which tells water from land. The one for 2000 has dark stripes over Tokyo, Singapore and elsewhere.
 * It takes over where the 500 m picture runs out: Cesium pairs each terrain level with the imagery
 * level after it.
 */
const CLOSE = {
  url: `${GIBS}/Landsat_WELD_CorrectedReflectance_TrueColor_${LANDSAT_TILES}`,
  infrared: `${GIBS}/Landsat_WELD_CorrectedReflectance_Bands743_${LANDSAT_TILES}`,
  maximumLevel: 12,
  terrainLevel: DETAIL_LEVEL,
};

/** NASA's map of water, from the MODIS satellites: opaque where there is any, inland as well. */
const WATER_MAP = `${GIBS}/MODIS_Water_Mask/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png`;

/** Fills in the address of one tile. */
const tileUrl = (template: string) => (x: number, y: number, level: number) => (
  template.replace('{z}', `${level}`).replace('{y}', `${y}`).replace('{x}', `${x}`)
);

/**
 * Columns left dark at the date line, on the eastern edge of NASA's daytime tiles: one at tile
 * level 5, and twice as many at each level after it.
 */
export function blankEast(x: number, level: number): number {
  return level >= 5 && x === 2 ** level - 1 ? 2 ** (level - 5) : 0;
}

/** Lamps in the bundled night picture reach about half brightness; in NASA's tiles, nearly full. */
const LAMP_GAIN = { night: 1, nightDetail: 0.4 };

/** Failed tiles in a row after which a map server is taken to be out of reach. */
const MAX_FAILURES = 4;

interface GlowSwitch {
  suppressed: boolean;
  apply: () => void;
}

const glowSwitches = new WeakMap<Viewer, GlowSwitch>();

function glowSwitch(viewer: Viewer): GlowSwitch {
  let entry = glowSwitches.get(viewer);
  if (!entry) {
    entry = { suppressed: false, apply: () => undefined };
    glowSwitches.set(viewer, entry);
  }
  return entry;
}

/** Turns glow off whatever the setting says, for devices that cannot afford it. */
export function suppressGlow(viewer: Viewer, suppressed: boolean): void {
  const entry = glowSwitch(viewer);
  if (entry.suppressed === suppressed) return;
  entry.suppressed = suppressed;
  entry.apply();
}

export function createEnvironment(viewer: Viewer): Environment {
  const { scene } = viewer;
  const { globe, skyAtmosphere } = scene;
  const placed = new Map<Slot, ImageryLayer>();
  /** Identifies what each slot was made from, so that it is rebuilt only when that changes. */
  const made = new Map<Slot, string>();
  const tilers = new Map<Slot, CanvasTileProvider>();
  /** Stops what the close picture still has to fetch. */
  let closeWork = new AbortController();
  /** Slots whose source could not be reached; not tried again until the page is reloaded. */
  const unreachable = new Set<Slot>();
  let current: { settings: DisplaySettings; theme: Theme } | null = null;
  let appliedKey = '';
  let destroyed = false;
  let world: WorldGeometry | null = null;
  let glow: PostProcessStageComposite | null = null;
  const surface = new Material({
    strict: false,
    translucent: false,
    fabric: {
      type: 'AeroGlobeSurface',
      uniforms: { shade: CLEAR, rim: CLEAR, light: 0, water: Material.DefaultImageId } satisfies SurfaceUniforms,
      source: SURFACE_SHADER,
    },
  });
  globe.material = surface;

  globe.showWaterEffect = false;
  // Light and air apply at every distance; Cesium fades both out near the ground by default.
  globe.lightingFadeOutDistance = 0;
  globe.lightingFadeInDistance = 1;

  const refresh = () => {
    if (destroyed || !current) return;
    const { settings, theme } = current;
    current = null;
    appliedKey = '';
    update(settings, theme);
  };

  const place = (slot: Slot, key: string, build: () => ImageryProvider | CanvasTileProvider, options?: ImageryLayer.ConstructorOptions) => {
    if (made.get(slot) === key) return;
    drop(slot);
    const source = build();
    const local = source instanceof CanvasTileProvider;
    if (local) tilers.set(slot, source);
    const layer = new ImageryLayer(local ? source.asImagery() : source, options);
    const index = SLOTS.slice(0, SLOTS.indexOf(slot)).filter((lower) => placed.has(lower)).length;
    globe.imageryLayers.add(layer, index);
    placed.set(slot, layer);
    made.set(slot, key);
  };

  const drop = (slot: Slot) => {
    tilers.get(slot)?.cancel();
    tilers.delete(slot);
    if (slot === 'dayClose') closeWork.abort();
    const layer = placed.get(slot);
    if (layer) globe.imageryLayers.remove(layer, true);
    placed.delete(slot);
    made.delete(slot);
  };

  const toggle = (slot: Slot, shown: boolean) => {
    const layer = placed.get(slot);
    if (layer) layer.show = shown;
  };

  const style = (slot: Slot, look: LayerLook) => {
    const layer = placed.get(slot);
    if (layer) Object.assign(layer, look);
  };

  const requestRender = () => {
    if (!destroyed) scene.requestRender();
  };

  /** Cesium reads the strengths as it draws, so following the camera asks for no frames of its own. */
  const followHeight = () => {
    const { height } = viewer.camera.positionCartographic;
    const nightAlpha = lampStrength(height);
    for (const slot of ['night', 'nightDetail'] as const) {
      const layer = placed.get(slot);
      if (layer) layer.nightAlpha = nightAlpha;
    }
    const outlines = placed.get('lines');
    if (outlines) outlines.alpha = outlineStrength(height);
  };
  const stopFollowing = scene.preRender.addEventListener(followHeight);

  const pictures = new Map<'day' | 'night', ImageBitmap>();
  const loading = new Set<string>();
  const askPicture = (name: 'day' | 'night') => {
    if (pictures.has(name) || loading.has(name) || unreachable.has(name)) return;
    loading.add(name);
    loadPicture(`${import.meta.env.BASE_URL}textures/earth-${name}.webp`)
      .then((picture) => {
        if (destroyed) picture.close();
        else pictures.set(name, picture);
      })
      .catch(() => {
        unreachable.add(name);
        console.warn(`The ${name} picture of the Earth failed to load.`);
      })
      .finally(() => {
        loading.delete(name);
        refresh();
      });
  };

  let worldAsked = false;
  const loadOutlines = () => {
    if (world || worldAsked) return;
    worldAsked = true;
    loadWorld()
      .then((loaded) => {
        world = loaded;
        refresh();
      })
      .catch(() => console.warn('Coastlines failed to load.'));
  };

  type Finish = (tile: ImageBitmap, x: number, y: number, level: number) => ImageData | Promise<ImageData>;

  /** Tiles from a public server, removed for good if the server cannot be reached. */
  const remote = (slot: Slot, provider: UrlTemplateImageryProvider, finish: Finish): ImageryProvider => {
    let failures = 0;
    const request = provider.requestImage.bind(provider);
    provider.requestImage = (...args) => {
      const image = request(...args);
      return image?.then((loaded) => {
        failures = 0;
        // Cesium uploads ImageData as readily as the element types it declares.
        return finish(loaded as ImageBitmap, args[0], args[1], args[2]) as unknown as ImageBitmap;
      });
    };
    provider.errorEvent.addEventListener(() => {
      failures += 1;
      if (failures < MAX_FAILURES || unreachable.has(slot)) return;
      unreachable.add(slot);
      if (unreachable.size === 1) console.info('A map server is out of reach; using the bundled imagery.');
      // Cesium is still handling the failed tile, so the layer goes once it has finished.
      setTimeout(() => {
        if (destroyed) return;
        drop(slot);
        requestRender();
      }, 0);
    });
    return provider;
  };

  const applyGlow = () => {
    if (destroyed || !current) return;
    const { settings, theme } = current;
    // Against the day theme's pale sky everything is above the threshold, so nothing can glow.
    const on = settings.glow && theme === 'night' && !glowSwitch(viewer).suppressed;
    if (on && !glow) glow = scene.postProcessStages.add(createGlowStage({ threshold: 0.7, strength: 0.7 })) as PostProcessStageComposite;
    if (glow) glow.enabled = on;
    requestRender();
  };
  glowSwitch(viewer).apply = applyGlow;

  const applyImagery = (settings: DisplaySettings, theme: Theme) => {
    const satellite = settings.globeStyle === 'satellite';
    const street = settings.globeStyle === 'street';
    const lit = settings.sunlight && satellite;
    // Without its picture the globe falls back to the drawn chart, which needs only the outlines.
    const chart = settings.globeStyle === 'chart' || unreachable.has('day');

    if (satellite || street) {
      askPicture('day');
      if (lit) askPicture('night');
    }
    loadOutlines();

    const day = pictures.get('day');
    const night = pictures.get('night');
    if (day) place('day', theme, () => new PictureTileProvider(day, dayGrade(theme), requestRender));
    if (night) place('night', 'night', () => new PictureTileProvider(night, lampGrade(LAMP_GAIN.night), requestRender));
    const detail = (slot: 'dayDetail' | 'nightDetail', key: string, finish: Finish) => {
      if (unreachable.has(slot)) return;
      place(
        slot,
        key,
        () => remote(slot, new UrlTemplateImageryProvider({ url: DETAIL[slot], maximumLevel: DETAIL_LEVEL }), finish),
        { minimumTerrainLevel: DETAIL_TERRAIN_LEVEL },
      );
    };
    if (satellite && day) {
      const grade = dayGrade(theme);
      detail('dayDetail', theme, (tile, x, _, level) => gradeTile(tile, grade, blankEast(x, level)));
      if (!unreachable.has('dayClose')) {
        place('dayClose', theme, () => {
          const { url, maximumLevel } = CLOSE;
          const infraredUrl = tileUrl(CLOSE.infrared);
          closeWork = new AbortController();
          const { signal } = closeWork;
          const seaOf = seaTiles(tileUrl(DETAIL.dayDetail), tileUrl(WATER_MAP), theme, signal);
          return remote('dayClose', new UrlTemplateImageryProvider({ url, maximumLevel }), async (tile, x, y, level) => {
            // Near the poles, where the map projection is stretched, a level the sea has too will do.
            const levels = Math.max(0, level - DETAIL_LEVEL);
            const sea = await seaOf(x >> levels, y >> levels, level - levels);
            const infrared = () => loadPatiently(infraredUrl(x, y, level), signal);
            return landsatTile(tile, infrared, sea, partOfAncestor(x, y, levels, sea?.colour.width ?? 0), theme);
          });
        }, { minimumTerrainLevel: CLOSE.terrainLevel });
      }
    }
    if (lit && night) {
      const grade = lampGrade(LAMP_GAIN.nightDetail);
      detail('nightDetail', 'night', (tile) => gradeTile(tile, grade));
    }
    if (street && !unreachable.has('street')) {
      const grade = streetGrade(theme);
      place('street', theme, () => (
        remote('street', new OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }), (tile) => gradeTile(tile, grade))
      ));
    }
    if (world) {
      const outlines = world;
      if (chart) {
        place('chart', `${theme} ${settings.borders}`, () => new VectorTileProvider({
          layers: chartLayers(outlines, theme, settings.borders),
          background: CHART_INK[theme].sea,
          onTile: requestRender,
        }));
      }
      if (settings.borders && !chart && !street) {
        place('lines', theme, () => new VectorTileProvider({
          layers: overlayLayers(outlines, theme),
          background: LINE_INK[theme].haze,
          onTile: requestRender,
        }));
      }
    }
    if (settings.graticule) {
      const ink = chart ? CHART_INK[theme] : LINE_INK[theme];
      place('graticule', `${theme} ${chart}`, () => {
        const { grid, circles } = graticule();
        return new VectorTileProvider({
          layers: [
            { kind: 'line', paths: grid, color: ink.grid, width: 1.3 },
            { kind: 'line', paths: circles, color: ink.circle, width: 1.6 },
          ],
          background: ink.grid.replace(/\/ [\d.]+\)/, '/ 0.008)'),
          onTile: requestRender,
        });
      });
    }

    toggle('day', !chart);
    toggle('dayDetail', satellite && !chart);
    toggle('dayClose', satellite && !chart);
    toggle('night', lit && !chart);
    toggle('nightDetail', lit && !chart);
    toggle('chart', chart);
    toggle('street', street);
    toggle('lines', settings.borders && !chart && !street);
    toggle('graticule', settings.graticule);

    // The air brightens what is under it; without it the picture is lifted to match.
    const lift = settings.atmosphere && satellite ? 1 : 1.5;
    for (const slot of ['day', 'dayDetail', 'dayClose'] as const) style(slot, { ...PLAIN, brightness: lift });
    for (const slot of ['night', 'nightDetail'] as const) style(slot, { ...PLAIN, brightness: LAMP_LIFT, dayAlpha: 0 });
    style('lines', lit ? LIT_OUTLINES : PLAIN);
    style('graticule', lit ? LIT_OVERLAY : PLAIN);
    followHeight();
    return { lit, chart };
  };

  const applyLight = (settings: DisplaySettings, theme: Theme, lit: boolean) => {
    globe.enableLighting = lit;
    globe.dynamicAtmosphereLighting = lit;
    globe.baseColor = Color.fromCssColorString(SEA[theme]);
    const uniforms = surface.uniforms as SurfaceUniforms;
    uniforms.light = lit ? 1 : 0;
    uniforms.shade = settings.sunlight && settings.globeStyle === 'chart' ? NIGHT_SHADE[theme] : CLEAR;
    if (lit) uniforms.rim = NIGHT_RIM;
    else uniforms.rim = settings.globeStyle === 'satellite' ? CLEAR : MAP_RIM[theme];
    if (lit && world && typeof uniforms.water === 'string') uniforms.water = waterMask(world) ?? uniforms.water;
  };

  let skyBox: SkyBox | undefined;
  let skyAsked = false;
  const askSky = () => {
    // The stars are twice the download of the aircraft and matter less, so they wait for the picture of the
    // Earth, whose arrival or failure brings this round again.
    if (skyAsked || loading.has('day')) return;
    skyAsked = true;
    const space = Color.fromCssColorString(SPACE.night).toBytes();
    loadSky((face) => buildModuleUrl(`Assets/Textures/SkyBox/tycho2t3_80_${face}.jpg`), [space[0], space[1], space[2]])
      .then((faces) => {
        if (destroyed) return;
        // Cesium uploads ImageData as readily as the element types it declares.
        skyBox = new SkyBox({ sources: faces as unknown as SkyBox['sources'] });
        refresh();
      })
      .catch(() => console.warn('The star map failed to load.'));
  };

  const applySky = (settings: DisplaySettings, theme: Theme, chart: boolean) => {
    const night = theme === 'night';
    scene.backgroundColor = Color.fromCssColorString(SPACE[theme]);
    const stars = settings.stars && night;
    if (stars) askSky();
    // Detached rather than hidden: the sky box's own switch does not reach what draws it.
    scene.skyBox = stars ? skyBox : undefined;
    if (scene.sun) scene.sun.show = settings.sunlight && night;
    // At this distance the Moon is a few grey pixels that read as a flaw in the picture.
    if (scene.moon) scene.moon.show = false;
    scene.fog.enabled = false;
    // Air over the ground would tint the flat colours of a drawn map.
    globe.showGroundAtmosphere = settings.atmosphere && settings.globeStyle === 'satellite' && !chart;
    // Reversed on purpose. The shader fades the ground to plain air at night by where the camera falls
    // between these, and this puts it beyond the end. Distances this large also keep Cesium from working
    // out the air per pixel, which leaves dark specks along the horizon.
    globe.nightFadeOutDistance = 1e9;
    globe.nightFadeInDistance = -1e12;
    globe.atmosphereLightIntensity = 6;
    globe.atmosphereHueShift = night ? 0.03 : 0;
    if (!skyAtmosphere) return;
    // The air beyond the edge darkens what is behind it, which would ring the globe on a pale sky.
    skyAtmosphere.show = settings.atmosphere && night;
    skyAtmosphere.atmosphereLightIntensity = 19;
    skyAtmosphere.atmosphereRayleighScaleHeight = 11_000;
    skyAtmosphere.atmosphereRayleighCoefficient = new Cartesian3(6.2e-6, 12.2e-6, 30e-6);
    skyAtmosphere.hueShift = 0.035;
  };

  const update = (settings: DisplaySettings, theme: Theme) => {
    const key = [
      theme, settings.globeStyle, settings.sunlight, settings.borders, settings.graticule, settings.atmosphere, settings.stars, settings.glow,
    ].join();
    if (key === appliedKey) return;
    appliedKey = key;
    current = { settings, theme };
    const { lit, chart } = applyImagery(settings, theme);
    applyLight(settings, theme, lit);
    applySky(settings, theme, chart);
    applyGlow();
    requestRender();
  };

  return {
    update,
    destroy() {
      destroyed = true;
      stopFollowing();
      glowSwitches.delete(viewer);
      for (const slot of SLOTS) drop(slot);
      for (const picture of pictures.values()) picture.close();
      scene.skyBox = skyBox;
      if (glow) scene.postProcessStages.remove(glow);
      globe.material = undefined;
      surface.destroy();
    },
  };
}
