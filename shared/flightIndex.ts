import type { AirportEnd, FlightRecord } from './dataFormat';

/**
 * `flights/<date>.json`: the flights of a day as columns, a third of the size of one object per flight, and half once
 * compressed. A day of the world has 168,000. Neighbours in a column resemble each other, so aircraft come in order of address
 * and their legs in order of time.
 */
export interface FlightIndex {
  v: 2;
  /** `YYYY-MM-DD` in UTC. */
  date: string;
  /** One value per aircraft: address, registration, type and how many of the legs below are its own. */
  aircraft: [icao24: string[], r: (string | null)[], ty: (string | null)[], legs: number[]];
  /**
   * One value per leg. `n` is its number in its aircraft's day, times are seconds from `t0`, `conf` is an index into
   * CONFIDENCE, and `hours` has bit `h` set for each hour the leg was seen in.
   */
  legs: {
    n: number[];
    cs: (string | null)[];
    /** Whether the callsign starts with the code of the airline. */
    al: (0 | 1)[];
    dep: (string | null)[];
    depT: number[];
    depConf: number[];
    arr: (string | null)[];
    /** Seconds after departure. */
    arrT: number[];
    arrConf: number[];
    km: number[];
    maxAltFt: number[];
    hours: number[];
  };
}

const CONFIDENCE: AirportEnd['conf'][] = ['ground', 'inferred', 'unknown'];
const startOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;

/** Packs records whose ids are `<date>/<icao24>/<n>`, as `segmentFlights` makes them. */
export function encodeFlights(date: string, records: FlightRecord[]): FlightIndex {
  const t0 = startOf(date);
  const numberOf = (record: FlightRecord) => Number(record.id.slice(record.id.lastIndexOf('/') + 1));
  const sorted = [...records].sort((a, b) => (a.icao24 < b.icao24 ? -1 : a.icao24 > b.icao24 ? 1 : numberOf(a) - numberOf(b)));
  const index: FlightIndex = {
    v: 2,
    date,
    aircraft: [[], [], [], []],
    legs: { n: [], cs: [], al: [], dep: [], depT: [], depConf: [], arr: [], arrT: [], arrConf: [], km: [], maxAltFt: [], hours: [] },
  };
  const { aircraft: [icao24, r, ty, count], legs } = index;
  for (const record of sorted) {
    if (record.id !== `${date}/${record.icao24}/${numberOf(record)}`) throw new Error(`unexpected flight id '${record.id}'`);
    if (icao24.at(-1) === record.icao24) count[count.length - 1]++;
    else {
      icao24.push(record.icao24);
      r.push(record.r);
      ty.push(record.ty);
      count.push(1);
    }
    legs.n.push(numberOf(record));
    legs.cs.push(record.cs);
    legs.al.push(record.al === null ? 0 : 1);
    legs.dep.push(record.dep.ap);
    legs.depT.push(record.dep.t - t0);
    legs.depConf.push(CONFIDENCE.indexOf(record.dep.conf));
    legs.arr.push(record.arr.ap);
    legs.arrT.push(record.arr.t - record.dep.t);
    legs.arrConf.push(CONFIDENCE.indexOf(record.arr.conf));
    legs.km.push(record.km);
    legs.maxAltFt.push(record.maxAltFt);
    legs.hours.push(record.hours.reduce((bits, hour) => bits | (1 << hour), 0));
  }
  return index;
}

/** The records of an index, in the order they took off. */
export function decodeFlights({ date, aircraft, legs }: FlightIndex): FlightRecord[] {
  const t0 = startOf(date);
  const records: FlightRecord[] = [];
  let i = 0;
  aircraft[0].forEach((icao24, a) => {
    for (const end = i + aircraft[3][a]; i < end; i++) {
      const cs = legs.cs[i];
      const departed = t0 + legs.depT[i];
      const hours: number[] = [];
      for (let h = 0; h < 24; h++) if (legs.hours[i] & (1 << h)) hours.push(h);
      records.push({
        id: `${date}/${icao24}/${legs.n[i]}`,
        icao24,
        cs,
        r: aircraft[1][a],
        ty: aircraft[2][a],
        al: legs.al[i] && cs ? cs.slice(0, 3) : null,
        dep: { ap: legs.dep[i], t: departed, conf: CONFIDENCE[legs.depConf[i]] },
        arr: { ap: legs.arr[i], t: departed + legs.arrT[i], conf: CONFIDENCE[legs.arrConf[i]] },
        km: legs.km[i],
        maxAltFt: legs.maxAltFt[i],
        hours,
      });
    }
  });
  return records.sort((a, b) => a.dep.t - b.dep.t || (a.id < b.id ? -1 : 1));
}
