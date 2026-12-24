# How accurate is the projection?

The public recording covers about half a minute, and the app carries aircraft onward from there. This test asks how far from the truth that puts them.

**Result.** Projecting each airborne aircraft from its first report and comparing with its last, a median of 31 seconds later, the model was within **78 m for half of 9,796 aircraft and within 533 m for 90% of them**. Leaving aircraft where they were first seen would be off by a median of 6.1 km.

This says nothing about the full hour the app can show. Accuracy beyond about 30 seconds has not been measured.

## Method

For each aircraft, the last report is hidden. The app's own motion model gets only the earlier ones and is asked for the position at the hidden time. The error is the distance along the ground between the two. Two simple methods are scored on the same aircraft:

- **Held still:** the aircraft stays where it was last seen.
- **Constant velocity:** it carries on along a great circle at its last reported speed and heading.

Nothing in the model is fitted to data, so there is no training set. Intervals are 95% bootstrap intervals of the median, with 1,000 resamples and a fixed seed.

## From one report, about 31 seconds ahead

| Airborne aircraft | n | Method | Median error (95% interval) | 90th percentile | Within 1 km |
| --- | ---: | --- | ---: | ---: | ---: |
| All | 9,796 | Model | 78 m (76 to 80) | 533 m | 94.7% |
| | | Constant velocity | 78 m (76 to 80) | 520 m | 94.6% |
| | | Held still | 6,076 m (6,013 to 6,142) | 7,779 m | 2.3% |
| Below 3,000 m | 3,005 | Model | 102 m (95 to 107) | 969 m | 90.5% |
| 3,000 to 7,600 m | 1,744 | Model | 81 m (76 to 85) | 392 m | 95.5% |
| 7,600 m and above | 5,047 | Model | 72 m (71 to 74) | 263 m | 96.8% |
| Heading changed by 5° or more | 1,410 | Model | 522 m (470 to 557) | 1,569 m | 75.9% |

A single report shows no turn and no climb, so here the model is almost the same thing as constant velocity. The errors come from turns that nobody could have known about.

## From two reports, about 7 seconds ahead

Aircraft with exactly three reports allow a short test of the turn model. Where the two known reports showed a turn (510 aircraft), the model's median error was **63 m, against 104 m for constant velocity**. It was closer for 376 of the 510. Over all 1,175 aircraft the two are nearly equal, at 158 m and 163 m.

## What the test changed

The first run showed that the model was *worse* than constant velocity in the tail: its 90th percentile was 1,173 m against 520 m. The cause was a rule that froze aircraft close to landing where they were last seen. They now carry on down their approach until they reach the ground, at their own rate of descent or, if that is unknown, on the standard 3° slope. The 90th percentile fell to 533 m.

The slope is a standard figure and was not fitted. Even so, the rule was changed after looking at these aircraft, so the new figures are not an independent check of it.

## Quality of the recording

| Check | Count | What the app does |
| --- | ---: | --- |
| Aircraft | 12,476 | |
| Position reports | 24,692 | |
| Aircraft with a single report | 1,506 | Projected from it. Left out of this test |
| Silent for more than 90 seconds at the end | 989 | Not shown at the end, and not projected |
| Reported speed above 350 m/s | 29 reports | The speed is treated as missing |
| Steps between reports that imply more than 350 m/s | 58 of 12,216 | Drawn as reported. The cause is not established |

## Limits

- One recording, on one day. The intervals describe chance in which aircraft were in it, not how another day would differ.
- Times are whole seconds. At cruise that alone puts an aircraft about 70 m out in the median, so the cruise figure is close to the floor of the data.
- Aircraft with three reports are not a random sample, because the pipeline drops a middle report that a straight line explains.
- Only horizontal distance is measured.
- Projected aircraft fade on a fixed schedule. The fade does not represent these errors.

The next step is a full adsb.lol day, which would give the error at 1, 5, 15, 30 and 60 minutes.

## Run it

```bash
npm run evaluate                                                              # the recording in public/data
npm run evaluate -- --data https://exios66.github.io/aeroglobe/data/          # the published copy
```

It takes a few seconds and prints every group. The full results, with the checksum of the recording, are in [`evaluation.json`](evaluation.json). The method is in [`scripts/evaluation.ts`](../scripts/evaluation.ts) and the statistics in [`scripts/statistics.ts`](../scripts/statistics.ts).
