import { Cartesian2, JulianDate, ScreenSpaceEventHandler, ScreenSpaceEventType, ClockRange, type Viewer } from 'cesium';
import { useEffect, useMemo, useRef, useState } from 'react';
import { startOver } from '../components/timeline/startOver';
import { createAirportLayer } from '../globe/airportLayer';
import { createCameraDirector, type CameraDirector } from '../globe/cameraDirector';
import { createEnvironment } from '../globe/environment';
import { createFleetLayer } from '../globe/fleetLayer';
import { useGlobeApi, type GlobeApi } from '../globe/globeApi';
import { createLogbookArcs } from '../globe/logbookArcs';
import { createQualityGovernor } from '../globe/quality';
import { createSelectionLayer } from '../globe/selectionLayer';
import { createTzLayer } from '../globe/tzLayer';
import { useLogbookStore } from '../logbook/logbookStore';
import type { EvaluateOptions } from '../sim/fleet';
import { PROJECTION_HORIZON_S, timeWindow } from '../sim/timeWindow';
import { useCatalogStore, useFlightStore, useSettingsStore, useUiStore, type TrailLength } from '../store';
import { useCurrentLeg } from './useCurrentLeg';
import { useReducedMotion } from './useMediaQuery';
import { useTheme } from './useTheme';
import { useTraffic } from './useTraffic';

/** Seconds of flight behind each aircraft. */
const TAIL_SECONDS: Record<TrailLength, number> = { off: 0, short: 150, long: 600 };

/** How often the clock is published to React while playing. The globe itself updates every frame. */
const PUBLISH_MS = 250;
/** How often the aircraft under a moving pointer is looked up. */
const HOVER_MS = 60;

function createScene(viewer: Viewer) {
  const locate = (icao24: string) => {
    const { fleet, flights } = useFlightStore.getState();
    const { settings } = useSettingsStore.getState();
    const seconds = JulianDate.toDate(viewer.clock.currentTime).getTime() / 1000;
    const sample = fleet?.sample(icao24, seconds, { project: settings.projectMotion, horizonS: PROJECTION_HORIZON_S });
    if (sample) return sample;
    const flight = flights.get(icao24);
    return flight
      ? { longitude: flight.longitude, latitude: flight.latitude, altitudeM: flight.baroAltitude ?? 0, headingDeg: flight.trueTrack ?? 0 }
      : null;
  };
  return {
    environment: createEnvironment(viewer),
    quality: createQualityGovernor(viewer, (stats) => {
      if (useSettingsStore.getState().settings.showFps) useUiStore.getState().setRenderStats(stats);
    }),
    airports: createAirportLayer(viewer),
    zones: createTzLayer(viewer, (hover) => useUiStore.getState().setTzHover(hover)),
    logbook: createLogbookArcs(viewer),
    selection: createSelectionLayer(viewer),
    fleet: createFleetLayer(viewer),
    director: createCameraDirector(viewer, locate),
  };
}

type Scene = ReturnType<typeof createScene>;

/** The camera as the interface sees it. Asking for another view ends following an aircraft. */
function asGlobeApi(director: CameraDirector): GlobeApi {
  const leaving = <A extends unknown[]>(move: (...args: A) => void) => (...args: A) => {
    useUiStore.getState().setFollowMode('free');
    move(...args);
  };
  return {
    ...director,
    flyTo: leaving(director.flyTo),
    flyOver: leaving(director.flyOver),
    viewRoute: leaving(director.viewRoute),
    home: leaving(director.home),
  };
}

/**
 * Connects the stores to the globe. The scene modules own all drawing; this hook decides what
 * they show and when. The Cesium clock is the only clock: the interface asks for a time through
 * `uiStore.seek`, and the clock reports back through `playbackTime`.
 */
