# Review: reading receipts from large photos

One review by a fresh reviewer, given the diff, the requirement and the code rules.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | 100 million pixels and no limit on how many photos are made smaller at once: a few large PNGs together could take the server's memory, and slow work blocks the threads that files and lookups use | Fixed: 50 million pixels for JPEG, which is scaled while read, and 25 million for PNG; one photo at a time per API server, on one thread |
| 2 | should-fix | Every failure looked the same and was not logged | Fixed: logged with the reason |
| 3 | should-fix | The image library loaded with the API, so a server where it cannot load would not start | Fixed: loaded only when a photo is made smaller |
| 4 | should-fix | Photos under 3.75 MB still go to Claude with their camera details, such as GPS | Recorded: this was so before this change. Making every photo pass through the library costs time and quality on each reading. To decide with the privacy notice for the pilot |
| 5 | should-fix | Photos with small faults that phones write were refused | Fixed: only errors refuse |
| 6 | should-fix | No test for too many pixels, transparency or camera details | Fixed: all three tested |
| 7 | nit | The docs did not mention the pixel limit | Fixed |
| 8 | nit | A failed attempt still counts as a reading, without saying so | Fixed in the docs and a comment: it is work for the server |
| 9 | nit | Lower quality read the whole photo again | Fixed: scaled once, then encoded at each quality |
