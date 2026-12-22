/** Airports in the simulated day, by ICAO code, with a relative share of traffic from 1 to 10. */
export const HUBS: Readonly<Record<string, number>> = {
  // North America
  KATL: 10, KORD: 9, KDFW: 9, KDEN: 8, KLAX: 9, KJFK: 8, KSFO: 7, KSEA: 6, KMIA: 6, KIAH: 6, KBOS: 6,
  KCLT: 5, KPHX: 5, KLAS: 5, KMCO: 5, KMSP: 5, KDTW: 5, KIAD: 4, KSLC: 4, CYYZ: 7, CYVR: 5, CYUL: 4,
  CYYC: 3, PANC: 3, PHNL: 4,
  // Central and South America
  MMMX: 6, MMUN: 4, MMGL: 2, MPTO: 4, TJSJ: 2, MDPC: 2, SKBO: 5, SPJC: 4, SCEL: 4, SAEZ: 4, SBGR: 7,
  SBGL: 4, SBBR: 4, SBRF: 3, SEQM: 2,
  // Europe
  EGLL: 10, LFPG: 9, EHAM: 8, EDDF: 9, EDDM: 6, LEMD: 7, LEBL: 6, LIRF: 5, LIMC: 4, LSZH: 4, LOWW: 4,
  EKCH: 4, ENGM: 3, ESSA: 3, EFHK: 3, EIDW: 4, LPPT: 4, LGAV: 4, EPWA: 3, LHBP: 2, LROP: 2, EGCC: 3,
  BIKF: 2, LTFM: 9, GCLP: 2,
  // Middle East and Central Asia
  OMDB: 9, OTHH: 7, OMAA: 5, OERK: 5, OEJN: 5, LLBG: 3, OKKK: 3, OJAI: 2, UBBB: 2, UAAA: 2,
  // Africa
  HECA: 5, HAAB: 4, HKJK: 4, FAOR: 5, FACT: 3, DNMM: 4, GMMN: 4, DAAG: 3, DGAA: 2, GOBD: 2, FNLU: 2,
  HTDA: 2, DIAP: 2, FIMP: 2,
  // South Asia
  VIDP: 9, VABB: 7, VOBL: 5, VOMM: 4, VECC: 3, VOHS: 4, OPKC: 3, VGHS: 3, VCBI: 3, VNKT: 2, VRMM: 2,
  // East and South-East Asia
  ZBAA: 8, ZSPD: 8, ZGGG: 8, ZGSZ: 6, ZUTF: 5, ZLXY: 3, ZPPP: 4, VHHH: 8, RCTP: 6, RJTT: 9, RJAA: 5,
  RJBB: 4, RJFF: 3, RJCC: 3, RKSI: 8, WSSS: 9, WMKK: 6, VTBS: 7, VTSP: 2, VVTS: 5, VVNB: 4, RPLL: 5,
  WIII: 6, WADD: 3, WBKK: 2,
  // Oceania
  YSSY: 7, YMML: 6, YBBN: 4, YPPH: 3, NZAA: 4, NZCH: 2, NFFN: 2, NTAA: 1, PGUM: 1,
};

/** What an aircraft type can do, rounded from published figures. */
export interface AircraftType {
  /** ICAO type designator. */
  code: string;
  /** ADS-B emitter category. */
  category: string;
  cruiseMach: number;
  ceilingFt: number;
  /** Climb rate just after take-off; it falls off towards the ceiling. */
  climbFpm: number;
  /** Indicated airspeeds, in knots. */
  climbKt: number;
  approachKt: number;
  minKm: number;
  maxKm: number;
}

export interface FleetClass {
  airframes: number;
  /** Distance, in kilometres, that this class flies most often. */
  typicalKm: number;
  /** Spread of distances around the typical one, as a natural-log standard deviation. */
  spread: number;
  /** Airports with a smaller share of traffic than this are not served. */
  minHub: number;
  /** Shortest and longest turnaround, in minutes. */
  turnaround: [number, number];
  /** Local solar hours between which it departs. */
  hours: [number, number];
  types: AircraftType[];
}

export const FLEET: readonly FleetClass[] = [
  {
    airframes: 50, typicalKm: 620, spread: 0.3, minHub: 1, turnaround: [30, 60], hours: [5.7, 21.5],
    types: [
      { code: 'AT76', category: 'A3', cruiseMach: 0.44, ceilingFt: 25000, climbFpm: 1500, climbKt: 175, approachKt: 113, minKm: 400, maxKm: 1300 },
      { code: 'DH8D', category: 'A3', cruiseMach: 0.55, ceilingFt: 25000, climbFpm: 1900, climbKt: 210, approachKt: 121, minKm: 400, maxKm: 1700 },
    ],
  },
  {
    airframes: 315, typicalKm: 1350, spread: 0.55, minHub: 1, turnaround: [40, 85], hours: [5.7, 22.6],
    types: [
      { code: 'E190', category: 'A3', cruiseMach: 0.77, ceilingFt: 39000, climbFpm: 2500, climbKt: 285, approachKt: 129, minKm: 400, maxKm: 3600 },
      { code: 'A320', category: 'A3', cruiseMach: 0.78, ceilingFt: 39000, climbFpm: 2400, climbKt: 290, approachKt: 134, minKm: 400, maxKm: 5200 },
      { code: 'A20N', category: 'A3', cruiseMach: 0.78, ceilingFt: 39000, climbFpm: 2500, climbKt: 290, approachKt: 134, minKm: 400, maxKm: 5900 },
      { code: 'B738', category: 'A3', cruiseMach: 0.785, ceilingFt: 41000, climbFpm: 2500, climbKt: 290, approachKt: 141, minKm: 400, maxKm: 5300 },
      { code: 'A21N', category: 'A3', cruiseMach: 0.78, ceilingFt: 39000, climbFpm: 2300, climbKt: 300, approachKt: 141, minKm: 500, maxKm: 6800 },
      { code: 'B38M', category: 'A3', cruiseMach: 0.79, ceilingFt: 41000, climbFpm: 2500, climbKt: 290, approachKt: 144, minKm: 400, maxKm: 6200 },
    ],
  },
  {
    airframes: 170, typicalKm: 7600, spread: 0.45, minHub: 3, turnaround: [85, 200], hours: [7.5, 24.5],
    types: [
      { code: 'A333', category: 'A5', cruiseMach: 0.82, ceilingFt: 40000, climbFpm: 2100, climbKt: 300, approachKt: 138, minKm: 1500, maxKm: 10500 },
      { code: 'B789', category: 'A5', cruiseMach: 0.85, ceilingFt: 43000, climbFpm: 2400, climbKt: 310, approachKt: 144, minKm: 1800, maxKm: 13500 },
      { code: 'A359', category: 'A5', cruiseMach: 0.85, ceilingFt: 43000, climbFpm: 2300, climbKt: 310, approachKt: 140, minKm: 1800, maxKm: 14500 },
      { code: 'B77W', category: 'A5', cruiseMach: 0.84, ceilingFt: 41000, climbFpm: 2200, climbKt: 315, approachKt: 149, minKm: 2000, maxKm: 13200 },
      { code: 'A388', category: 'A5', cruiseMach: 0.85, ceilingFt: 43000, climbFpm: 1900, climbKt: 315, approachKt: 138, minKm: 4500, maxKm: 14200 },
    ],
  },
];
