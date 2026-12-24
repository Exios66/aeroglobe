import {
  BillboardCollection, Cartesian2, Cartesian3, Color, NearFarScalar, PointPrimitiveCollection, VerticalOrigin, type Viewer,
} from 'cesium';
import { HIDDEN, PROJECTED, type Fleet } from '../sim/fleet';
import { toNormal } from '../sim/geodesy';
import { SILENCE_LIMIT_S, stretchesOf } from '../sim/silence';
import { PROJECTION_HORIZON_S } from '../sim/timeWindow';
import { fleetRgb, type AltitudePalette } from '../theme/altitude';
import type { Theme } from '../hooks/useTheme';
import type { Flight } from '../types/flight';
import { greatCirclePoints, metersToFeet } from '../utils/geo';
import { pointAt } from './cameraPath';
import { claimAirports, createLines, createWall, GLOBE_INK, ringImage, textImage, whenFontReady } from './globeLines';
import { textBoardOf, type PinnedText } from './textBoard';

export interface SelectionOptions {
  palette: AltitudePalette;
  theme: Theme;
  /** Draw where dead reckoning carries the aircraft after its last observation. */
  project: boolean;
}

/** The selected aircraft's recorded path, projected path and route between known airports. */
export interface SelectionLayer {
  show(flight: Flight | null, fleet: Fleet | null, options: SelectionOptions): void;
  destroy(): void;
}

export interface PathPoint {
  time: number;
  longitude: number;
  latitude: number;
  altitudeM: number;
}

/** Enough for a point every 20 s over a six-hour flight. */
const MAX_PATH_POINTS = 1200;
/** A crossing is a plain great circle. */
const CROSSING_POINTS = 60;
/** Between observations the path is sampled this often, in seconds. */
const FINE_STEP_S = 6;
const PROJECTED_STEP_S = 30;
const TICK_S = 15 * 60;
/** Time marks fade out between these distances. */
const TICK_FADE_M = [2_600_000, 4_500_000] as const;
/** Soft edge around the lettering of an image made by `textImage`. */
const TEXT_HALO_PX = 3;
/** From lower than this the time ticks line up along the horizon, one behind another. */
const TICKS_FROM_HEIGHT_M = 60_000;

const TEXT = "11px B612, 'Segoe UI', sans-serif";
const TEXT_STRONG = "bold 14px B612, 'Segoe UI', sans-serif";

/**
 * The recorded path exactly as the aircraft flies it, from its first observation to its last. It is in pieces, to
 * tell apart where it was recorded and where it crossed out of range, and has a gap where nothing is known of it.
 */
export function recordedPaths(fleet: Fleet, flight: Flight, limit = MAX_PATH_POINTS): { path: PathPoint[]; crossing: boolean }[] {
  const track = (flight.track ?? []).filter((point) => Number.isFinite(point.timestamp));
  return stretchesOf(track)
    .map(({ points, crossing }) => {
      const share = crossing ? CROSSING_POINTS : Math.ceil((limit * points.length) / track.length);
      return { path: stretchPath(fleet, flight, points.map((point) => point.timestamp), share), crossing };
    })
    .filter(({ path }) => path.length > 1);
}

function stretchPath(fleet: Fleet, flight: Flight, observed: number[], limit: number): PathPoint[] {
  if (observed.length < 2) return [];
  const start = Math.min(...observed);
  const end = Math.max(...observed);
  if (end <= start) return [];
  const step = Math.max(FINE_STEP_S, (end - start) / Math.max(1, limit - 1));
  // Keep each observation while there is room, so the line passes through every recorded point.
  const times = new Set<number>([start, end]);
  const steps = Math.floor((end - start) / step);
  if (observed.length + steps + 1 <= limit) observed.forEach((time) => times.add(time));
  for (let i = 1; i <= steps; i++) times.add(Math.min(end, start + i * step));
  return samplesAt(fleet, flight, [...times].sort((a, b) => a - b), false);
}

/** The path past the last observation, every 30 s until the projection ends or the aircraft would have landed. */
export function projectedPath(fleet: Fleet, flight: Flight): PathPoint[] {
  const last = (flight.track ?? []).reduce((latest, point) => Math.max(latest, point.timestamp), -Infinity);
  const from = Number.isFinite(last) ? last : flight.lastContact;
  if (!Number.isFinite(from)) return [];
  const times: number[] = [];
  // The hour runs from the end of the recording, which this aircraft may have fallen silent before.
  for (let after = 0; after <= PROJECTION_HORIZON_S + SILENCE_LIMIT_S; after += PROJECTED_STEP_S) times.push(from + after);
  const path = samplesAt(fleet, flight, times, true);
  // Parked aircraft are carried forward in place: there is no path to draw.
  const [first] = path;
  const moves = path.some((point) => Math.abs(point.longitude - first.longitude) + Math.abs(point.latitude - first.latitude) > 1e-4);
  return moves ? path : [];
}

