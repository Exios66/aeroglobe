export type FlightStatus = 'scheduled' | 'active' | 'landed' | 'cancelled' | 'diverted';

export interface AircraftState {
  icao24: string;
  callsign: string | null;
  originCountry: string;
  longitude: number;
  latitude: number;
  baroAltitude: number | null;
  velocity: number | null;
  trueTrack: number | null;
  onGround: boolean;
  lastContact: number;
}

export interface FlightDetail {
  flightNumber: string;
  /** Empty when the operator is not in the reference data. */
  airline: string;
  airlineIata: string;
  /** Empty when the airport was not observed; the same goes for the city and the destination. */
  originIata: string;
  originCity: string;
  /** Origin airport ICAO, when known. */
  originIcao?: string;
  originCoordinates?: [number, number];
  /** IANA time-zone of the origin airport, when known. */
  originTz?: string;
  destinationIata: string;
  destinationCity: string;
  /** Destination airport ICAO, when known. */
  destinationIcao?: string;
  destinationCoordinates?: [number, number];
  /** IANA time-zone of the destination airport, when known. */
  destinationTz?: string;
  /** The airport beside an aircraft whose recording is too short to be a journey. */
  nearAirport?: { icao: string; iata: string | null; name: string; city: string };
  /** When the flight left; the first observation when the origin is unknown. */
  departureTime: string;
  /** When the flight arrived; the last observation when the destination is unknown. */
  arrivalTime: string;
  status: FlightStatus;
  aircraftType: string;
  registration: string;
  /** The flights-index record this detail was built from, for logbook linking / replay. */
  recordId?: string;
  routeCoordinates: [number, number][];
}

export interface Flight extends AircraftState {
  detail?: FlightDetail;
  /** Recorded positions only; altitude is meters, matching the live aircraft state. */
  track?: FlightTrackPoint[];
}

export interface FlightTrackPoint {
  longitude: number;
  latitude: number;
  altitude: number;
  timestamp: number;
  /** Reported ground speed, m/s. */
  speed?: number;
  /** Reported track over the ground, degrees. */
  heading?: number;
}

export interface FlightSearchResult {
  icao24: string;
  callsign: string | null;
  /** Operator name, or empty when unknown. */
  airline: string;
  flightNumber: string;
  /** "ORD → DEN", or empty when either end is unknown. */
  route: string;
  status: FlightStatus;
  /** Index record of a flight outside the loaded hour, so choosing it can go to its departure. */
  recordId?: string;
}
