# Review: reading receipts (RCP-04, EXP-02), PR #37

One round on af8176a, by a fresh reviewer with the diff, the BRD rows and the rules in `docs/DEVELOPMENT.md`. 2 must-fix, 4 should-fix, 4 nits.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | A total without a readable currency was filled in as rupees, with GST kept | Fixed: an amount comes back only with its currency, and GST only for a bill in rupees |
| 2 | must-fix | Only a limit per person: a company with many made-up people, or long PDFs, could run up the installation's bill | Fixed: also 300 a day per company and 2,000 a day per installation, and PDFs over 2 MB or 5 pages are not sent. The worst day is in the docs |
| 3 | should-fix | The form was replaced while reading, so what was typed was lost, also when reading failed or the file picker was cancelled; up to 2 minutes | Fixed: the form stays (greyed) while reading, keeps what was typed when reading fails, ignores a cancelled picker; the timeout is 30 seconds. The hint says a reading replaces what was typed |
| 4 | should-fix | GST was not checked across fields, so a filled-in form could be refused on saving, such as for the company's own GSTIN | Fixed: the tax split is kept only as the claim accepts it, and the company's own GSTIN is dropped |
| 5 | should-fix | AI use per company is not counted; zero data retention not listed as open | Recorded: counting per company is in Known gaps item 2; zero data retention is in the decision of 2026-12-15, for the owner |
| 6 | should-fix | Text on a receipt can steer what is read | Recorded: it can only fill in the form of whoever chose the receipt, who is now told to check the amount and date against it; approvers see the receipt. Written up in the docs |
| 7 | nit | A 400 from the Claude API said "try again" | Fixed: it says the receipt could not be read |
| 8 | nit | Another model may not take effort or the fallback | Fixed in the docs: the model must take effort and structured outputs |
| 9 | nit | `claude-sonnet-5-5` in a test "does not exist" | No change: it is a current Claude model |
| 10 | nit | The hint left out HEIC; the summary left out SGST | Fixed both |