function samplesAt(fleet: Fleet, flight: Flight, times: number[], project: boolean): PathPoint[] {
  const path: PathPoint[] = [];
  for (const time of times) {
    const sample = fleet.sample(flight.icao24, time, { project, horizonS: PROJECTION_HORIZON_S });
    if (!sample || sample.source === HIDDEN || (project && path.length > 0 && sample.source !== PROJECTED)) break;
    path.push({ time, longitude: sample.longitude, latitude: sample.latitude, altitudeM: Math.max(0, sample.altitudeM) });
  }
  return path;
}

const positionOf = (point: PathPoint, height = point.altitudeM) => pointAt(toNormal(point.longitude, point.latitude), height);

export function createSelectionLayer(viewer: Viewer): SelectionLayer {
  const { primitives } = viewer.scene;
  const drawn: object[] = [];
  const board = textBoardOf(viewer);
  /** Parts that show only from high enough up, and the text among them. */
  let ticks: { show: boolean }[] = [];
  let tickTexts: PinnedText[] = [];
  let routeCodes: PinnedText[] = [];
  let ticksShown = true;
  let shownKey: unknown[] = [];
  let last: Parameters<SelectionLayer['show']> | null = null;
  let textReady = false;
  let destroyed = false;

  const clear = () => {
    for (const part of drawn.splice(0)) primitives.remove(part);
    ticks = [];
    board.pinned = [];
    claimAirports(viewer, new Set());
  };

  const pin = () => {
    for (const part of ticks) part.show = ticksShown;
    board.pinned = ticksShown ? [...routeCodes, ...tickTexts] : routeCodes;
  };

  /** The same colour the aircraft itself has at that height. */
  const altitudeColorIn = (palette: AltitudePalette, theme: Theme) => (point: PathPoint, alpha: number) => {
    const [r, g, b] = fleetRgb(metersToFeet(point.altitudeM), palette, theme);
    return new Color(r, g, b, alpha);
  };

  const build = (flight: Flight, fleet: Fleet, { palette, theme, project }: SelectionOptions) => {
    const parts: (object | null)[] = [];
    const timed: { show: boolean }[] = [];
    const codes: PinnedText[] = [];
    const timeTexts: PinnedText[] = [];
    const altitudeColor = altitudeColorIn(palette, theme);
    const ink = GLOBE_INK[theme];
    const line = Color.fromCssColorString(ink.line);

    const label = (
      labels: BillboardCollection, position: Cartesian3, content: string, strong: boolean, offsetY: number, reachM = Infinity,
    ): PinnedText => {
      const image = textImage(content, { font: strong ? TEXT_STRONG : TEXT, color: ink.text, halo: ink.halo });
      const billboard = labels.add({
        position, image, scale: 0.5, verticalOrigin: VerticalOrigin.BOTTOM, pixelOffset: new Cartesian2(0, offsetY),
      });
      return {
        billboard,
        width: image.width / 2 - TEXT_HALO_PX * 2,
        height: image.height / 2 - TEXT_HALO_PX * 2,
        gap: TEXT_HALO_PX - offsetY,
        reachM,
      };
    };

    const origin = flight.detail?.originCoordinates;
    const destination = flight.detail?.destinationCoordinates;
    if (origin && destination) {
      const route = greatCirclePoints(origin, destination, 160).map(([lon, lat]) => pointAt(toNormal(lon, lat), 0));
      parts.push(createLines([{ positions: route, colors: line.withAlpha(theme === 'day' ? 0.6 : 0.42), width: 1.2 }], 'solid'));
      const rings = new BillboardCollection();
      const image = ringImage(ink.line, ink.halo);
      for (const [place, code] of [[origin, flight.detail?.originIata], [destination, flight.detail?.destinationIata]] as const) {
        const position = pointAt(toNormal(...place), 0);
        rings.add({ position, image, scale: 0.5 });
        if (code && textReady) codes.push(label(rings, position, code, true, -9));
      }
      parts.push(rings);
    }

    const paths = recordedPaths(fleet, flight);
    for (const { path: recorded, crossing } of paths) {
      const top = recorded.map((point) => positionOf(point));
      const ground = recorded.map((point) => positionOf(point, 0));
      parts.push(createWall(recorded.map((point, i) => ({
        top: top[i],
        ground: ground[i],
        color: altitudeColor(point, 1),
        minutes: (point.time - paths[0].path[0].time) / 60,
        altitudeFt: metersToFeet(point.altitudeM),
      })), (theme === 'day' ? 1 : 0.85) * (crossing ? 0.35 : 1)));
      parts.push(createLines([{ positions: ground, colors: line.withAlpha(0.2), width: 1 }], 'solid'));
      parts.push(crossing
        ? createLines([{ positions: top, colors: recorded.map((point) => altitudeColor(point, 0.75)), width: 2.4 }], 'dashed', 0.6, ink.halo)
        : createLines([{ positions: top, colors: recorded.map((point) => altitudeColor(point, 1)), width: 3 }], 'solid', 1.2, ink.halo));
    }

    const projected = project ? projectedPath(fleet, flight) : [];
    if (projected.length > 1) {
      const start = projected[0].time;
      const strength = (point: PathPoint) => 1 - 0.65 * ((point.time - start) / PROJECTION_HORIZON_S);
      parts.push(createLines([{
        positions: projected.map((point) => positionOf(point)),
        colors: projected.map((point) => altitudeColor(point, strength(point))),
        width: 2.4,
      }], 'dashed', 0.6, ink.halo));

      const quarters = projected.filter((point) => point.time > start && (point.time - start) % TICK_S === 0);
      const drops = quarters.map((point) => {
        const color = altitudeColor(point, strength(point) * 0.7);
        return { positions: [positionOf(point), positionOf(point, 0)], colors: [color, color.withAlpha(0.05)], width: 1 };
      });
      parts.push(createLines(drops, 'solid'));
      const dots = new PointPrimitiveCollection();
      const times = new BillboardCollection();
      for (const point of quarters) {
        const position = positionOf(point);
        dots.add({
          position,
          pixelSize: 5,
          color: altitudeColor(point, Math.min(1, strength(point) + 0.25)),
          outlineColor: Color.fromCssColorString(ink.halo).withAlpha(0.7),
          outlineWidth: 1.5,
        });
        if (textReady) {
          const text = label(times, position, `+${Math.round((point.time - start) / 60)} min`, false, -5, TICK_FADE_M[1]);
          text.billboard.translucencyByDistance = new NearFarScalar(TICK_FADE_M[0], 1, TICK_FADE_M[1], 0);
          timeTexts.push(text);
        }
      }
      parts.push(dots, times);
      timed.push(dots, times);
    }
    return { parts: parts.filter((part): part is object => part !== null), timed, codes, timeTexts };
  };

  const show: SelectionLayer['show'] = (flight, fleet, options) => {
    last = [flight, fleet, options];
    const detail = flight?.detail;
    const key = flight && fleet
      ? [
        flight.icao24, flight.track, fleet, options.palette, options.theme, options.project, textReady,
        ...(detail?.originCoordinates ?? [null]), ...(detail?.destinationCoordinates ?? [null]), detail?.originIata, detail?.destinationIata,
      ]
      : [];
    if (key.length === shownKey.length && key.every((value, i) => value === shownKey[i])) return;
    shownKey = key;
    const next = flight && fleet ? build(flight, fleet, options) : { parts: [], timed: [], codes: [], timeTexts: [] };
    clear();
    for (const part of next.parts) {
      primitives.add(part);
      drawn.push(part);
    }
    ticks = next.timed;
    tickTexts = next.timeTexts;
    routeCodes = next.codes;
    pin();
    if (detail?.originCoordinates && detail.destinationCoordinates) {
      claimAirports(viewer, new Set([detail.originIata, detail.destinationIata]));
    }
    viewer.scene.requestRender();
  };

  const removeListener = viewer.scene.preRender.addEventListener(() => {
    if (!ticks.length) return;
    const show = viewer.camera.positionCartographic.height > TICKS_FROM_HEIGHT_M;
    if (show === ticksShown) return;
    ticksShown = show;
    pin();
  });

  whenFontReady([TEXT, TEXT_STRONG], () => {
    if (destroyed) return;
    textReady = true;
    if (last) show(...last);
  });

  return {
    show,
    destroy() {
      destroyed = true;
      last = null;
      removeListener();
      if (!viewer.isDestroyed()) clear();
    },
  };
}