export function useGlobe(viewer: Viewer | null) {
  const [scene, setScene] = useState<Scene | null>(null);
  const flights = useFlightStore((state) => state.flights);
  const fleet = useFlightStore((state) => state.fleet);
  const selectedId = useFlightStore((state) => state.selectedFlightId);
  const traffic = useTraffic();
  const settings = useSettingsStore((state) => state.settings);
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const airports = useCatalogStore((state) => state.airports);
  const drawer = useUiStore((state) => state.drawer);
  const playing = useUiStore((state) => state.playbackPlaying);
  const speed = useUiStore((state) => state.playbackSpeed);
  const seekRequest = useUiStore((state) => state.seekRequest);
  const followMode = useUiStore((state) => state.followMode);
  const tzOverlayOpen = useUiStore((state) => state.tzOverlayOpen);
  const nextHour = useUiStore((state) => (state.loadedHour != null && (state.dayHours[state.loadedHour + 1] ?? 0) > 0
    ? state.loadedHour + 1
    : null));
  const hourEnd = useUiStore((state) => (state.loadedHour != null && state.dayHours.filter((count) => count > 0).length > 1
    ? state.loadedHour + 1
    : null));
  const logbookEntries = useLogbookStore((state) => state.entries);

  const loaded = selectedId ? flights.get(selectedId) ?? null : null;
  const selected = useCurrentLeg(loaded);
  const range = useMemo(
    () => timeWindow(fleet, settings.projectMotion, nextHour, hourEnd),
    [fleet, settings.projectMotion, nextHour, hourEnd],
  );
  const options = useRef<EvaluateOptions>({ project: true, horizonS: PROJECTION_HORIZON_S, tailS: 0 });
  /** Set whenever something other than the clock changes what the next frame must show. */
  const dirty = useRef(true);

  useEffect(() => {
    if (!viewer) return undefined;
    const created = createScene(viewer);
    setScene(created);
    useGlobeApi.getState().setApi(asGlobeApi(created.director));
    return () => {
      useGlobeApi.getState().setApi(null);
      setScene(null);
      if (!viewer.isDestroyed()) for (const part of Object.values(created)) part.destroy();
    };
  }, [viewer]);

  // Look.
  useEffect(() => {
    if (!scene) return;
    scene.environment.update(settings, theme);
    scene.quality.setMode(settings.quality);
    scene.airports.setShown(settings.airports);
    scene.airports.setTheme(theme);
    scene.zones.setTheme(theme);
    scene.logbook.setTheme(theme);
    scene.fleet.setStyle({
      palette: settings.altitudePalette,
      scale: settings.aircraftScale,
      trails: settings.trails !== 'off',
      labels: settings.labels,
      theme,
      sunlit: settings.sunlight && settings.globeStyle === 'satellite',
    });
    scene.director.setAutoRotate(settings.autoRotate && !reducedMotion);
    scene.director.setReducedMotion(reducedMotion);
    options.current = {
      project: settings.projectMotion,
      horizonS: PROJECTION_HORIZON_S,
      tailS: TAIL_SECONDS[settings.trails],
    };
    if (!settings.showFps) useUiStore.getState().setRenderStats(null);
    dirty.current = true;
    viewer?.scene.requestRender();
  }, [scene, settings, theme, reducedMotion, viewer]);

  // Traffic.
  const mask = useMemo(() => {
    if (!fleet || traffic.flights.length === traffic.total) return null;
    const next = new Uint8Array(fleet.count);
    for (const flight of traffic.flights) {
      const slot = fleet.slotOf(flight.icao24);
      if (slot >= 0) next[slot] = 1;
    }
    return next;
  }, [fleet, traffic]);

  useEffect(() => {
    if (!scene) return;
    scene.fleet.setFleet(fleet);
    scene.fleet.setVisible(mask);
    scene.fleet.setSelected(selectedId);
    dirty.current = true;
    viewer?.scene.requestRender();
  }, [scene, fleet, mask, selectedId, viewer]);

  useEffect(() => {
    scene?.airports.setAirports(airports);
  }, [scene, airports]);

  // Where the next hour's file takes over, a projected path would contradict it.
  const projects = range !== null && range.end > range.recordedEnd;
  useEffect(() => {
    scene?.selection.show(selected, fleet, { palette: settings.altitudePalette, theme, project: projects });
    viewer?.scene.requestRender();
  }, [scene, selected, fleet, settings.altitudePalette, projects, theme, viewer]);

  useEffect(() => {
    if (!scene) return;
    const coordinates = (icao: string): [number, number] | undefined => {
      const row = airports.get(icao);
      return row ? [row[6], row[5]] : undefined;
    };
    scene.logbook.show(drawer === 'logbook' ? logbookEntries : [], coordinates);
    viewer?.scene.requestRender();
  }, [scene, drawer, logbookEntries, airports, viewer]);

  const origin = selected?.detail?.originCoordinates;
  const destination = selected?.detail?.destinationCoordinates;
  useEffect(() => {
    if (!scene) return undefined;
    let cancelled = false;
    void scene.zones.show(tzOverlayOpen, origin, destination).then((crossings) => {
      if (!cancelled) useUiStore.getState().setRouteTzCrossings(crossings || null);
    });
    return () => {
      cancelled = true;
    };
  }, [scene, tzOverlayOpen, origin, destination]);

  // Camera.
  const selectedLoaded = loaded !== null;
  useEffect(() => {
    if (scene && selectedId && selectedLoaded) scene.director.flyToFlight(selectedId);
    if (!selectedId) useUiStore.getState().setFollowMode('free');
  }, [scene, selectedId, selectedLoaded]);

  useEffect(() => {
    scene?.director.setFollow(followMode, selectedId && fleet ? fleet.slotOf(selectedId) : -1);
  }, [scene, followMode, selectedId, fleet]);

  // Clock.
  useEffect(() => {
    useUiStore.getState().setTimeWindow(range);
    if (!viewer || !range) return;
    const { clock } = viewer;
    clock.startTime = JulianDate.fromDate(new Date(range.start));
    clock.stopTime = JulianDate.fromDate(new Date(range.end));
    clock.clockRange = ClockRange.CLAMPED;
    const now = useUiStore.getState().playbackTime?.getTime();
    // Keep the time across refreshes of the same recording; otherwise open on the last observation
    // when the interest lies ahead of it, or on the first when the recording itself is the story.
    const opening = range.end > range.recordedEnd ? range.recordedEnd : range.start;
    const target = now != null && now >= range.start && now <= range.end ? now : opening;
    clock.currentTime = JulianDate.fromDate(new Date(target));
    if (target !== now) useUiStore.getState().setPlaybackTime(new Date(target));
    dirty.current = true;
    viewer.scene.requestRender();
  }, [range, viewer]);

  useEffect(() => {
    if (!viewer || !seekRequest) return;
    // The time may have been meant for another hour, or for data that did not load.
    const { timeWindow: playable, playbackTime, setPlaybackTime } = useUiStore.getState();
    const time = playable ? Math.min(playable.end, Math.max(playable.start, seekRequest.time)) : seekRequest.time;
    viewer.clock.currentTime = JulianDate.fromDate(new Date(time));
    if (playbackTime?.getTime() !== time) setPlaybackTime(new Date(time));
    viewer.scene.requestRender();
  }, [seekRequest, viewer]);

  useEffect(() => {
    if (!viewer) return;
    const { clock } = viewer;
    const pausing = clock.shouldAnimate && !playing;
    clock.multiplier = speed;
    clock.shouldAnimate = playing && range !== null;
    // The clock has run on since it was last published; a still globe must match what is said of it.
    if (pausing) useUiStore.getState().setPlaybackTime(JulianDate.toDate(clock.currentTime));
    viewer.scene.requestRender();
  }, [playing, speed, range, viewer]);

  useEffect(() => {
    if (!viewer) return undefined;
    let published = 0;
    return viewer.clock.onTick.addEventListener(() => {
      const ui = useUiStore.getState();
      if (!ui.playbackPlaying || !viewer.clock.shouldAnimate) return;
      const complete = JulianDate.greaterThanOrEquals(viewer.clock.currentTime, viewer.clock.stopTime);
      if (Date.now() - published >= PUBLISH_MS || complete) {
        published = Date.now();
        ui.setPlaybackTime(JulianDate.toDate(viewer.clock.currentTime));
      }
      if (!complete) return;
      if (nextHour !== null) {
        // The next hour's file opens at the instant this one ended.
        ui.setSelectedHour(nextHour);
        ui.setPendingSeek({ time: JulianDate.toDate(viewer.clock.stopTime), playing: true });
      } else if (useSettingsStore.getState().settings.loop) {
        startOver();
      } else {
        ui.setPlaybackPlaying(false);
      }
    });
  }, [viewer, nextHour]);

  useEffect(() => {
    if (!viewer || !scene) return undefined;
    let shown = NaN;
    return viewer.scene.preUpdate.addEventListener(() => {
      const { fleet: current } = useFlightStore.getState();
      const seconds = JulianDate.toDate(viewer.clock.currentTime).getTime() / 1000;
      const moved = seconds !== shown || dirty.current;
      if (!current || !moved) {
        scene.director.update(null);
        return;
      }
      shown = seconds;
      dirty.current = false;
      const state = current.evaluate(seconds, options.current);
      scene.fleet.update(state);
      scene.director.update(state);
    });
  }, [viewer, scene]);

  // Pointer.
  useEffect(() => {
    if (!viewer || !scene) return undefined;
    const { canvas } = viewer.scene;
    const handler = new ScreenSpaceEventHandler(canvas);
    let hovered: string | null = null;
    let lastHover = 0;
    handler.setInputAction((event: { position: Cartesian2 }) => {
      const hit = scene.fleet.pick(event.position);
      if (hit) useFlightStore.getState().selectFlight(hit);
    }, ScreenSpaceEventType.LEFT_CLICK);
    const hover = (hit: string | null) => {
      if (hit === hovered) return;
      hovered = hit;
      canvas.style.cursor = hit ? 'pointer' : '';
      scene.fleet.setHovered(hit);
      viewer.scene.requestRender();
    };
    const onMove = (event: PointerEvent) => {
      // A finger has no hover: it would leave whatever it last passed over marked.
      if (event.pointerType === 'touch' || performance.now() - lastHover < HOVER_MS) return;
      lastHover = performance.now();
      hover(scene.fleet.pick(new Cartesian2(event.offsetX, event.offsetY)));
    };
    const onLeave = () => hover(null);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    return () => {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      handler.destroy();
    };
  }, [viewer, scene]);
}
