import { create } from 'zustand';
import type { TimeWindow } from '../sim/timeWindow';
import { DEFAULT_PLAYBACK_SPEED, type PlaybackSpeed } from '../utils/playback';

/** The panel beside the rail (a sheet on phones). Only one is open at a time. */
export type DrawerId = 'traffic' | 'filters' | 'display' | 'logbook' | 'about';

/** `free` leaves the camera alone; the others keep it on the selected aircraft. */
export type FollowMode = 'free' | 'orbit' | 'chase';

/** How far behind now a jump must go to count as one into the past. */
const HISTORICAL_AFTER_MS = 2 * 60_000;

interface UiStoreState {
  drawer: DrawerId | null;
  setDrawer: (value: DrawerId | null) => void;
  toggleDrawer: (value: DrawerId) => void;
  /** There is no globe, so nothing can move the clock forward or show a guided view. */
  globeFailed: boolean;
  setGlobeFailed: () => void;
  /** The opening title over the globe; false once the visitor starts exploring. */
  introOpen: boolean;
  setIntroOpen: (value: boolean) => void;
  /** Index of the current guided view, or null when no tour is running. */
  tourStep: number | null;
  setTourStep: (value: number | null) => void;
  playbackTime: Date | null;
  setPlaybackTime: (value: Date | null) => void;
  /**
   * A clock jump asked for by the UI, as opposed to the clock reporting its own progress. It is
   * `past` if it went well behind the present, for which the API is asked for past traffic.
   */
  seekRequest: { time: number; past: boolean } | null;
  /** Moves the clock, in Unix milliseconds. */
  seek: (time: number) => void;
  timeWindow: TimeWindow | null;
  setTimeWindow: (value: TimeWindow | null) => void;
  followMode: FollowMode;
  setFollowMode: (value: FollowMode) => void;
  playbackPlaying: boolean;
  /** Stays off without a globe, whose frames drive the clock. */
  setPlaybackPlaying: (value: boolean) => void;
  playbackSpeed: PlaybackSpeed;
  /** Sets playback speed in recorded seconds per real second. */
  setPlaybackSpeed: (value: PlaybackSpeed) => void;
  dataDays: { date: string; source: string; attribution?: string }[];
  setDataDays: (value: { date: string; source: string; attribution?: string }[]) => void;
  dayHours: number[];
  setDayHours: (value: number[]) => void;
  loadedHour: number | null;
  setLoadedHour: (value: number | null) => void;
  selectedHour: number | null;
  setSelectedHour: (value: number | null) => void;
  selectedDataDay: string | null;
  setSelectedDataDay: (value: string | null) => void;
  /** A time that data loading should seek to once the target hour is loaded (see seekToFlight). */
  pendingSeek: { time: Date; playing: boolean } | null;
  setPendingSeek: (value: { time: Date; playing: boolean } | null) => void;
  tzOverlayOpen: boolean;
  setTzOverlayOpen: (value: boolean) => void;
  tzHover: { tzid: string; local: string } | null;
  setTzHover: (value: { tzid: string; local: string } | null) => void;
  routeTzCrossings: number | null;
  setRouteTzCrossings: (value: number | null) => void;
  /** Frames per second and the quality tier in use, while the readout is on. */
  renderStats: { fps: number; tier: 'high' | 'balanced' | 'low' } | null;
  setRenderStats: (value: { fps: number; tier: 'high' | 'balanced' | 'low' } | null) => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  drawer: null,
  setDrawer: (drawer) => set({ drawer }),
  toggleDrawer: (drawer) => set((state) => ({ drawer: state.drawer === drawer ? null : drawer })),
  globeFailed: false,
  // The title would cover the message that explains the missing globe.
  setGlobeFailed: () => set({ globeFailed: true, introOpen: false, tourStep: null, playbackPlaying: false }),
  introOpen: true,
  setIntroOpen: (introOpen) => set({ introOpen }),
  tourStep: null,
  setTourStep: (tourStep) => set(tourStep === null ? { tourStep } : { tourStep, introOpen: false, drawer: null }),
  playbackTime: null,
  setPlaybackTime: (playbackTime) => set({ playbackTime }),
  seekRequest: null,
  seek: (time) => set({ seekRequest: { time, past: Date.now() - time > HISTORICAL_AFTER_MS }, playbackTime: new Date(time) }),
  timeWindow: null,
  setTimeWindow: (timeWindow) => set({ timeWindow }),
  followMode: 'free',
  setFollowMode: (followMode) => set({ followMode }),
  playbackPlaying: false,
  setPlaybackPlaying: (playing) => set((state) => ({ playbackPlaying: playing && !state.globeFailed })),
  playbackSpeed: DEFAULT_PLAYBACK_SPEED,
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  dataDays: [],
  setDataDays: (dataDays) => set({ dataDays }),
  dayHours: [],
  setDayHours: (dayHours) => set({ dayHours }),
  loadedHour: null,
  setLoadedHour: (loadedHour) => set({ loadedHour }),
  selectedHour: null,
  setSelectedHour: (selectedHour) => set({ selectedHour, playbackPlaying: false }),
  selectedDataDay: null,
  // The clock keeps the time of the day on the globe until the new one has loaded.
  setSelectedDataDay: (selectedDataDay) => set({
    selectedDataDay,
    selectedHour: null,
    playbackPlaying: false,
    pendingSeek: null,
  }),
  pendingSeek: null,
  setPendingSeek: (pendingSeek) => set({ pendingSeek }),
  tzOverlayOpen: false,
  setTzOverlayOpen: (tzOverlayOpen) => set({ tzOverlayOpen, tzHover: null, routeTzCrossings: null }),
  tzHover: null,
  setTzHover: (tzHover) => set({ tzHover }),
  routeTzCrossings: null,
  setRouteTzCrossings: (routeTzCrossings) => set({ routeTzCrossings }),
  renderStats: null,
  setRenderStats: (renderStats) => set({ renderStats }),
}));
