# How accurate is the projection?

Past the last report the app carries each aircraft onward for up to an hour. This test asks how far from the truth that puts them. All times ahead are counted from each aircraft's last report, which is up to 30 seconds before the cut.

**Result.** With the recording of 22 December 2026 cut at 16:00 UTC, half of the aircraft were within **143 m of their real position a minute after their last report, 1.5 km after 5 minutes and 105 km after an hour**. Leaving them where they were last heard would be off by 12 km, 62 km and 769 km. Flying straight on at constant speed does as well as the model: its median is slightly lower in the first minutes and the same after that.

So the projection is good for a few minutes. After that it shows roughly where traffic is heading, not where an aircraft is. Its turns, descents and approaches make the picture more plausible, but they do not make the position more accurate.

## Method

The test uses the raw traces of a full day from [adsb.lol](https://adsb.lol), not the published files, which leave out reports on straight stretches.

At a chosen instant the recording is cut, as if it had stopped there. Every aircraft that was flying and had just been heard gets its reports up to that moment, thinned the way the pipeline thins them. The app's own motion model then says where it is 30 seconds to an hour after its last report, and the error is the distance along the ground to where the raw reports put it. Two simple methods are scored on the same aircraft:

- **Straight on:** it carries on along a great circle at its last reported speed and heading.
- **Held still:** it stays where it was last heard.

The day is cut every two hours from 02:00 to 22:00 UTC. Midnight is left out, because the recording has only just begun. Each cut is a result of its own. The tables show 16:00 UTC, the hour the app opens on. Intervals are 95% bootstrap intervals of the median, with 1,000 resamples and a fixed seed.

## Results at 16:00 UTC

| Ahead | n | Model, median (95% interval) | Model, 90th percentile | Straight on, median | Held still, median |
| --- | ---: | ---: | ---: | ---: | ---: |
| 30 s | 3,504 | 83 m (80 to 86) | 344 m | 79 m | 5.9 km |
| 1 min | 3,414 | 143 m (137 to 150) | 1.2 km | 136 m | 11.8 km |
| 5 min | 2,933 | 1.5 km (1.3 to 1.7) | 15.7 km | 1.4 km | 62 km |
| 15 min | 2,420 | 12.3 km (11.2 to 13.1) | 68 km | 12.3 km | 188 km |
| 30 min | 1,985 | 41 km (38 to 45) | 159 km | 41 km | 378 km |
| 60 min | 1,328 | 105 km (98 to 115) | 342 km | 104 km | 769 km |

Aircraft at 7,600 m or higher when last heard are easier, because most are in cruise:

| Ahead | n | Model, median (95% interval) | Model, 90th percentile | Straight on, median |
| --- | ---: | ---: | ---: | ---: |
| 1 min | 1,838 | 100 m (95 to 105) | 313 m | 98 m |
| 5 min | 1,797 | 711 m (669 to 760) | 6.6 km | 691 m |
| 60 min | 981 | 82 km (75 to 88) | 262 km | 81 km |

The other ten cuts agree. Their medians for all aircraft are 137 to 143 m after a minute, 1.4 to 2.0 km after 5 minutes and 97 to 117 km after an hour. In every cut the median of straight flight is 2 to 8% lower than the model's up to 5 minutes ahead, and within 3% of it after that.

### Who is left out

Of the 3,629 aircraft in the air at the cut, only those still flying and still heard can be scored:

| Ahead | Scored | Had landed | Not heard | No longer shown |
| --- | ---: | ---: | ---: | ---: |
| 1 min | 3,414 | 22 | 163 | 30 |
| 5 min | 2,933 | 102 | 351 | 243 |
| 60 min | 1,328 | 973 | 1,250 | 78 |

*No longer shown* are aircraft low enough to be on an approach. The model lands them and takes them off the globe, but these were still flying.

## What the test changed

The model used to carry a turn on for several minutes, letting it fade with a time constant of 45 seconds. On these traces that was worse than ignoring the turn. The constant was set again on one group of aircraft, those whose address ends in 0 or 8, and shortened to 10 seconds. On that group it lowered the 90th percentile after a minute from 1.6 to 1.4 km; `evaluation.json` does not hold that trial. All results on this page come from other aircraft, which had no part in the choice.

## Limits

- One day, and mostly North America and Europe, where adsb.lol has the most receivers.
- The figures describe flights that were still under way and in range. After an hour that is about a third of them.
- An aircraft that flew all day is in several cuts, so the cuts are not independent of one another.
- The sample is 96 of the archive's 256 folders. They are named by the last two digits of the aircraft's address, which say nothing about where or how it flies.
- Only horizontal distance is measured.
- Projected aircraft fade on a fixed schedule. The fade does not represent these errors.
- Aircraft that cross an ocean out of range are drawn between the reports at either end. How far off that is has not been measured.

## Run it

The traces are not in this repository. Each day is a [release of adsb.lol's archive](https://github.com/adsblol/globe_history_2026/releases), about 3.5 GB. Join its parts, unpack `traces/`, and point the script at it:

```bash
npm run evaluate -- --date 2026-12-22 --traces path/to/traces
```

The folders the turn was tuned on are skipped. The results behind this page are in [`evaluation.json`](evaluation.json), the method is in [`scripts/evaluation.ts`](../scripts/evaluation.ts) and the statistics are in [`scripts/statistics.ts`](../scripts/statistics.ts).
