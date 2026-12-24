# How accurate is the projection?

The public recording covers about half a minute, and the app carries aircraft onward from there. This test asks how far from the truth that puts them.

**Result.** Projecting each airborne aircraft from its first report and comparing with its last, a median of 31 seconds later, the model was within **78 m for half of 9,824 aircraft and within 540 m for 90% of them**. Leaving aircraft where they were first seen would be off by a median of 6.1 km. Flying straight on at constant speed does as well over this gap (78 m and 522 m). The model gains where a turn was already visible: 63 m against 104 m, about 7 seconds ahead.

This says nothing about the full hour the app can show. Accuracy beyond about 30 seconds has not been measured.

## Method

For each aircraft, the last report is hidden. The app's own motion model gets only the earlier ones and is asked for the position at the hidden time. The error is the distance along the ground between the two. Two simple methods are scored on the same aircraft:

- **Held still:** the aircraft stays where it was last seen.
- **Constant velocity:** it carries on along a great circle at its last reported speed and heading.

Of the 12,476 aircraft, 1,506 have a single report, 774 were on the ground at the first one, and 372 had a gap outside 20 to 40 seconds. That leaves 9,824. Aircraft are left out on what was known at the start, never on what happened next.

Nothing in the model is fitted to data, so there is no training set. Intervals are 95% bootstrap intervals of the median, with 1,000 resamples and a fixed seed.

## From one report, about 31 seconds ahead

| Airborne aircraft | n | Method | Median error (95% interval) | 90th percentile | Within 1 km |
| --- | ---: | --- | ---: | ---: | ---: |
| All | 9,824 | Model | 78 m (76 to 80) | 540 m | 94.6% |
| | | Constant velocity | 78 m (76 to 80) | 522 m | 94.6% |
| | | Held still | 6,064 m (6,005 to 6,131) | 7,775 m | 2.4% |
| Below 3,000 m | 3,033 | Model | 102 m (96 to 108) | 971 m | 90.5% |
| | | Constant velocity | 98 m (93 to 104) | 941 m | 90.8% |
| 3,000 to 7,600 m | 1,744 | Model | 81 m (76 to 85) | 392 m | 95.5% |
| | | Constant velocity | 82 m (77 to 85) | 393 m | 95.5% |
| 7,600 m and above | 5,047 | Model | 72 m (71 to 74) | 263 m | 96.8% |
| | | Constant velocity | 73 m (71 to 74) | 271 m | 96.6% |
| Heading changed by 5° or more | 1,416 | Model | 521 m (471 to 557) | 1,569 m | 76.0% |
| | | Constant velocity | 497 m (459 to 540) | 1,568 m | 76.1% |

A single report shows no turn and no climb, so here the model is almost the same thing as constant velocity. Of the 526 aircraft more than 1 km out, 340 (65%) had changed heading by 5° or more, which one report cannot show. The cause of the other 186 is not established. At cruise, the typical error is close to what whole-second timestamps alone produce.

## From two reports, about 7 seconds ahead

Aircraft with exactly three reports allow a short test of the turn model. Where the two known reports showed a turn (510 aircraft), the model's median error was 63 m, against 104 m for constant velocity. It was closer for 376 of the 510. Over all 1,179 aircraft the two are nearly equal, at 158 m and 163 m.

This comparison favors the turn model. The pipeline keeps a middle report only if it lies more than 75 m or 75 ft from a straight line between the first report and the last, and the last is the one hidden here. Most cases where flying straight on would have worked are therefore missing. The same selection explains why the 663 aircraft without a visible turn are off by a median of 228 m after 7 seconds, more than in the longer test: their tracks are the irregular ones.

## What the test changed

The first run showed that the model was *worse* than constant velocity in the tail: its 90th percentile was 1,197 m against 522 m. The cause was a rule that froze aircraft close to landing where they were last seen. They now carry on along their course for up to 90 seconds: down at their own rate of descent, on the standard 3° slope if their reports are too few or too close together to tell, or level if their reports show them level. The 90th percentile fell to 540 m.

The slope is a standard figure and was not fitted. Even so, the rule was changed after looking at these aircraft, so the new figures are not an independent check of it.

## Quality of the recording

| Check | Count | What the app does |
| --- | ---: | --- |
| Aircraft | 12,476 | |
| Position reports | 24,692 | |
| Aircraft with a single report | 1,506 | Left out of this test. 989 had gone silent and are not shown; 328 were still flying and are projected |
| Silent for more than 90 seconds at the end | 989 | Not shown at the end, and not projected |
| Reported speed above 350 m/s | 29 reports | The speed is treated as missing |
| Steps between reports that imply more than 350 m/s | 58 of 12,216 | Drawn as reported. The cause is not established |

## Limits

- One recording, on one day. The intervals describe chance in which aircraft were in it, not how another day would differ.
- Times are whole seconds. At cruise that alone puts an aircraft about 70 m out in the median, so the cruise figure is close to the floor of the data.
- A projected approach ends at altitude zero, not at the height of the airport, because the model knows no ground heights. Few aircraft touched down within the test, so landing itself is hardly tested.
- Only horizontal distance is measured.
- Projected aircraft fade on a fixed schedule. The fade does not represent these errors.

The next step is a full adsb.lol day, which would give the error at 1, 5, 15, 30 and 60 minutes.

## Run it

```bash
npm run evaluate                                                              # the recording in public/data
npm run evaluate -- --data https://exios66.github.io/aeroglobe/data/          # the published copy
```

It takes a few seconds and prints every group. The full results, with the checksum of the recording, are in [`evaluation.json`](evaluation.json). The method is in [`scripts/evaluation.ts`](../scripts/evaluation.ts) and the statistics in [`scripts/statistics.ts`](../scripts/statistics.ts).
