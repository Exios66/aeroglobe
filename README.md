# AeroGlobe

Recorded air traffic on a 3D Earth, lit by the Sun as it was at that moment. Pick an aircraft to follow it, or let a motion model carry the whole sky forward an hour.

**[Open AeroGlobe](https://exios66.github.io/aeroglobe/)**

![Thousands of aircraft over the Americas and Europe at dusk, coloured by altitude](docs/screenshots/globe.jpg)

| | |
| --- | --- |
| ![An aircraft seen from behind at 40,000 ft, with its instruments beside it](docs/screenshots/chase.jpg) | ![A simulated flight from Copenhagen to Stockholm with its altitude profile](docs/screenshots/flight.jpg) |
| ![The same globe in the day theme](docs/screenshots/day.jpg) | ![Northern Europe at night, with city lights and aircraft](docs/screenshots/europe.jpg) |

## What it does

- **Shows a whole recording at once**, more than 11,000 aircraft in the current one, each drawn as a point of light far away and as a lit airframe close up. Colour is altitude, from amber near the ground to pale blue at cruise.
- **Keeps recorded, projected and simulated apart.** The public recording covers about half a minute, so AeroGlobe projects the traffic onward for an hour. Projected motion says so in words, is dashed where it is drawn, and fades as it becomes less certain. The sample day is simulated and says so everywhere.
- **Lights the globe correctly.** Day, night, twilight and city lights follow the Sun's position at the time on the clock.
- **Follows a flight.** Orbit it or fly behind it, with heading, bank, altitude, speed, Mach, outside temperature and the height of the Sun beside it.
- **Finds things.** Search by callsign, airline, airport or route, such as `ORD-DEN` or `jfk to lhr`. Filter by altitude, phase, region and airline.
- **Takes you on a tour** of views worked out from the loaded data.
- **Keeps a personal logbook** in your browser, with arcs on the globe, totals, and JSON and CSV import and export. Nothing is uploaded.
- **Adapts.** Night and day themes, phone and desktop layouts, keyboard use, reduced motion, three levels of drawing quality, and links that reopen the same view.

Press `/` to search and the space bar to play or pause. With the globe in focus, the arrow keys turn it, and plus and minus zoom.

## How it works

```
OpenSky snapshot ─┐
adsb.lol archive ─┼─► pipeline/ ─► static JSON ─► motion model ─► one instanced draw ─► globe
simulated day   ──┘   segment,     hourly chunks,   src/sim/        per kind of aircraft
                      simplify     flight index                     src/globe/fleet/
```

- **Motion** (`src/sim/`). Recorded points are joined by cubic Hermite curves, so aircraft turn instead of snapping. Speed and heading are the reported ones, and bank angle comes from the curve's sideways acceleration. Past the last observation, an aircraft follows a great circle while its turn and climb rates decay.
- **Drawing** (`src/globe/`). The fleet is drawn by custom instanced WebGL commands inside CesiumJS rather than as Cesium entities. Sizes, crowding and picking are worked out on the CPU so that what you see is what you can click. A paused globe draws nothing.
- **Hosting.** The public site is static files. Imagery, coastlines, time zones and fonts are bundled, so the globe works without a map server or an API key. Network imagery only sharpens it.

| Layer | Technology |
| --- | --- |
| Interface | React 18, TypeScript, Tailwind CSS, Zustand |
| Globe | CesiumJS with custom WebGL primitives and shaders |
| Data | Node.js pipeline to static JSON; OpenSky, adsb.lol, or simulated |
| Optional API | Express, for current traffic during development |
| Tests | Vitest and Testing Library |

The design is described in [the redesign notes](docs/superpowers/specs/2026-12-22-portfolio-redesign-design.md), and changes are listed in the [changelog](CHANGELOG.md).

## Run it

You need Node.js 22.12 or newer and a browser with WebGL.

```bash
npm install
DATA_SOURCE=sample npm run build     # prepares the simulated day; needs no network
npm run dev                          # http://localhost:5173
```

No key or account is needed. To use a real recording, run `npm run build` without `DATA_SOURCE`: it asks OpenSky for a new snapshot and keeps the previous one if OpenSky cannot be reached.

| `DATA_SOURCE` | What the build contains |
| --- | --- |
| `snapshot` (default) | A new OpenSky snapshot and the simulated day |
| `sample` | The simulated day and the snapshot already in `public/data/` |
| `fixtures` (default in CI) | The simulated day alone, always the same. It removes any recording from `public/data/` |

`npm run dev:all` also starts the Express API and shows current traffic from it instead of the prepared data. If OpenSky does not answer, the API returns made-up aircraft and labels them as such. Optional settings and keys are described in [`.env.example`](.env.example).

### Checks

```bash
npm run lint
npm test
DATA_SOURCE=sample npm run build
npm run build:check
```

`build:check` confirms that every file the page names exists, that the data has aircraft that move, and that the fonts, imagery and link preview are in place.

## Deploy

The site is the `gh-pages` branch, served from its root:

```bash
DATA_SOURCE=sample VITE_BASE=/aeroglobe/ npm run build
VITE_BASE=/aeroglobe/ npm run build:check
# Commit the contents of dist/ to gh-pages.
```

This republishes the recording in `public/data/`, which git does not track. On a fresh clone, or after a `fixtures` build, first copy `data/` from the `gh-pages` branch to `public/data/`. Leave out `DATA_SOURCE` to take a new recording instead. Before publishing, check that `build:check` says the page opens on a day marked `(opensky)`, not `(simulated)`.

Automatic Vercel deployments are switched off. `VITE_DATA_BASE_URL`, read at build time, points the app at data published elsewhere.

## Historical data

Historical (adsb.lol) days are built and published from the owner's machine to an orphan `data` branch; point `VITE_DATA_BASE_URL` at `https://raw.githubusercontent.com/Exios66/aeroglobe/data/` (or any host serving that directory) to use them. `data:publish` only ever force-pushes the `data` branch, never `gh-pages`. No GitHub Actions are involved. Use Node 22.12+ and `git`. The design is in `docs/superpowers/specs/2026-10-14-aeroglobe-historical-first-design.md`.

```
npm run data:pull                       # fresh machine only: restore the published data branch into ./data-out (or start empty)
npm run data:tz                         # once: download time-zone polygons
npm run data:build -- --date 2026-10-12 --source adsblol --out data-out --work-dir data-work --tz pipeline/inputs/cache/timezones.geojson
npm run data:check
npm run data:publish                    # force-pushes the single-commit `data` branch
```

A full global day needs about 10 GB of free disk and about 6 GB of RAM. The `data:build` script already raises the Node heap to 6 GB; if a day still runs out of memory, edit the `--max-old-space-size` number in `package.json`. Notes:

- `data:pull` is only for a fresh machine; it refuses a non-empty `data-out`.
- Downloads go to the OS temp dir (`TMPDIR` / `TEMP`) unless `--work-dir` is given, and need about 10 GB there. A failed build keeps the downloads so re-running resumes; a successful build deletes them.
- Each publish re-uploads the whole window, since the branch is replaced by a single commit.
- `VITE_DATA_BASE_URL` is read at build time, so changing it in Vercel needs a redeploy.

An optional `GITHUB_TOKEN` raises GitHub API rate limits. Attribution: "© adsb.lol contributors, ODbL".

## Data and credits

- Flight data: [The OpenSky Network](https://opensky-network.org), CC BY-NC 4.0; adsb.lol contributors, ODbL.
- Airport and airline names: [OurAirports](https://ourairports.com), public domain, and [OpenFlights](https://openflights.org), ODbL. Details are in [`pipeline/inputs/SOURCES.md`](pipeline/inputs/SOURCES.md).
- Imagery: NASA Earth Observatory. Coastlines and borders: Natural Earth. Details are in [`public/textures/SOURCES.md`](public/textures/SOURCES.md).
- Time zones and optional street tiles: © OpenStreetMap contributors, ODbL.
- Typefaces: B612 and Archivo, SIL Open Font License.

AeroGlobe is for looking and learning, not for navigation.

## License

MIT. See [LICENSE](LICENSE). The licences above apply to the data.
