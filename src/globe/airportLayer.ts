import {
  BillboardCollection, BlendOption, Cartesian2, Cartesian3, Color, DistanceDisplayCondition, HorizontalOrigin, NearFarScalar,
  type Billboard, type Viewer,
} from 'cesium';
import type { AirportRow } from '../services/staticData';
import { EARTH_RADIUS_M, toNormal, type Vec3 } from '../sim/geodesy';
import type { Theme } from '../hooks/useTheme';
import { pointAt } from './cameraPath';
import { placeBox } from './fleet/declutter';
import { behindHorizon, createView, depthOf, pastHorizonPlane, updateView, windowX, windowY } from './fleet/projection';
import { claimedAirports, GLOBE_INK, textImage, whenFontReady } from './globeLines';
import { textBoardOf } from './textBoard';

/** Airport marks and IATA codes, thinned by zoom so the busiest fields appear first. */
export interface AirportLayer {
  setAirports(airports: Map<string, AirportRow>): void;
  setShown(shown: boolean): void;
  setTheme(theme: Theme): void;
  destroy(): void;
}

const codes = (list: string) => new Set(list.split(' '));

/**
 * Well-known passenger and cargo airports on every inhabited continent. The airport table carries
 * no traffic figures, so these lists stand in for them at the wider zooms.
 */
const MAJOR_IATA = codes(
  'ATL DFW DEN ORD LAX JFK SFO SEA MIA CLT PHX IAH BOS YYZ YVR YUL MEX CUN PTY ANC MEM '
  + 'GRU BOG LIM SCL EZE GIG BSB '
  + 'LHR CDG AMS FRA IST MAD BCN FCO MUC DUB CPH OSL ARN HEL VIE ZRH LIS ATH WAW KEF SVO '
  + 'DXB DOH AUH JED RUH TLV CAI ADD NBO JNB CPT LOS CMN ALG ACC '
  + 'DEL BOM BLR MAA CCU CMB DAC KHI PEK PVG CAN SZX CTU HKG TPE HND KIX ICN CTS '
  + 'SIN BKK KUL CGK MNL SGN HAN SYD MEL BNE PER AKL HNL ALA TAS',
);
const REGIONAL_IATA = codes(
  'EWR LGA PHL IAD DCA BWI DTW MSP MCO TPA FLL MSY AUS SAT HOU STL MCI BNA CLE PIT CVG IND SDF RDU SLC LAS SAN PDX SMF '
  + 'ABQ OKC OMA BOI YYC YEG YWG YOW YHZ GDL MTY TIJ HAV SJU SDQ SJO GUA MDE CTG UIO GYE CUZ LPB VVI ASU MVD COR '
  + 'POA CWB CNF SSA REC FOR BEL MAO CCS '
  + 'LGW STN MAN EDI GLA BHX BRS BFS ORY LYS MRS NCE TLS BOD NTE BRU LUX DUS CGN HAM BER STR LEJ GVA BSL MXP LIN VCE NAP BLQ '
  + 'PMO CTA AGP PMI VLC SVQ BIO LPA TFS OPO FAO BLL GOT BGO TRD TOS KRK GDN PRG BUD OTP SOF BEG ZAG SKG HER TLL RIX VNO LED '
  + 'SAW ESB ADB AYT BEY AMM KWI BAH MCT SHJ MED GYD TBS EVN TUN RBA RAK DKR ABJ ABV KAN DLA LAD LUN HRE EBB DAR KGL MRU TNR DUR '
  + 'HYD COK AMD LKO LHE ISB KTM MLE XIY WUH KMG CKG NKG HGH TAO XMN DLC SHE HRB URC TSN KHH NRT NGO FUK OKA CJU PUS '
  + 'RGN PNH DAD CNX HKT PEN BKI DPS SUB CEB DVO POM ADL CBR OOL CNS DRW CHC WLG NAN PPT GUM',
);

/** 0 for major airports, then 1 to 3 as they fill in between. */
export type Prominence = 0 | 1 | 2 | 3;

/** Seen from no farther than this, in metres, by prominence. */
const REVEAL_M: Record<Prominence, number> = { 0: 6_000_000, 1: 3_400_000, 2: 2_000_000, 3: 900_000 };
/** An airport joins a level when none already in it, or above it, is this near. */
const SPACING_M = { 1: 420_000, 2: 150_000 } as const;

/**
 * Orders airports by likely importance: the built-in lists first, then the rest thinned by distance
 * so that every region is represented. Within a level, fields named "International" go first,
 * and those without an IATA code always come last. This is a reading order, not a traffic ranking.
 */
