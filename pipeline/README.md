# Data pipeline

Turns one day of raw aircraft position reports into the static files the globe loads. `build.ts` runs the stages in this order.

| Stage | File | What it does |
| --- | --- | --- |
| Reference data | `ref.ts` | Airports from OurAirports, airlines from OpenFlights |
| Read | `sources/` | Reads OpenSky, adsb.lol or simulated traffic |
| Normalize | `normalize.ts` | One record shape, with impossible reports removed |
| Simplify | `simplify.ts` | Keeps about one point every 20 seconds, then drops those within 150 m and 100 ft of a straight line between their neighbors. In the air one stays at least every 8 minutes, so a longer gap means out of range |
| Segment | `segment.ts` | Splits a track into flights and infers the airports at each end. A gap of over 30 minutes splits it, unless the aircraft got as far as it would have flown |
| Chunk | `chunk.ts` | Hourly files. A file over the size limit is simplified further, and the build stops if that is not enough |
| Catalog | `catalog.ts` | The index the browser loads first, and the window of days to keep |

The output is built in a separate folder and replaces the old one only when every file is written, so a failed build leaves the previous data in place.

`cli.ts` is the command line. `simulation/` generates the simulated day, `publish.ts`, `carry.ts` and `tzDownload.ts` are for operations, and `fixtures/` holds small days for tests. File formats are described in the [design note](../docs/design/historical-data.md#5-data-model-and-file-format), and the origin of each reference table in [`inputs/SOURCES.md`](inputs/SOURCES.md).

## Commands

| Command | Result |
| --- | --- |
| `npm run data:simulate` | The simulated day, in `public/data/`. Needs no network |
| `npm run data:snapshot -- --count 4 --interval 20` | A new OpenSky recording: four looks over a minute. Without the options, a single look with no motion |
| `npm run data:build` | A full historical day from adsb.lol |
| `npm run data:check` | Checks a built folder |
| `npm run data:inputs` | Downloads the reference tables again |

## A full historical day

The public site shows 22 December 2026, made with the second command below. A day needs about 10 GB of free disk and 6 GB of memory, and takes a few minutes to build once downloaded.

```bash
npm run data:tz        # once: time-zone polygons
npm run data:build -- --date 2026-12-22 --source adsblol --out data-out --work-dir data-work --tz pipeline/inputs/cache/timezones.geojson
npm run data:check
npm run data:publish   # replaces the `data` branch with one commit
```

- Downloads go to `--work-dir`, or to the system's temporary folder. A failed build keeps them, so running it again resumes.
- With `--archive <folder>` the build reads the parts of a day that you already downloaded, instead of fetching them. The folder must be outside `--work-dir`, which is emptied.
- To show the day in the app, copy the output to `public/data/` and build with `DATA_SOURCE=sample`, which adds the simulated day beside it. The build stops if that would lose a recording, for example one in an older format.
- `data:pull` brings the published `data` branch to a new machine. It starts an empty folder if that branch does not exist, and refuses a folder that already has files.
- `data:publish` force-pushes the `data` branch only.
- To use a published day, set `VITE_DATA_BASE_URL` to its address when building the app. An app reads one format version only, so publish data in a new version at a new address, and keep the old one until the new app is live.
- If memory runs out, raise `--max-old-space-size` in `package.json`. A `GITHUB_TOKEN` raises the GitHub API limit.

adsb.lol data must be credited as "© adsb.lol contributors, ODbL".
