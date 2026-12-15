# Review: phone numbers, cost centres and projects in the people file, PR #39

One review by a fresh reviewer, given the diff, the requirement and the code rules. It found no must-fix.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | should-fix | Cells are cut at 500 characters, so a long project list lost projects without a word, or named a shorter code | Fixed: a cut cell keeps one character more, and a projects cell over 500 characters is a problem on its row |
| 2 | should-fix | A project name with a comma, semicolon, slash or bar cannot be given | Fixed in the message: it says to use the code, which cannot hold those characters |
| 3 | should-fix | An old code not in use hid a name in use | Fixed: a match in use comes first |
| 4 | should-fix | Up to 100,000 project memberships in one insert | Recorded: 500 characters a cell holds about 40 projects, so a full file stays within the import's time |
| 5 | should-fix | A phone typed as a number in Excel loses a leading 0 or a "+91" display format | Recorded: the preview shows the number as it will be saved, and the person can correct it on the People page. Mobile numbers in India do not start with 0 |
| 6 | nit | A doc comment for phone numbers stood above the wrong function | Fixed |
| 7 | nit | "The projects is an error from Excel" | Fixed: "the project list" |
| 8 | nit | No test for a project not in use, or for a change between the check and adding | Fixed for the first; the second goes through the `checked` hash, which an existing test covers |
| 9 | nit | The file refuses projects not in use, but the API for one person accepts them | Recorded: the invite form only offers projects in use, so the file does what the page allows |
