# Reference inputs

Retrieved 2026-10-14 via `downloadInputs` (`pipeline/inputs.ts`).

| File | Source URL | Licence |
|---|---|---|
| `ourairports-filtered.csv` | https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv (filtered: large airports, and medium airports with scheduled service, that have an ICAO code) | Public domain (OurAirports) |
| `openflights-airports.dat` | https://raw.githubusercontent.com/jpatokal/openflights/master/data/airports.dat | ODbL 1.0 / DbCL 1.0 (OpenFlights) |
| `openflights-airlines.dat` | https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat | ODbL 1.0 / DbCL 1.0 (OpenFlights) |

## Airline corrections

`airline-corrections.csv` is written by hand. OpenFlights stopped updating its airline list years ago: it lists
some airlines as inactive that still fly, such as FedEx and UPS, misses newer ones, such as ITA Airways, and has
old names for others, such as "Thomsonfly" for TUI Airways. `buildAirlines` (`pipeline/ref.ts`) applies the file
after the OpenFlights rows, so a row here adds an airline or replaces the one with the same ICAO code.

Each row was checked on 2026-12-24 through web search results for the source it names. IATA codes and callsigns
that the source did not show come from general knowledge, or are left empty.

| `source` | Where the name and ICAO code were read |
|---|---|
| `faa` | FAA Order JO 7340.2, chapter 3 (https://www.faa.gov/air_traffic/publications/atpubs/cnt_html/chap3_section_3.html) and its notices of single designators |
| `flightaware` | FlightAware fleet pages, which list each operator with its code and callsign (https://www.flightaware.com/live/fleet/) |
| `iata` | IATA member list (https://www.iata.org/contentassets/2335b0082f4f41c9941cc5f3428c2698/airline-members.pdf, https://www.iata.org/en/about/members/airline-list/) and code search |
| `icao` | ICAO list of CORSIA aeroplane operators (https://www.icao.int/CORSIA/AeroplaneOperators) |
| `openflights` | The inactive row in `openflights-airlines.dat`, for an airline that the recording shows is flying. For PDT, the active row without its dates |
| `wikipedia` | List of airline codes (https://en.wikipedia.org/wiki/List_of_airline_codes) or the airline's own article |