export function rankAirports(rows: AirportRow[]): { row: AirportRow; prominence: Prominence }[] {
  const interest = ([, iata, name]: AirportRow) => (iata ? 2 : 0) + (/\binternational\b/i.test(name) ? 1 : 0);
  const placed: Vec3[] = [];
  const ranked: { row: AirportRow; prominence: Prominence }[] = [];
  let waiting: { row: AirportRow; normal: Vec3 }[] = [];
  for (const row of rows) {
    if (!Number.isFinite(row[5]) || !Number.isFinite(row[6])) continue;
    const normal = toNormal(row[6], row[5]);
    const listed = MAJOR_IATA.has(row[1] ?? '') ? 0 : REGIONAL_IATA.has(row[1] ?? '') ? 1 : null;
    if (listed !== null) {
      ranked.push({ row, prominence: listed });
      placed.push(normal);
    } else {
      waiting.push({ row, normal });
    }
  }
  waiting.sort((a, b) => interest(b.row) - interest(a.row) || a.row[0].localeCompare(b.row[0]));
  for (const level of [1, 2] as const) {
    const near = Math.cos(SPACING_M[level] / EARTH_RADIUS_M);
    waiting = waiting.filter((item) => {
      const [x, y, z] = item.normal;
      if (!item.row[1] || placed.some((other) => other[0] * x + other[1] * y + other[2] * z > near)) return true;
      placed.push(item.normal);
      ranked.push({ row: item.row, prominence: level });
      return false;
    });
  }
  for (const { row } of waiting) ranked.push({ row, prominence: 3 });
  return ranked.sort((a, b) => a.prominence - b.prominence);
}

const MAX_LABELS = 70;
const FONT = "11px B612, 'Segoe UI', sans-serif";
const CHARACTER_PX = 8;
const LINE_PX = 15;
/** The choice of codes settles at this pace while the camera moves; the codes themselves stay put. */
const CHOOSE_MS = 180;
const MARK_PX = 13;
/** Quieter than callsigns. */
const CODE_INK: Record<Theme, string> = { night: '#b3bee8', day: '#33407f' };
const OPACITY: Record<Theme, number> = { night: 0.62, day: 0.72 };

/** A ring crossed by a runway, over a soft halo of the background colour. Drawn at twice its size. */
function markImage(color: string, halo: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MARK_PX * 2;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const stroke = (style: string, width: number, alpha: number) => {
    context.strokeStyle = style;
    context.lineWidth = width;
    context.globalAlpha = alpha;
    context.lineCap = 'round';
    context.beginPath();
    context.arc(MARK_PX, MARK_PX, 6.6, 0, Math.PI * 2);
    context.moveTo(MARK_PX - 9, MARK_PX + 9);
    context.lineTo(MARK_PX + 9, MARK_PX - 9);
    context.stroke();
  };
  stroke(halo, 5, 0.5);
  stroke(color, 2.2, 1);
  return canvas;
}

interface Placed {
  code: string;
  position: Cartesian3;
  reveal: number;
}

