# Architecture

AeroGlobe has two halves that meet at a folder of static files. A Node pipeline turns raw position reports into small JSON files. A browser app loads those files, works out where every aircraft is at the time on the clock, and draws the result.

```mermaid
flowchart LR
  A[adsb.lol daily archive] --> P
  B[OpenSky snapshot] --> P
  C[Simulated day] --> P
  P["pipeline/<br/>normalize, simplify,<br/>segment, chunk"] --> D[("static JSON<br/>catalog, tracks, flights")]
  D --> S["src/services<br/>load and decode"]
  S --> M["src/sim<br/>motion model"]
  M --> G["src/globe<br/>instanced WebGL"]
  S --> U["src/components<br/>search, filters, flight card"]
```

## The path of a recording

1. `pipeline/sources/` reads one day from a source and gives every report the same shape.
2. `pipeline/build.ts` simplifies each track, splits it into flights, and writes hourly files under a size limit. It builds the whole result in a separate folder and swaps it in only when every file is written.
3. `data/catalog.json` lists the days and hours. The browser loads it first, and everything else follows from it.

The stages and commands are in the [pipeline guide](../pipeline/README.md). The types both halves share are in [`shared/dataFormat.ts`](../shared/dataFormat.ts), and the compact encodings are in [`shared/trackCodec.ts`](../shared/trackCodec.ts) and [`shared/flightIndex.ts`](../shared/flightIndex.ts).

## The path of a frame

1. `src/hooks/useGlobe.ts` owns the frame loop and connects the stores to the scene.
2. `src/sim/fleet.ts` evaluates every aircraft at the time on the clock: position, altitude, heading, bank, and whether that state is recorded or projected.
3. `src/globe/fleet/layout.ts` decides how large each aircraft is, and whether it is a point of light or an airframe.
4. `src/globe/fleet/renderer.ts` sends one instanced draw per kind of aircraft.

Picking uses the same sizes that were drawn, so what looks clickable is clickable. When the clock is paused and nothing changes, no frame is drawn.

## The motion model

| Part | Rule |
| --- | --- |
| Between reports | Cubic Hermite curves through the reported positions, each curve's direction set by the positions around it. Reported speed and heading are blended separately |
| Out of range | Silent for over 10 minutes, but far enough on to have flown there: drawn along the way, fainter. Otherwise it leaves the globe 90 seconds after its last report and is back 90 seconds before the next one |
| Bank angle | From the curve's sideways acceleration, up to 30° |
| After the last report | A great circle. The turn rate fades over 10 seconds and the climb rate over 4 minutes |
| Limits | One hour and a ceiling of 13,100 m. A descent from higher up ends at 450 m |
| Landing | Aircraft already low and not climbing carry on along their approach, and are shown for at most 90 seconds after their last report |
| Not projected | Aircraft too slow to be flying, or silent for more than 90 seconds when the recording ends |

Projected traffic fades with time. That fade is a fixed schedule, not a measured error. What has been measured is in the [evaluation](evaluation.md).

## Decisions

| Choice | Reason | Cost |
| --- | --- | --- |
| Recorded files instead of a live API | No server to run, pay for or keep alive, and every visitor sees the same thing | The traffic is not live |
| Custom instanced WebGL instead of Cesium entities | One object per aircraft was too slow to animate more than 10,000 of them | It relies on undocumented Cesium classes, so the version is pinned |
| Reported speed and heading instead of values taken from positions | Times are whole seconds, which makes a computed speed noisy over short gaps | A wrong report is drawn as reported |
| Projection that is labeled everywhere | A recording ends while thousands of aircraft are in the air. Without it they would all stop | The interface has to explain two kinds of motion |
| Bundled imagery, coastlines, time zones and fonts | The globe works without a map server or a key | A larger first download |

## Where things are

| Folder | What it holds | Start with |
| --- | --- | --- |
| `src/sim/` | Motion, Sun position, atmosphere. No drawing and no React | `fleet.ts` |
| `src/globe/` | The Cesium scene: light, cameras, layers, shaders | `fleet/layout.ts` |
| `src/services/` | Loading and decoding the static files | `staticData.ts` |
| `src/store/`, `src/hooks/` | State, and the code that connects it to the globe | `hooks/useGlobe.ts` |
| `src/search/`, `src/logbook/` | Search, filters and counts; the personal logbook | `search/traffic.ts` |
| `src/components/` | The interface, one folder per panel | `layout/Shell.tsx` |
| `pipeline/` | Raw reports to static files | `build.ts` |
| `shared/` | Formats used by the pipeline and the app | `dataFormat.ts` |
| `server/` | Optional Express API for current traffic during development | `app.ts` |
| `scripts/` | Build preparation, checks and the projection evaluation | `evaluate-projection.ts` |
| `tests/` | Tests, grouped by the part they cover | `unit/sim.test.ts` |

The design notes behind these choices are [the globe and its motion](design/globe-and-motion.md) and [recorded data and file formats](design/historical-data.md).
