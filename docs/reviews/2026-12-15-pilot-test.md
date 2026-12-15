# Review: the pilot test checklist, PR #42

One review by a fresh reviewer, given the checklist and the code to check it against.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Three "before the day" checks needed things made only on the day: a reset mail, a second registration, a restore of step 3's claims; and a test company would take the pilot's only place | Fixed: mail is checked with step 1.1's code, registration in 1.7, the restore in a new step 7; the page says the company registered is the pilot's |
| 2 | must-fix | The sixth wrong password does not say "locked"; every failed sign-in gets the same message | Fixed: the check is that the right password is refused too |
| 3 | must-fix | The lost-receipt amount starts at 0, so 3.4 could not be done | Fixed: set in a new step 1.3 |
| 4 | must-fix | The bank file needs its layout first | Fixed: new step 4.7 |
| 5 | must-fix | After the overspent budget, the phone shows no Approve button | Fixed: the phone steps come before the budget, and the page says why |
| 6 | should-fix | iPhone HEIC photos are not read | Fixed: says to use JPEG or PNG, under 10 MB |
| 7 | should-fix | The escalation step left out its timing, the page it is set on and putting it back | Fixed |
| 8 | should-fix | Reports count approved claims only, and the IT spend report only IT categories | Fixed: 3.1 is in an IT category, and 6.2 says what each counts |
| 9 | should-fix | "Every step" overclaimed what the audit log holds | Fixed |
| 10 | should-fix | Missing: rejecting, deactivating someone, recovery codes, an admin resetting an authenticator, the in-app notification list, turning email approvals off, a batch of one claim, cancelling a batch | Added. Deactivating uses a temporary person, since it cannot be undone |
| 11 | nit | The guide opens right after registering; "the other employee" was unclear, and SSO needs accounts in the pilot's domain | Fixed |