export function createAirportLayer(viewer: Viewer): AirportLayer {
  const { scene, camera, canvas } = viewer;
  const view = createView();
  const board = textBoardOf(viewer);
  const { boxes } = board;
  let boardVersion = -1;
  let theme: Theme = 'night';
  let shown = true;
  let rows: Map<string, AirportRow> | null = null;
  let airports: Placed[] = [];
  let marks: BillboardCollection | null = null;
  let claimed = claimedAirports(viewer);
  let fontReady = false;
  let destroyed = false;
  let stale = true;
  let chosenAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const labels = scene.primitives.add(new BillboardCollection({ blendOption: BlendOption.TRANSLUCENT }), 0) as BillboardCollection;
  const pool: Billboard[] = [];
  /** Which airport each pooled label names, or -1. */
  const naming: number[] = [];

  const nameLabel = (label: Billboard, code: string) => {
    // The id lets the texture atlas reuse a code already drawn in this theme.
    label.setImage(`${theme} ${code}`, () => textImage(code, { font: FONT, color: CODE_INK[theme], halo: GLOBE_INK[theme].halo }));
  };

  const drawMarks = () => {
    if (marks) scene.primitives.remove(marks);
    marks = null;
    if (!airports.length) return;
    const ink = GLOBE_INK[theme];
    const image = markImage(ink.line, ink.halo);
    const next = new BillboardCollection({ blendOption: BlendOption.TRANSLUCENT });
    for (const { code, position, reveal } of airports) {
      next.add({
        position,
        show: !claimed.has(code),
        image,
        scale: 0.5,
        color: Color.WHITE.withAlpha(OPACITY[theme]),
        // Smaller from afar and fading in, so a new level arrives without a jump.
        scaleByDistance: new NearFarScalar(reveal * 0.12, 1.1, reveal, 0.72),
        translucencyByDistance: new NearFarScalar(reveal * 0.82, 1, reveal, 0),
        distanceDisplayCondition: new DistanceDisplayCondition(0, reveal),
      });
    }
    next.show = shown;
    // First in the scene, so aircraft are drawn over it.
    marks = scene.primitives.add(next, 0) as BillboardCollection;
  };

  const hideLabels = () => {
    pool.forEach((label, i) => {
      label.show = false;
      naming[i] = -1;
    });
  };

  /** Whether the Earth's edge would slice through a code here. The place is given relative to the camera. */
  const cutByHorizon = (dx: number, dy: number, dz: number, depth: number, widthPx: number): boolean => {
    const metresPerPixel = depth / view.pixelsPerMetre;
    const down = (LINE_PX / 2) * metresPerPixel;
    const across = widthPx * metresPerPixel;
    const { upWC: up, rightWC: right } = camera;
    const x = dx - up.x * down;
    const y = dy - up.y * down;
    const z = dz - up.z * down;
    return pastHorizonPlane(view, x, y, z) || pastHorizonPlane(view, x + right.x * across, y + right.y * across, z + right.z * across);
  };

  /** Names the most prominent airports on screen that have room for their codes among the aircraft's names. */
  const chooseLabels = () => {
    boxes.count = board.taken;
    let used = 0;
    for (let i = 0; i < airports.length && used < MAX_LABELS; i++) {
      const { code, position, reveal } = airports[i];
      const dx = position.x - view.x;
      const dy = position.y - view.y;
      const dz = position.z - view.z;
      // Codes wait until the mark has faded in.
      if (!code || claimed.has(code) || dx * dx + dy * dy + dz * dz > (reveal * 0.86) ** 2 || behindHorizon(view, dx, dy, dz)) continue;
      const depth = depthOf(view, dx, dy, dz);
      if (depth <= 0) continue;
      const x = windowX(view, dx, dy, dz, depth);
      const y = windowY(view, dx, dy, dz, depth);
      if (x < 0 || y < 0 || x > view.width || y > view.height) continue;
      const width = code.length * CHARACTER_PX;
      if (cutByHorizon(dx, dy, dz, depth, width)) continue;
      if (!placeBox(boxes, x - 8, y - LINE_PX / 2, 18 + width, LINE_PX)) continue;
      let label = pool[used];
      if (!label) {
        label = labels.add({
          position,
          scale: 0.5,
          horizontalOrigin: HorizontalOrigin.LEFT,
          pixelOffset: new Cartesian2(5, 0),
        });
        pool.push(label);
      }
      if (naming[used] !== i) {
        label.position = position;
        nameLabel(label, code);
        naming[used] = i;
      }
      label.show = true;
      used++;
    }
    for (let i = used; i < pool.length; i++) {
      pool[i].show = false;
      naming[i] = -1;
    }
  };

  const removeListener = scene.preRender.addEventListener(() => {
    if (!shown || !airports.length) return;
    if (claimed !== claimedAirports(viewer)) {
      claimed = claimedAirports(viewer);
      airports.forEach(({ code }, i) => {
        if (marks) marks.get(i).show = !claimed.has(code);
      });
      stale = true;
    }
    if (!fontReady) return;
    if (updateView(view, camera.positionWC, camera.viewMatrix as unknown as ArrayLike<number>,
      camera.frustum.projectionMatrix as unknown as ArrayLike<number>, canvas.clientWidth, canvas.clientHeight)) stale = true;
    if (boardVersion !== board.version) stale = true;
    if (!stale) return;
    const wait = chosenAt + CHOOSE_MS - performance.now();
    if (wait > 0) {
      // The last frame of a move may fall inside the pause; make sure one more follows it.
      timer ??= setTimeout(() => {
        timer = undefined;
        if (!destroyed) scene.requestRender();
      }, wait);
      return;
    }
    stale = false;
    boardVersion = board.version;
    chosenAt = performance.now();
    chooseLabels();
  });

  whenFontReady([FONT], () => {
    if (destroyed) return;
    fontReady = true;
    scene.requestRender();
  });

  return {
    setAirports(next) {
      if (next === rows) return;
      rows = next;
      airports = rankAirports([...next.values()]).map(({ row, prominence }) => ({
        code: row[1] ?? '',
        position: pointAt(toNormal(row[6], row[5]), 0),
        reveal: REVEAL_M[prominence],
      }));
      hideLabels();
      drawMarks();
      stale = true;
      scene.requestRender();
    },
    setShown(next) {
      if (next === shown) return;
      shown = next;
      labels.show = shown;
      if (marks) marks.show = shown;
      stale = true;
      scene.requestRender();
    },
    setTheme(next) {
      if (next === theme) return;
      theme = next;
      hideLabels();
      stale = true;
      drawMarks();
      scene.requestRender();
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      removeListener();
      if (viewer.isDestroyed()) return;
      scene.primitives.remove(labels);
      if (marks) scene.primitives.remove(marks);
    },
  };
}
