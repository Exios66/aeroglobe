import type { CameraView } from '../../globe/globeApi';
import { NORTH_ATLANTIC, terminatorLongitude, type SkyInsights } from '../../sim/insights';
import type { AltitudePalette } from '../../theme/altitude';
import type { ClockSetting, Units } from '../../store/settingsStore';
import type { Flight } from '../../types/flight';
import type { SourceKind } from '../layout/describePicture';
import { formatClockWithZone } from '../timeline/clock';

export interface TourStop {
  id: 'light' | 'atlantic' | 'busiest' | 'flight' | 'time' | 'finish';
  title: string;
  body: string;
  /** Where the camera goes; null shows the whole globe. */
  view: CameraView | null;
  /** An aircraft to select and follow instead. */
  flight?: string;
}

interface TourContext {
  kind: SourceKind;
  clock: ClockSetting;
  units: Units;
  palette: AltitudePalette;
  /** Whether the globe is lit by the Sun, so that the day and night line can be seen. */
  sunlight: boolean;
  /** Whether the clock can run past the last observation. */
  projects: boolean;
  recordedEnd: number;
}

const count = (value: number) => value.toLocaleString('en-GB');
const LIGHT_LATITUDE = 28;
/** Fewer than this over a whole ocean says more about the receivers than about the traffic. */
const SPARSE = 60;

const length = (metres: number, units: Units) => (
  units === 'metric' ? `${count(Math.round(metres))} m` : `${count(Math.round((metres * 3.28084) / 100) * 100)} ft`
);
const speed = (ms: number, units: Units) => {
  const kmh = `${count(Math.round(ms * 3.6))} km/h`;
  return units === 'metric' ? kmh : `${count(Math.round(ms * 1.94384))} kt (${kmh})`;
};

function flightStop(insights: SkyInsights, { units, kind }: TourContext): TourStop | null {
  // An airline in daylight makes the better picture, so it is followed before a faster aircraft in the dark.
  const { daylit } = insights;
  const flight: Flight | null = daylit?.flight ?? insights.fastest ?? insights.highest;
  if (!flight) return null;
  const name = flight.callsign?.trim() || flight.icao24.toUpperCase();
  const was = kind === 'live' ? 'is' : 'was';
  const altitude = length(flight.baroAltitude ?? 0, units);
  const groundSpeed = speed(flight.velocity ?? 0, units);
  if (!daylit && flight !== insights.fastest) {
    return {
      id: 'flight',
      title: `The highest aircraft, ${name}`,
      body: `${name} ${was} at ${altitude}, doing ${groundSpeed} over the ground. The camera is following it.`,
      view: null,
      flight: flight.icao24,
    };
  }
  const rank = flight === insights.fastest ? 'The fastest aircraft'
    : daylit?.fastest ? 'The fastest aircraft in daylight' : 'A fast flight in daylight';
  const wind = (flight.velocity ?? 0) > 285
    ? 'Ground speed includes the wind, and only a strong tailwind makes an airliner this quick.'
    : 'Ground speed includes the wind.';
  return {
    id: 'flight',
    title: `${rank}, ${name}`,
    body: `${daylit ? `This ${daylit.operator} flight` : name} ${was} doing ${groundSpeed} over the ground at ${altitude}. ${wind} The camera is following it.`,
    view: null,
    flight: flight.icao24,
  };
}

/** The guided views, with counts from the loaded data. Stops with nothing to show are left out. */
export function tourStops(insights: SkyInsights, context: TourContext): TourStop[] {
  const { kind, clock, sunlight, projects, recordedEnd, palette } = context;
  const { light, northAtlantic, northAtlanticUnheard, busiest, time } = insights;
  const at = formatClockWithZone(time, clock);
  const live = kind === 'live';
  const simulated = kind === 'simulated';
  const dataName = { live: 'data', recording: 'recording', simulated: 'sample', unknown: 'recording' }[kind];
  const stops: (TourStop | null)[] = [];

  stops.push({
    id: 'light',
    title: `Day and night at ${at}`,
    body: `${count(light.day)} aircraft ${live ? 'are' : 'were'} in daylight and ${count(light.night)} in the dark, with ${count(light.twilight)} in the twilight between. `
      + (sunlight
        ? 'The globe is lit from where the Sun really stood. High up, sunset comes later than on the ground, and the count allows for that.'
        : 'Turn on sunlight in Display to see the line between them.'),
    view: { longitude: terminatorLongitude(LIGHT_LATITUDE, time, 'dusk') ?? 0, latitude: LIGHT_LATITUDE, height: 13_000_000 },
  });

  if (northAtlantic > 0 && !simulated) {
    stops.push({
      id: 'atlantic',
      title: northAtlantic < SPARSE ? 'The gap over the North Atlantic' : 'Crossing the North Atlantic',
      body: northAtlantic < SPARSE
        ? `Only ${count(northAtlantic)} aircraft ${live ? 'show' : 'showed'} between Ireland and Newfoundland, on one of the busiest ocean crossings there is. The receivers behind this data stand on land, so aircraft drop out of sight a few hundred kilometres offshore.`
        : `${count(northAtlantic)} aircraft ${live ? 'are' : 'were'} between Ireland and Newfoundland, on one of the busiest ocean crossings there is.${northAtlanticUnheard === 0 ? '' : ' The fainter ones were out of range, and are drawn on the way from their last report to the next.'}`,
      view: {
        longitude: (NORTH_ATLANTIC.west + NORTH_ATLANTIC.east) / 2,
        latitude: (NORTH_ATLANTIC.south + NORTH_ATLANTIC.north) / 2,
        height: 5_200_000,
      },
    });
  }

  if (busiest && busiest.count > 1) {
    stops.push({
      id: 'busiest',
      title: busiest.city ? `The busiest sky, near ${busiest.city}` : 'The busiest sky',
      body: `${count(busiest.count)} aircraft ${live ? 'are' : 'were'} within 300 km of this point, the densest traffic in the ${dataName}. Color shows altitude: ${palette === 'dusk' ? 'amber is low, blue' : 'blue is low, yellow'} is cruising height.`,
      view: { longitude: busiest.longitude, latitude: busiest.latitude, height: 1_100_000 },
    });
  }

  stops.push(flightStop(insights, context));

  stops.push({
    id: 'time',
    title: projects ? `What is ${simulated ? 'simulated' : 'recorded'}, and what is projected` : `Move through the ${dataName}`,
    body: projects
      ? `The solid part of the time track below ${simulated ? 'comes from the generated sample' : 'was observed'}, up to ${formatClockWithZone(recordedEnd, clock, true)}. After that, aircraft are carried along their last heading and speed. The hatched band widens as those positions become less certain.`
      : `Everything on the time track below was ${simulated ? 'generated for this sample day' : 'recorded'}. Drag the marker to any moment, or change how fast the clock runs.`,
    view: null,
  });

  stops.push({
    id: 'finish',
    title: 'The rest is yours',
    body: 'Any aircraft on the globe can be selected and followed. Search finds a flight, an airline or an airport, and Display changes how the globe looks.',
    view: null,
  });
  return stops.filter((stop): stop is TourStop => stop !== null);
}
