import { DEG, EARTH_RADIUS_M } from './geodesy';

/**
 * International Standard Atmosphere up to 20 km: a troposphere that cools 6.5 K per kilometre,
 * then an isothermal layer above 11 km. It gives still-air values for a pressure altitude, not
 * the weather on the day.
 */
const T0 = 288.15;
const P0 = 101_325;
const LAPSE = 0.0065;
const TROPOPAUSE_M = 11_000;
const T_TROPOPAUSE = T0 - LAPSE * TROPOPAUSE_M;
const G = 9.80665;
const R_AIR = 287.05287;
const GAMMA = 1.4;

export interface AirData {
  temperatureK: number;
  pressurePa: number;
  densityKgM3: number;
  speedOfSoundMs: number;
}

export function standardAtmosphere(altitudeM: number): AirData {
  const h = Math.max(-500, Math.min(20_000, altitudeM));
  const temperatureK = h < TROPOPAUSE_M ? T0 - LAPSE * h : T_TROPOPAUSE;
  const pTropopause = P0 * (T_TROPOPAUSE / T0) ** (G / (LAPSE * R_AIR));
  const pressurePa = h < TROPOPAUSE_M
    ? P0 * (temperatureK / T0) ** (G / (LAPSE * R_AIR))
    : pTropopause * Math.exp((-G * (h - TROPOPAUSE_M)) / (R_AIR * T_TROPOPAUSE));
  return {
    temperatureK,
    pressurePa,
    densityKgM3: pressurePa / (R_AIR * temperatureK),
    speedOfSoundMs: Math.sqrt(GAMMA * R_AIR * temperatureK),
  };
}

/** Ground speed over the local speed of sound. It equals the flight Mach number only in still air. */
export function groundMach(groundSpeedMs: number, altitudeM: number): number {
  return groundSpeedMs / standardAtmosphere(altitudeM).speedOfSoundMs;
}

/** How far below level the true horizon sits when seen from a height, in degrees. */
export function horizonDipDegrees(heightM: number): number {
  return Math.acos(EARTH_RADIUS_M / (EARTH_RADIUS_M + Math.max(0, heightM))) / DEG;
}

/** Distance along the ground to the horizon seen from a height, in metres. */
export function horizonDistanceM(heightM: number): number {
  return horizonDipDegrees(heightM) * DEG * EARTH_RADIUS_M;
}
