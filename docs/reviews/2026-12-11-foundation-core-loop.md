# Review record: foundation + core expense loop

One review round, two fresh reviewers in parallel (API; web and docs), on commits e39eeeb and 7761aa0. Fixes land in the commit that adds this file.

| # | Area | Severity | Finding | Outcome |
| --- | --- | --- | --- | --- |
| 1 | API | must-fix | Parallel wrong-password requests bypassed the 5-attempt lockout | Fixed: each attempt reserves a try with an atomic update before the password check; test sends 12 in parallel |
| 2 | API | must-fix | Deactivating an approver could hand pending expenses to an inactive manager or to the expense's own filer | Fixed: deactivation is refused in both cases; tests cover the cycle and the inactive manager |
| 3 | API | must-fix | Deleting a sent-back expense erased its approval history | Fixed: only drafts can be deleted; test covers it |
| 4 | Web | must-fix | Open redirect after sign-in via `/login?next=/%09/evil.com` | Fixed: destination parsed with URL and must be same-origin |
| 5 | Web | must-fix | Registration failed when the browser reports `Asia/Kolkata` | Fixed in the API: any time zone the runtime can format is accepted, aliases included; test covers it |
| 6 | API | should-fix | Locked accounts returned a different message, revealing the email exists | Fixed: one message for every failure |
| 7 | API | should-fix | Submit could race deactivation of the manager | Fixed: submit and deactivation run in serializable transactions |
| 8 | API | should-fix | Receipts could be removed or added while the expense was being submitted | Fixed: receipt changes re-check the expense inside serializable transactions |
| 9 | API | should-fix | A user whose only role is Auditor can still file expenses | Recorded: open question for the product owner, whether Auditor is ever a person's only role |
| 10 | Web | should-fix | Editing an expense dropped a project closed since filing | Fixed in web and API; test covers it |
| 11 | Web | should-fix | Lists show the first 50 items only; approvals count is wrong past 50 | Recorded: paging comes with budgets and analytics; pilot volumes are below 50 per list |
| 12 | Web | should-fix | Links opened from Slack or email land on sign-in because the cookie is SameSite=Strict | Recorded: deliberate trade-off for CSRF protection; revisit with CSRF tokens when email notifications ship |
| 13 | Web | should-fix | After a session expiry the return page was lost | Fixed |
| 14 | Web | should-fix | Delete had no confirmation | Fixed: confirm dialog, and Delete shows only on drafts |
| 15 | Web | nit | Filter lists could show stale results or stick on an error | Fixed |
| 16 | Web | nit | Back link sent finance users to Approvals | Fixed: goes back in history |
| 17 | Web | nit | Tab roles without tab panels; hidden file input focus | Partly fixed (aria-label on Payouts tabs); the rest recorded for an accessibility pass |
| 18 | Docs | nit | "Default ₹500" is only true for INR companies | Fixed |
| 19 | Infra | nit | Dev Postgres published on all interfaces | Fixed: bound to 127.0.0.1 |
| 20 | API | nit | Payment reference stored in both the column and the history comment | Recorded: intentional, so the history reads on its own |

# Review record: auditors read-only, paged lists (PR #3)

One review round, one fresh reviewer, on commit ece7a00. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | A late Show more answer could land on a list whose filter had changed | Fixed: answers for any other query are dropped |
| 2 | should-fix | Offset paging could skip or repeat rows that tie on date and time | Fixed: id added as a final sort key; test checks pages are disjoint and in order. Rows filed between two page loads can still shift the offset by a few; recorded, since Show more re-reads the total and a reload fixes it |
| 3 | should-fix | A failed Show more hid the rows already loaded | Fixed: its error shows beside the button with Try again |
| 4 | should-fix | New expense was offered to auditor-only users | Fixed: hidden, with an explanation in the empty state |
| 5 | should-fix | Auditor-only users could still edit, delete or add receipts to an old draft | Fixed: every filer action needs a working role, and canEdit says so; test covers each |
| 6 | nit | Paging test compared only first rows | Fixed |
| 7 | nit | Auditor read test depended on an earlier test paying an expense | Fixed: test makes its own data |

# Review record: notifications, invite emails, password reset (PR #4)

One round, two fresh reviewers in parallel (API with a harm check on the migration; web and docs), on commit 12ef452. No must-fix findings. Fixes land in the commit that adds this section.

| # | Area | Severity | Finding | Outcome |
| --- | --- | --- | --- | --- |
| 1 | API | should-fix | An admin who deactivated someone was notified about approvals they moved to themselves | Fixed; test covers it |
| 2 | API | should-fix | Forgot-password timing differed for real accounts | Fixed: the reply goes out before any lookup; all work runs in the background |
| 3 | API | should-fix | A slow mail server held requests open for minutes | Fixed: SMTP sends run in the background with 10–30 s timeouts |
| 4 | API | should-fix | Production without SMTP_URL silently logged reset links | Fixed: production refuses to start without SMTP |
| 5 | API | should-fix | Change password allowed unlimited guesses of the current password | Fixed: wrong attempts share the sign-in lockout; test covers it |
| 6 | API | nit | A session issued earlier in the same second as a reset survives | Recorded: sub-second window; tokens carry whole-second timestamps |
| 7 | Harm | note | Mailpit ports 1025/8025 can clash with another local mail catcher; image pinned by tag | Recorded: dev-only, bound to 127.0.0.1; the migration is additive and safe to roll back |
| 8 | Web | should-fix | Mark all as read was hidden when the only unread item was older than the newest 100 | Fixed: driven by the API's unread total |
| 9 | Web | should-fix | People page still told admins email was not connected | Fixed |
| 10 | Web | nit | "Ask for a new link" shown for password-rule errors | Fixed |
| 11 | Web | nit | Badge did not refresh on window focus | Fixed |
| 12 | Web | nit | Notifications list does not refresh while open; no paging past 100 | Recorded: the badge does refresh; paging comes with notification preferences |

# Review record: row-level security (PR #5)

One round: a correctness reviewer (who also ran 200 interleaved cross-tenant requests through the shared pool: 0 leaks) and a harm reviewer, in parallel, on commit 07e9d5c. No must-fix findings. Fixes land in the commit that adds this section.

| # | Kind | Severity | Finding | Outcome |
| --- | --- | --- | --- | --- |
| 1 | Correctness | should-fix | "Inside a transaction" was read from the request context, so a non-async callback or asSystem inside a transaction could run a query outside it | Fixed: interactive transactions run on the plain client; every query on tx stays in the transaction with the tenant; test covers both callback styles and asSystem inside a transaction |
| 2 | Correctness | should-fix | The interactive-transaction test did not exercise the transaction path | Fixed: rewritten with an async callback, plus a test that sees the tenant's own rows only when the start-of-transaction settings apply |
| 3 | Both | should-fix | On a fresh database the API role got rights on `_prisma_migrations` | Fixed: the migration revokes them; verified on a recreated test database |
| 4 | Harm | should-fix | A schema reset dropped the role's grants | Fixed: the migration repeats the grants and default privileges |
| 5 | Harm | should-fix | Production setup and data migrations under forced RLS were undocumented | Fixed: DEVELOPMENT.md "Production database setup" |
| 6 | Harm | should-fix | No rollback path | Fixed: rollback SQL in DEVELOPMENT.md |
| 7 | Correctness | nit | Docs said "every query"; raw queries carry no settings | Fixed: wording, and the fail-closed behaviour documented |
| 8 | Harm | nit | The upgrade section did not say how you know you need it | Fixed: it opens with the error message |
| 9 | Harm | nit | Healthcheck could pass while init scripts ran | Fixed: checks over TCP |
| 10 | Correctness | nit | Sign-in, invite and reset stay in system mode for their later updates, not only the first lookup | Recorded: those updates are by primary key from that lookup; narrowing them is a follow-up |

# Review record: multi-level approval routing, API (PR #6)

One round, one fresh reviewer (correctness plus a harm check on the migration), on commit 2bfd2dd. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Deactivating finance users or removing their Finance role could leave a claim at a finance step with nobody able to decide it | Fixed: both changes are refused while a waiting claim would have no eligible finance approver; test covers it |
| 2 | should-fix | A decision could race a deactivation and copy a stale next approver onto the claim | Fixed: decisions run in serializable transactions |
| 3 | should-fix | Moving a deactivated person's steps to their manager could give the manager two steps of one chain | Fixed: refused with a 409 asking for a different manager; test covers it |
| 4 | nit | "Hardware over 50,000" is implemented as "at least 50,000" | Recorded as a decision in DEVELOPMENT.md |
| 5 | harm | Claims submitted by the old API after the migration would have no chain | Recorded: deploy migration and code together; the backfill statements can be rerun (DEVELOPMENT.md) |
| 6 | self-found | Someone who approved an earlier step and holds Finance could also approve the finance step | Fixed: refused, hidden from their Approvals list, and finance steps need someone other than the filer or earlier approvers; test covers it |

# Review record: approval routing web screens (PR #7)

One round, one fresh reviewer, on commit a09ab77. No must-fix.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | should-fix | Lint rule required a `method` but not `post`, so `method="get"` passed | Fixed: rule requires `method="post"`; probe shows both get forms flagged |
| 2 | should-fix | Editing a rule whose project or category was closed showed "Any", hiding the saved condition | Fixed: closed projects are listed, and saved but inactive references show as "(inactive)" or "(removed)" |
| 3 | should-fix | A deactivated department head or project manager showed as "No head", hiding the real state and blocking clearing it | Fixed: shown as "Name (inactive)", so choosing "No head" clears it |
| 4 | nit | Draft detail says "Your reporting manager" even when a rule routes elsewhere or the viewer is not the filer | Recorded: the path is only known at submit; reword when previewing routing before submit |
| 5 | nit | Clicking another rule's Edit discards unsaved changes in the open editor | Recorded: small loss, rules are short; revisit with an unsaved-changes guard |
| 6 | nit | Docs did not say auditors see the rules read-only | Fixed |

# Review record: approval delegation (PR #8)

One round, one fresh reviewer (correctness plus a harm check on the migration), on commit 6e1a840. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Deactivating an approver could move their step to the only person a later finance step needs | Fixed: coverage is checked after the steps move; test covers it |
| 2 | must-fix | The coverage check looked for one finance person even when several finance steps remained | Fixed: the check now asks whether every open step can go to a different person, and submit skips finance steps it cannot fill; tests cover both |
| 3 | must-fix (from PR #6) | Someone could take a finance step and then a later step naming them | Fixed: anyone who approved a step, or is named on a later one, cannot take the current step; test covers it |
| 4 | should-fix | A finance delegate was refused although the person away could take the finance step | Fixed; test covers it |
| 5 | should-fix | Someone covering for others could go away without anyone being told | Fixed: the people they cover are notified; refusing would block leave; test covers it |
| 6 | should-fix | A delegate who became auditor-only was still shown and notified as cover | Fixed; test covers it |
| 7 | should-fix | Approvals moved by a deactivation did not notify the new approver's delegate | Fixed; test covers it |
| 8 | harm | Migrate before deploying; an API rollback needs the new notification type removed first | Recorded in DEVELOPMENT.md |

# Review record: approval reminders and escalation (PR #9)

One round, one fresh reviewer (correctness plus a harm check on the migration and the timer), on commit 3362980. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Someone a claim had moved away from could still decide it by covering for the new approver | Fixed: they are kept out of the list, the decision and the notices; test covers it |
| 2 | must-fix | A step could move to the named approver of a step someone else had approved for them | Fixed: such people are skipped; test covers it |
| 3 | should-fix | Lowering the limit, or an API that was off, could move a claim with no reminder | Fixed: nothing moves until half a limit after its reminder; test covers it |
| 4 | should-fix (harm) | A backlog's reminders fall due together and each email opened its own connection | Fixed: mail uses a pool of five connections; noted in DEVELOPMENT.md |
| 5 | should-fix (harm) | The rollback steps recorded escalations against the wrong person | Fixed: they are set aside in a backup table and restored on re-upgrade; run on the development database and undone |
| 6 | should-fix (harm) | After a rollback and re-upgrade, old clocks would escalate claims at once | Fixed: restore steps restart the clocks |
| 7 | nit | One failed notification stopped the rest | Fixed: each is sent on its own |
| 8 | nit | With frequent restarts and a long interval the check might never run | Fixed: it also runs 30 seconds after starting |
| 9 | self-found (from PR #4) | The mail timeouts were passed where nodemailer ignores them | Fixed with finding 4; test covers it |

# Review record: bulk approval (PR #10)

One round, one fresh reviewer, on commit a4ebfdb. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Someone deactivated, or who lost the Finance role, partway through a batch kept approving finance steps until it ended | Fixed: each decision reads the person's status and roles again inside its transaction; test covers it |
| 2 | should-fix | Managers running batches at the same time got false "changed at the same moment" failures | Fixed: a transaction that Postgres rejects as a clash is tried up to six times; test covers it |
| 3 | should-fix | A batch that failed partway could hide its message or imply unanswered claims were not approved | Fixed: the page says how many got no answer and that some may still be going through |
| 4 | should-fix | "Show more" running during a reload could leave gaps in the list | Fixed: answers from before a reload are ignored, and the button is off while approving |

# Review record: budgets (PR #11)

One round, one fresh reviewer (correctness plus a harm check on the migration and the submit and approve paths), on commit 3369c43. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Finance approving a claim over one budget also cleared it for another budget that filled up later | Fixed: each step records which budgets were signed off, and only those count; test covers it |
| 2 | should-fix | A clash reported by the usage query was not retried and would show as an error | Fixed: the retry now recognises it; test covers it |
| 3 | should-fix | A budget whose owner had left could not be edited without changing the owner | Fixed; test covers it |
| 4 | should-fix | Alerts skipped the department head when the named owner had left | Fixed: they go to the next active person who answers for the budget; test covers it |
| 5 | should-fix | The guide said nothing changes before the first budget, but submitting now saves the filer's department | Fixed: the guide says so |
| 6 | nit | `null` for the control or thresholds gave a server error | Fixed; test covers it |
| 7 | nit | Budget owners, heads and project managers who are only employees had no link to the page | Fixed; test covers it |
| 8 | nit | The page could show one percent less than the alert | Fixed |

# Review record: payment batches (PR #12)

One round, one fresh reviewer (correctness plus a harm check on the migration, single payments and the rollback), on commit ccb6fdf. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Someone taken out while finance had the batch open was silently left unpaid in the record, and could be paid twice | Fixed: the request names everyone finance saw, and a batch that differs is refused; test covers it |
| 2 | should-fix | An old API running beside the new one could leave a batch stuck, and the rollback steps could miss a batch | Fixed: the guide says to stop the old API first and to check for open batches |
| 3 | should-fix | Paid notices could be lost if the API stopped | Fixed: in-app notices are saved with the payment; only emails can still be lost, which is recorded as a decision; test covers it |
| 4 | should-fix | Changing a batch's mode or date left no record | Fixed: it is in each claim's history; test covers it |
| 5 | should-fix | My expenses had no filter for scheduled claims | Fixed |
| 6 | should-fix | A claim scheduled alone has no expected date | Recorded: a batch of one claim gives a date; decision added to the guide |
| 7 | nit | If a claim is scheduled alone at the same instant, its history can name the wrong earlier status | Recorded: affects one label only; the payment is right |
| 8 | nit | The corporate card notice pointed to one list when claims can be in two | Fixed |
| 9 | nit | The same claim sent twice in different letter case gave a misleading message | Fixed; test covers it |
| 10 | nit | Cancelling returns claims to Approved even if they were scheduled before | Recorded as a decision in the guide |
| 11 | nit | People who acted on a claim keep access to it after losing the finance role | Open question for the product owner; the rule is older than this change |

# Review record: bank files (PR #13)

One round, one fresh reviewer (correctness and security plus a harm check on the migration, the new required key and the rollback), on commit a506ca0. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | An admin could put a fixed account number where the bank reads the beneficiary's, and nobody was told | Fixed: text in a layout cannot be an account number or IFSC; finance and admins are told about every change, in the app (saved with the change) and by email; the batch shows who changed the layout and when; each download keeps the layout used. Columns can still be put in the wrong place, so finance must compare with the bank's sample (decision in the guide). Tests cover it |
| 2 | must-fix | The stored SHA-256 of a one-person file could be matched by trying account numbers | Fixed: the fingerprint needs the encryption key and is no longer sent out; the notice no longer holds the IFSC; test covers it |
| 3 | must-fix | A list sent where an object belongs was accepted, and could break the batch pages or leave the payment mode empty | Fixed; test covers it |
| 4 | must-fix | The out-of-date warning disappeared when the batch stopped being paid by bank file | Fixed: it shows however the batch is paid |
| 5 | should-fix | The warning could lead to paying twice if the old file was already uploaded | Fixed: it says to check with the bank first |
| 6 | should-fix | Parallel requests got past the password lockout | Fixed: tries are reserved before the check, as sign-in does, also for changing the password; test covers it |
| 7 | should-fix | The lost-key steps could silently change nothing | Fixed in the guide |
| 8 | should-fix | The guide did not say to switch the API before the web app | Fixed in the guide |
| 9 | nit | Saving bank details was not filtered by company in the query | Fixed |
| 10 | nit | Finance could open the layout page, but had no link to it and its preview failed | Fixed: finance and auditors get a read-only page with the preview, linked from the batch |

# Review record: analytics (PR #14)

One round, one fresh reviewer (correctness and security plus a harm check), on commit cca8914. Fixes land in the commit that adds this section.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Asking for the last days of the year 9999 never ended and crashed the API for every company | Fixed: dates must lie between 2000 and 2099; test covers it |
| 2 | must-fix | One person asking for many reports at once used up the database connections, and other people's pages failed | Fixed: each API instance answers two analytics questions at a time, turns go to whoever has the fewest running, and the page gives up questions it no longer needs. With 20 all-history requests from one person on a million claims, another person's pages answered in under 0.1 s. Budgets now have the same time limit. Tests cover it |
| 3 | must-fix | The reimbursement register took 17 s for a month and failed for a year, on a million claims | Fixed: 0.5 s for a month; a year is refused with the "more than 50,000" message. The cause was a join the planner chose because row-level security hides its statistics |
| 4 | must-fix | "Fullest first" looked at the 50 latest budgets only, so an overspent one could be missing | Fixed: every budget is ranked, in one pass over the claims; test compares 109 budgets with the Budgets page's figures |
| 5 | must-fix | Custom dates could not be typed, and each attempt filled the Back button | Fixed: the dates are a small form with a Show button |
| 6 | must-fix | The guide's speed claim left out the budgets panel and the 500 ms target | Fixed: measured again for all three parts of the page; the guide says which targets are missed |
| 7 | should-fix | "NONE" in other letter case, a zero byte and the year 0 gave a 500 | Fixed; test covers it |
| 8 | should-fix | Signing in lost the bookmarked view | Fixed, for every page |
| 9 | should-fix | Keyboard focus was lost after choosing a bar, and new figures were not announced | Fixed |
| 10 | should-fix | Budgets could briefly show the previous filter's figures undimmed | Fixed |
| 11 | should-fix | Time zones written as offsets moved payment dates the wrong way | Fixed; test covers it |
| 12 | nit | An odd `period` in the address crashed the page; "Last 12 months" skipped 1 March on 29 February; heading levels; an old download error stayed; Escape did not close tooltips | Fixed |
| 13 | harm | The new web app needs the new API | Recorded in the guide: deploy the API first |

# Review record: approving from email (PR #15)

One round, one fresh reviewer (correctness and security plus a harm check on the migration and the shared approval code), on commit 08c4efe. The fixes are in the commit "Fix review findings on approving from email". The reviewer found no way to use a link that was already dead when it arrived, and nothing crossing companies.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Opening a second link in the same tab while the first was being approved showed "Approved" over the second claim | Fixed: an answer about an earlier link is ignored; checked in the browser with a delayed answer |
| 2 | must-fix | Finance got an Approve link for an overrun they must sign off in the app, so it always failed | Fixed: that email has no Approve link, and the page offers no button if the budget fills up later; test covers both |
| 3 | should-fix | Turning email approvals off and on again revived old links | Fixed: turning it off deletes them; test covers it |
| 4 | should-fix | A password change or switch-off during the last milliseconds was not seen | Fixed: the link is checked again inside the decision's transaction; test covers it |
| 5 | should-fix | The guide had no deploy and rollback steps | Fixed |
| 6 | should-fix | Each person told cost two more queries | Fixed: the setting and budgets are read once per claim |
| 7 | nit | Keyboard focus was lost; a refused approval kept its button; one message said "Expense not found"; two comments and one sentence in the guide were too broad | Fixed |
| 8 | nit | `PATCH /company` with nothing in it now answers 200 instead of 400 | Recorded: it changes nothing |

# Review record: notifications on devices (PR #16)

One fresh reviewer read the diff against APR-04, ADM-08 and the project rules, with the harm check because of the migration and the new library. "Fixed" means fixed in the commit "Fix review findings on notifications".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The check on push addresses could be bypassed with characters such as `'` and `;` in the host, which the sending library reads differently, so the API could be pointed at machines inside its own network | Fixed: only plain host names in normal form pass; the reviewer's addresses are in the tests |
| 2 | must-fix | Notifications stayed on screen after signing out on a shared computer, and their Approve buttons still worked | Fixed: each device has its own approval token that ends when the device is removed, and signing out closes what is showing |
| 3 | must-fix | Without push keys the Notifications page still linked to a card that was not there | Fixed: the link shows only when push is set up |
| 4 | should-fix | A claim that came to go over a budget after the notification was sent could be approved from it without a word | Fixed: refused, with a request to open the claim |
| 5 | should-fix | If the browser failed to unsubscribe, the API kept the device, and signing out could wait without limit | Fixed: the API's record goes first; signing out waits at most 5 seconds |
| 6 | should-fix | Pressing Approve on a claim already approved elsewhere said "Not approved" | Fixed: "Nothing was changed", with the reason |
| 7 | should-fix | Messages waiting to be sent had no limit | Fixed: 5,000 per API instance, then dropped with a warning in the log |
| 8 | should-fix | The admin page said the device must be unlocked, which is not true of every phone | Fixed: reworded |
| 9 | should-fix | The test for deactivated people had no device in it, so it proved nothing | Fixed |
| 10 | should-fix | Going back to an older API keeps devices that a later upgrade would send to again | Fixed: a rollback step in the guide |
| 11 | nit | Devices were removed outside the password change's transaction and without the company filter | Fixed |
| 12 | nit | Two keys that do not belong together were accepted at startup | Fixed: refused |
| 13 | nit | One push host missing from the guide; wording that mentioned only email; focus lost after turning a device off; one tab undoing another | Fixed |
| 14 | nit | Two browsers of the same kind have the same name in the list | Recorded: the date and "this device" tell most apart; naming devices can follow if people ask |

# Review record: email library upgrade (PR #17)

One fresh reviewer compared nodemailer 7 and 10 through the app's own mail code in about 30 situations, with the harm check because existing installations are affected. "Fixed" means fixed in the commit "Fix review findings on the email library upgrade".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | should-fix | Version 10 uses IPv6 first, which a mail server that knows only the IPv4 address may refuse | Fixed: in the deployment steps, with the setting that keeps IPv4 |
| 2 | should-fix | The 10-second connection limit now also covers the greeting and TLS, so slow servers that used to work would fail | Fixed: 30 seconds |
| 3 | nit | Mail is lost when a server drops 5 connections in a row; version 7 tried for ever and logged nothing | Recorded: an error in the log is better than silent retries; it is in the deployment steps |
| 4 | nit | The pull request did not name the advisories or the changes in behaviour | Fixed |

# Review record: simultaneous approvals take turns (PR #18)

One round, one fresh reviewer (correctness plus a harm check, because the helper is shared), on commit 928961c. The fixes are in the commit "Fix review findings on taking turns".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Deactivating and editing people used what was read before the wait: two admins could deactivate each other, and waiting claims could go to a former manager | Fixed: the person and the admin's own access are read again inside the transaction, which also closes the older, narrower form of this; tests cover both |
| 2 | must-fix | One stuck query refused every change in the company, and the guide's time limits were not true | Fixed: the next may start after 2 seconds, test with a real row lock; the guide says what is limited and what is not |
| 3 | should-fix | A bulk approval could wait 10 seconds for each claim | Fixed: it stops at the first turn that does not come, or after 18 seconds, and names the claims it left |
| 4 | should-fix | One busy company could hold up the escalation job for all | Fixed: the job moves on to the next company |
| 5 | should-fix | One person sending many changes delays colleagues in the same company | Recorded: a turn normally takes a few hundredths of a second, and nothing is lost; sharing turns per person can follow if it happens |
| 6 | nit | Calling the helper inside itself failed only after 10 seconds, with a misleading message | Fixed: it fails at once |
| 7 | nit | Giving up on a turn looked like an ordinary clash and was not logged | Fixed: its own message, and a warning in the log |
| 8 | nit | Receipt uploads stay in memory while they wait | Recorded: at most 10 MB each for at most 10 seconds |

# Review record: Excel and PDF reports (PR #19)

One round, one fresh reviewer (correctness plus a harm check, because of the new libraries and fonts), on commit 88ed53b. "Fixed" means fixed in the commit "Fix review findings on report files".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The guide gave a typical page count as a maximum, and said every file states what it covers, which the CSV does not | Fixed: wording |
| 2 | must-fix | The Indian full stops । and ॥ printed as empty boxes in PDFs | Fixed, with a test |
| 3 | should-fix | An error while writing a sheet would stop the whole API | Fixed: only that download fails, with a test |
| 4 | should-fix | Ten very long names could run off the page of the PDF summary | Fixed: names there stop after four lines, with a test; registers and Excel have the whole name |
| 5 | should-fix | Two of the largest PDFs at once take about 780 MB of memory | Recorded: 1 GB for each instance is in the deployment steps |
| 6 | should-fix | Waits under half an hour showed as 0 hours in Excel | Fixed: one decimal |
| 7 | should-fix | "Share of spend" was the share of billable spend or of one category on some sheets | Fixed: the headings say which |
| 8 | should-fix | The test that compares with the CSV never downloaded it | Fixed |
| 9 | nit | "Half of 0 claims were quicker"; an empty merchant filter printed over the next line | Fixed |
| 10 | nit | Download buttons ignored clicks silently while busy, and errors did not say which file failed or were lost after a filter change | Fixed |
| 11 | nit | Negative rupees are grouped by thousands in Excel | Recorded: Excel allows too few rules in one number format; the values are right |
| 12 | nit | The CSV file names changed | Recorded: now the same pattern as the other files |

# Review record: scheduled reports by email (PR #20)

One round, one fresh reviewer (correctness plus a harm check, because of the migration and the shared mail, timer and config code), on commit e0a2cca. "Fixed" means fixed in the commit "Fix review findings on scheduled reports".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Claims and waits were counted from the start of a check, so in a long one two API instances could send the same report | Fixed: counted from the real time, with a test |
| 2 | must-fix | A mail server slow to confirm got the same report up to five times, and the person was told it was not sent | Fixed: reports wait 10 minutes for the answer; the guide says when a report can arrive more than once |
| 3 | must-fix | Some refusals by the whole server were treated as one bad message, and one message that broke the connection held up every company | Fixed: judged by what the server refused, two failures in a row end a company's turn and four the check; tested over a real connection |
| 4 | should-fix | A database error just after sending caused a second mail | Fixed: recording is separate and tried four times |
| 5 | should-fix | No limit when an attempt is cut off by a crash | Fixed: given up after five |
| 6 | should-fix | Failed attempts counted against the next period, and the skipped one left no trace | Fixed: each period has its own five; the skipped one is logged and shown |
| 7 | should-fix | Waiting too long for a turn used up an attempt | Fixed |
| 8 | should-fix | The first retry came after 30 minutes, not 15 | Fixed, with a test of the whole schedule |
| 9 | should-fix | The tests did not cover these cases | Fixed |
| 10 | nit | Overdue reports could go out at night; "last sent" was the start of the check; a link promised more than the page does; the card showed nothing while loading and could lose focus | Fixed |
| 11 | nit | Someone signed out who follows the link in a mail lands at the top of the account page | Recorded: the sign-in page cannot see that part of the address |

# Review record: GST details and GST input report (PR #21)

One round, one fresh reviewer (correctness plus a harm check, because of the migration and the shared claim, category and report code), on commit 57c0dbd. "Fixed" means fixed in the commit "Fix review findings on the GST report".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | A claim with the company's own GSTIN as the supplier, entered before the company set it, was "Complete" | Fixed: the report marks it, with a test |
| 2 | must-fix | People filing a claim saw "gst.That is not a valid GSTIN" | Fixed: our own sentences about nested fields stay as they are, except in lists, where the place is needed; with a test |
| 3 | should-fix | Invoice numbers that start again each April were called the same invoice | Fixed: compared within April to March, with a test; the label now says "Same invoice number" |
| 4 | should-fix | INV/26-1 and INV-26-1 were not seen as the same number | Fixed, with a test |
| 5 | should-fix | Changing the amount and the GST at the same moment could store more GST than the amount allows | Fixed: one of the two is refused; the test fails without the fix |
| 6 | should-fix | The form cut off long pasted numbers without a word | Fixed: the API's message shows instead |
| 7 | should-fix | While loading or after an error, old claims stood under the new heading, and there was no way to retry | Fixed: the old list keeps its heading, an error removes it, and there is a Try again button |
| 8 | should-fix | Changing a category or the company's GSTIN changes past reports without a trace | Recorded as a decision; the Excel and PDF files now name the categories not claimed back |
| 9 | should-fix | The report reads the company's whole history each time | Recorded with the measured times: up to 7 seconds with 400,000 claims, under the limit of 20 |
| 10 | nit | Keyboard focus was lost on "Change GST details"; a wrong number in the closed GST section blocked saving without a visible reason; companies not using rupees could open the report; the CSV had no total and named state tax differently; the guide left out one lock and that admins can complete claims | Fixed |
| 11 | nit | Two people in finance can save the same claim's GST one after the other, and the last one wins | Recorded: the history keeps both |
| 12 | nit | The report does not say which other claim has the same invoice number | Recorded: the supplier's claims can be found from Analytics |
| 13 | nit | After a rollback, the old API lets people lower an amount below its GST | Recorded in the rollback note |

# Review record: two-step sign-in (PR #22)

One round, one fresh reviewer (correctness and security, plus a harm check, because of the migration and the change to signing in), on commit 23712d3. "Fixed" means fixed in the commit "Fix review findings on two-step sign-in".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Codes for a new app could be guessed without limit, so a stolen session could take over a setup in progress | Fixed: a key is withdrawn after five wrong codes; the test fails without the fix |
| 2 | must-fix | The guide said nobody is locked out on the first day, but an address mistyped at registration gets no code | Fixed: the deploy steps list the addresses to check and how to correct one |
| 3 | must-fix | The known gaps list still missed requirements | Fixed: gone through again, Must and Should; the table of what is built names the missing fields |
| 4 | must-fix | Someone whose address a stranger registered was told to change a password they never had, under a name the stranger chose | Fixed: the mail says to ignore it, and uses no name; with a test |
| 5 | should-fix | A crash while taking the fifth try could block someone for good | Fixed: the last try and the lock are one update; the test fails without the fix |
| 6 | should-fix | A code typed twice within 30 seconds was called wrong | Fixed: it says to wait for the next one |
| 7 | should-fix | Adding or removing the app left notifications on for other devices | Fixed, with a test |
| 8 | should-fix | Signing in with the last recovery code gave no way to change the app | Fixed: for 15 minutes the password is enough, with a test |
| 9 | should-fix | An address registered without confirming it stays taken | Recorded in the known gaps; it was so before |
| 10 | should-fix | A sign-in already running went on after a password change | Fixed; the test fails without the fix |
| 11 | should-fix | Adding an app asks for the password but not an emailed code | Recorded as a decision |
| 12 | should-fix | A test promised more than it checked | Fixed: it now covers invites, and the shared helper fails when a code is missing or not expected |
| 13 | should-fix | The guide did not say to switch all API instances together | Fixed |
| 14 | nit | The right code sent beside wrong ones could leave the account locked; a role removed between the steps gave a confusing page; an unclear message after an app was removed; sessions that come back after a rollback | Fixed |
| 15 | nit | A session from the same second as a change survives it; a failed mail still counts for the one-minute wait; two people signing in from two tabs share one step; going back after signing in shows "too much time" | Recorded: rare, and none lets anyone in |

# Review record: audit log (PR #23)

One round, one fresh reviewer (correctness and security, plus a harm check, because of the migration and the change to shared request handling), on commit 4694f53. "Fixed" means fixed in the commit "Fix review findings on the audit log".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Cancelling a handover of approvals showed as a change without details | Fixed, with a test |
| 2 | must-fix | Times inside an entry were in the browser's time zone, not the company's | Fixed; checked in Chrome set to London time |
| 3 | must-fix | An older decision still said the app does not record who changes GST settings | Fixed |
| 4 | must-fix | The page and the guide claimed more than is logged; devices that get notifications were left out although they can approve claims | Fixed: devices are logged now, and the guide lists what is not |
| 5 | must-fix | The address test failed at random about 8% of the time | Fixed: it counts up |
| 6 | should-fix | In a big act the payment batch itself could be cut off the page | Fixed: what the act is about comes first; with a test of 60 claims |
| 7 | should-fix | With the API's database login, someone could make the trigger log things that never happened | Fixed: that role may not use the function; the test fails without the fix |
| 8 | should-fix | The migration can block requests and be cancelled by them | Fixed in the guide: stop the API while it runs, and how to recover |
| 9 | should-fix | The guide gave too small a size for an entry | Fixed |
| 10 | should-fix | The test for secrets checked less than it said | Fixed: it compares every column that sounds like a secret with the triggers, so a new one is caught |
| 11 | should-fix | "Refused for the owner too" ignored that an owner can switch triggers off | Fixed in the guide |
| 12 | nit | A removed app showed its recovery codes as changed; clumsy wording when a claim leaves a batch; "the beginning" shown while a filter is on; a data-only restore logs everything again | Fixed; the last one in the guide |

# Review record: category fields and settings (PR #24)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration that updates every company's categories and changes submitting), on commit 67c8ff4. "Fixed" means fixed in the commit "Fix what the review of category fields found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The register loaded a category's fields with every claim: long lists of choices could fill the API's memory | Fixed: fields are read once for each category. 49,000 claims with five lists of 50 choices took 1.3 s and peaked at 428 MB |
| 2 | must-fix | Changing a list's choices left an audit entry that said nothing | Fixed: the kind and the choices are part of the entry, with a test |
| 3 | must-fix | The rollback statement missed claims without a sub-category | Fixed: it finds moved claims through the audit log. Tried on a moved claim and one that stayed |
| 4 | must-fix | Renaming or removing a choice wiped that answer the next time a draft was saved | Fixed: an answer the claim already has stays good, and the form shows it as no longer in the list, with a test |
| 5 | must-fix | A category page opened earlier undid another admin's changes | Fixed: the page sends back the version it was read at, and a newer one gives a clear refusal, with a test |
| 6 | should-fix | Auditors could not see the category settings | Fixed: the Organization and category pages are read-only for them |
| 7 | should-fix | Companies that register during a rollback get no fields or sub-categories | Recorded in the guide: their admins can add them |
| 8 | nit | A number as the name of a sub-category, or half a character in an answer, gave a 500 | Fixed, with tests |
| 9 | nit | The limit on fields was 40 in one place and 60 in another | Fixed: 60 everywhere, with one message |
| 10 | nit | A sub-category could be added beside one with the same name in other capitals | Fixed, with a test |
| 11 | nit | Swapping the names of two sub-categories in one save is refused | Recorded: rare, nothing is lost, and saving in two steps works |
| 12 | nit | Two admins at once could retire the last two categories | Fixed: the check and the change are one serializable transaction, with a test |
| 13 | nit | Repeated key in the audit list, lost keyboard focus after Move up and Remove, and a page description that was hard to read | Fixed |
| 14 | nit | A field retired while someone had the form open made saving fail | Fixed: that answer is left out and the rest is saved, with a test |

# Review record: spending rules (PR #25)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration on the claims table and changes submitting and approving), on commit c804c85. "Fixed" means fixed in the commit "Fix what the review of spending rules found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Leaving the sub-category empty avoided the rules of every sub-category | Fixed: such a claim is told to choose one, with the effect of the strictest of those rules, with a test |
| 2 | must-fix | A merchant such as "--" passed "approved merchants only" | Fixed, with a test |
| 3 | must-fix | Nobody could set a person's grade in the web app, so rules for a grade never applied | Fixed: grade is on the People page, and a rule says when nobody has its grade. The gaps list is corrected |
| 4 | must-fix | Finance could be emptied while a claim still needed it for a rule, and the error then gave advice that did not help | Fixed: that change is refused, and the message names the two ways out, with a test |
| 5 | must-fix | The gaps list left out parts of the BRD's default rules, and "the BRD's examples" claimed too much | Fixed in the guide |
| 6 | must-fix | The guide still said that there is no policy violation rate | Fixed |
| 7 | should-fix | Decided claims still said that finance must approve them | Fixed |
| 8 | should-fix | A test named companies in other currencies but checked none | Fixed: it registers one |
| 9 | should-fix | After going back and coming forward, an old finding could send a corrected claim to finance | Fixed: the guide has a statement that clears them |
| 10 | should-fix | "Once a month" read every claim ever filed in the category | Fixed: only claims dated in that month, or from a year before a billing month |
| 11 | should-fix | The page did not say that a rule for a grade adds to the general one | Fixed |
| 12 | should-fix | Phone numbers appeared in emails, on locked phones and on the signed-out approval page | Fixed: the message leaves the number out |
| 13 | should-fix | Edit and Delete threw away a rule being edited | Fixed: they wait until it is saved or cancelled |
| 14 | should-fix | A failed check looked like a claim without problems | Fixed: the warnings stay and the form says that it could not check |
| 15 | should-fix | Cancel lost the keyboard's place | Fixed |
| 16 | nit | "₹500.00 each. The limit is ₹500.00"; "none" in the audit log; a 500 for the year 9999; an old answer shown for a second; a claim's history not saying why it went to finance; the index also blocks reading | Fixed |
| 17 | nit | Typing a description also checks the rules again | Recorded: it changes nothing and costs about 10 ms |

# Review record: IT spend report (PR #26)

One round, one fresh reviewer, on commit 0bc3428. No migration, so no harm check. "Fixed" means fixed in the commit "Fix what the review of the IT spend report found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Seats of several people, or several products of one merchant, became one subscription at one price | Fixed: a claim that comes before the next payment is due is a subscription of its own, and each line says how many claims it has, with tests |
| 2 | must-fix | A subscription renewed a few days early showed as not renewed, and was later dropped | Fixed: a payment up to 45 days before the renewal date is the renewal, with a test |
| 3 | must-fix | The price came from one claim and the billing cycle from another | Fixed: one-time claims stay apart, and a claim that says nothing about billing only counts as the next payment at a similar price, with tests |
| 4 | must-fix | Leaving the plan out on later claims split or lost the subscription | Fixed, with a test |
| 5 | must-fix | A monthly subscription without claims for months stayed on the list until its renewal date | Fixed, with a test; the guide gives the rule as it is |
| 6 | should-fix | "No new claim" ignored claims that wait for approval | Fixed: it says "no new approved claim" |
| 7 | should-fix | No limit on cloud bills and subscriptions | Fixed: at most 50,000 of each are read. Above that, cloud asks for a shorter period and subscriptions say that only the latest claims were read |
| 8 | should-fix | Excel only, no filters, and no way from the figures to the claims | Links added for claims without a project or department. The rest recorded as a decision in the guide |
| 9 | should-fix | The spreadsheet left out the share with department and project, and the change by month; its test checked no amounts | Fixed |
| 10 | should-fix | The count of claims that say too little included ones already on the list | Fixed |
| 11 | should-fix | "From its last approved claim" was not true of every column | Fixed |
| 12 | should-fix | The test for January compared with nothing | Fixed |
| 13 | nit | Account IDs in other capitals were two accounts; seats were text in the spreadsheet; the heading did not say that only the default categories count | Fixed |
| 14 | nit | "Show more" can stay without adding a claim when one leaves the list meanwhile | Recorded: opening the page again puts it right |

# Review record: missing-receipt declaration (PR #27)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration on the claims and company tables and changes submitting), on commit d29a0e1. "Fixed" means fixed in the commit "Fix what the review of missing receipts found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Whoever approves from the list saw that a receipt was declared missing, but not why | Fixed: the list shows the reason |
| 2 | must-fix | The migration held the company table while it waited for claims, which could stop the app or deadlock with it | Fixed: two migrations, one for each table, and the guide says what to expect |
| 3 | should-fix | The reason stayed when the claim was changed into another purchase | Fixed: another amount, day, merchant or category removes it, and the history says so, with a test |
| 4 | should-fix | After going back and coming forward, a claim with its receipt could still show a reason | Fixed: the guide has a statement that clears them |
| 5 | should-fix | A reason of invisible characters was accepted | Fixed: it needs a letter or number, and characters that reorder text are refused, with a test |
| 6 | should-fix | Saving an unchanged reason left the form open | Fixed |
| 7 | should-fix | Saving, cancelling and taking back lost the keyboard's place, and nothing was announced | Fixed |
| 8 | should-fix | A notification could approve such a claim without room for the reason | Fixed: it opens the claim instead, with a test |
| 9 | nit | The settings card promised something for amounts that need no receipt anyway | Fixed |
| 10 | nit | The notice on a draft did not mention the declaration | Fixed |
| 11 | nit | Tests left out the email link, other companies, sent-back claims and two things at once | Fixed |

# Review record: expense reports (PR #28)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has migrations on the claims table and changes how a claim is submitted and how approvers are told), on commit 1191f04. "Fixed" means fixed in the commit "Fix what the review of expense reports found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The guide said each approver gets one message, but later steps are told claim by claim | Fixed: the guide says so. Grouping those is listed in the gaps |
| 2 | must-fix | The guide said every email asking for approval can have an Approve link, but those about a report never had one, not even with one claim | Fixed: an approver with one claim gets the usual message with the link, and the guide and a decision cover the rest, with tests |
| 3 | must-fix | A claim's history named reports that its approver may not see | Fixed: it leaves out the title, with a test |
| 4 | should-fix | With a slow connection to the database, a large report always failed with an error 500 | Fixed: 20 seconds instead of 5, and a message that can be understood when that is not enough, with a test of the message |
| 5 | should-fix | Putting a claim in a report while the report was deleted could give an error 500 | Fixed: the report is locked against deletion first, with a test |
| 6 | should-fix | Approvers could be sent a title that had just been changed | Fixed: it is read in the same transaction |
| 7 | should-fix | Going back in the wrong order stopped people from filing claims | Fixed: the guide gives the order, and the form opens without a list of reports |
| 8 | should-fix | A new claim for an older report could end up outside it without a word | Fixed: that report is always offered, and an unknown one gives an error |
| 9 | should-fix | The page told finance that claims may be missing, and offered to approve claims that wait for someone else | Fixed: the API says what is complete and what waits for the reader, with a test |
| 10 | should-fix | Tests did not check the Approve link, error codes in a race, a second step or someone who covers | Fixed |
| 11 | nit | Submitting an empty report said that everything is submitted; "Expense report of yours"; a count that could be old; the audit log did not name a deleted report | Fixed |
| 12 | nit | A claim's history does not say that it was filed into a report, or that its report was deleted | Recorded: the audit log says both |
| 13 | nit | Someone who covers for a colleague cannot tell from the message which claims are whose | Recorded: the Approvals list marks them |

# Review record: claims for bills in other currencies (PR #29)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration on the claims table and changes when a notification can approve), on commit 50b2c8b. "Fixed" means fixed in the commit "Fix what the review of other currencies found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Any edit asked for the rate again, so a service that was down refused the edit or lost the stored rate, and a corrected rate changed the amount | Fixed: the rate stays until the currency or date changes, in the API and the form, with a test. The service also gets 10 seconds instead of 4 |
| 2 | must-fix | A merchant's name with a line break could forge the line "converted at the day's rate" in emails and notifications | Fixed: the name has to be on one line, and names saved earlier are put on one line in messages, with a test |
| 3 | should-fix | Rates were cut to 8 decimals, which changed amounts of very small currencies | Fixed: 14 decimals, written out in full, with a test |
| 4 | should-fix | An amount far below the rate was not marked | Fixed: more than 5% either way is, with a test |
| 5 | should-fix | The GST fields did not say that they are in rupees | Fixed |
| 6 | should-fix | The guide did not say that the migration waits for the claims table | Fixed |
| 7 | should-fix | After going back and coming forward, a claim could show the rate of another day | Fixed: the guide has a statement that clears those |
| 8 | should-fix | The form could show an amount 0.01 off what is saved | Fixed: it multiplies exactly, as the API does |
| 9 | nit | The 5% was compared after rounding | Fixed, with a test |
| 10 | nit | The new columns are in the middle of the CSV register, and the rate is text in Excel | Recorded: columns go beside what they explain, as earlier ones did, and have headings to read them by. Rates need more decimals than the amounts format |
| 11 | nit | The page behind the email link did not stress an odd amount; the rate was not announced to screen readers; without a date the form kept "looking up" | Fixed |

# Review record: people from a file (PR #30)

One round, one fresh reviewer (correctness and security), on commit c06e97e. "Fixed" means fixed in the commit "Fix what the review of adding people from a file found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | An Excel file of a few KB, with many cells that point to one long text, could block or crash the API | Fixed: a cell is cut at 500 characters, and a shared text is cleaned once, with a test |
| 2 | must-fix | A manager's code was not found when the manager is here already and only the file has their code | Fixed, with a test. A code that the file and the app give to different people is a problem on that row |
| 3 | must-fix | The check did not show everyone's roles: only 100 rows, and not who becomes a manager | Fixed: it lists all rows, with the Manager role, and the people here who become managers |
| 4 | must-fix | Columns after the 50th were left out without a word | Fixed: 500 columns, and a file with more is refused, with a test |
| 5 | should-fix | Codes that Excel shows with zeros in front lost them | Fixed for formats of zeros, also with a text in front, with a test |
| 6 | should-fix | Failed formulas such as #N/A were saved as text | Fixed: a problem on that row, with a test |
| 7 | should-fix | Deactivated people counted as already here | Fixed: they are listed by name, with a test |
| 8 | should-fix | Sign-in codes waited behind a large import's invites | Fixed: those go over connections of their own |
| 9 | should-fix | The page could say that the file was not sent after people were added | Fixed |
| 10 | should-fix | A heading with a line break hid the separator of semicolon and tab files | Fixed, with a test |
| 11 | should-fix | Files that start with `sep=;` were refused | Fixed, with a test |
| 12 | should-fix | Tests left out someone here who becomes a manager, and the cases above | Fixed |
| 13 | nit | Cancelling the choice of a file left the old result | Fixed |
| 14 | nit | The page did not say that only the first visible sheet is read | Fixed |
| 15 | question | Should invites be limited for each company and day? | Open, for the product owner: listed in the gaps |

The author also found, while trying it out, that the Manager role was missing in the check (part of 3).

# Review record: more spending rules (PR #31)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration and changes what a claim check accepts), on commit f946c41. "Fixed" means fixed in the commit "Fix what the review of more spending rules found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The limit a day refused a claim exactly on it when bills were shared by three | Fixed: the sum is rounded before it is compared, with a test |
| 2 | must-fix | A rule that depends on an answer spoke up for an empty answer even when the claim could not break it, or the rule was at rest | Fixed: only when the claim would break it for some answer, with tests. Rules at rest no longer ask for a sub-category either |
| 3 | must-fix | Meals for each person in a day could not be capped without counting cabs, or giving team and overtime meals a cap each | Fixed: a rule can be for several sub-categories, which count together, with a test |
| 4 | should-fix | Renaming a choice silently changed the rules that use it | Fixed: refused while an active rule uses it, with a test, and the list marks choices that are gone |
| 5 | should-fix | Trying amounts in the form shows what colleagues claimed for a client in total | Recorded in the decisions: a live check cannot avoid it, and it does not say whose claims they are |
| 6 | should-fix | After going back and coming forward, a condition could come back without anybody seeing it | Fixed: the guide's statement takes the conditions away |
| 7 | should-fix | A page from before the update could take a condition away | Fixed: such a change is refused, with a test |
| 8 | should-fix | A client spelt in two ways gets two yearly limits, and nothing said so | Recorded in the decisions, and the form says so |
| 9 | nit | Choices made of signs only could not be used in a rule | Fixed |
| 10 | nit | The message listed every allowed answer | Fixed: the first five |
| 11 | tests | Two colleagues at once, blocking on submit, and the new columns in the audit log were not tested | Fixed |

# Review record: bills that jump and times of the day (PR #32)

One round, one fresh reviewer (correctness and security, plus a harm check, because it has a migration and a new default rule), on commit 4770f76. "Fixed" means fixed in the commit "Fix what the review of jump and time rules found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The guide let an older API run beside the new one, where it fails for companies that register meanwhile, because they start with the rule for cloud bills | Fixed: the guide says to stop every older one first, and why |
| 2 | should-fix | A report with two months of one account, paid on the same day, could be submitted later month first, so the jump was missed | Fixed: claims go in the order of the months they are for, with a test |
| 3 | should-fix | Trying amounts in the form shows what was filed for an account the month before | Recorded in the decisions, as for the yearly limit for a client |
| 4 | should-fix | An account ID written with another word in it counts as a first bill, and nothing said so | Recorded in the decisions, and the form says so |
| 5 | should-fix | Not tested: sent-back and rejected bills, rules for some sub-categories, what is kept on submit or stops it, and a required time | Fixed |
| 6 | nit | Two searches for each check | Fixed: one |
| 7 | nit | A rule about times without a sub-category asks for a time on meals too, and nothing said so | Fixed: the form says so |
| 8 | nit | "From" and "To" did not say what they are about | Fixed: "Allowed from" and "Allowed until" |

# Review record: server installation (PR #33)

One round, one fresh reviewer (correctness and security, plus a harm check, because it is a deploy step), on commit b692373. "Fixed" means fixed in the commit "Fix what the review of the server installation found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The update changed the database before its backup, beside the older API | Fixed: the app stops, then the backup, then the change. The trial now has an update that changes the database |
| 2 | must-fix | The server and the development setup had the same project name, so a command in the wrong folder replaced the database container | Fixed: another name, and the guide says where to run the commands |
| 3 | must-fix | After a restore from copies with another owner, no receipts could be added | Fixed, and in the trial |
| 4 | must-fix | A restore left damaged receipts as they were | Fixed: each file is compared with the checksum from its upload, also by `backup check`, and in the trial |
| 5 | must-fix | A mistyped file name or a failed restore left the app stopped | Fixed: the name is looked up first, and the app starts again after a failure. The name is in the trial, the failure is not |
| 6 | must-fix | Three statements in the guide were not true: what can be lost, "healthy" for the proxy, and that the trial removes everything | Fixed; setup now also tries the public address |
| 7 | should-fix | A restore brought deleted receipts back for good | Fixed: only files that the restored database knows, and in the trial |
| 8 | should-fix | Failing copies of receipts could fill the disk | Fixed: a failed backup leaves nothing, and none is made with less than 1 GB free |
| 9 | should-fix | The copy to another place needs root, and the guide did not say so | Fixed, with a command |
| 10 | should-fix | Signs such as # in the mail password stopped the installation | Fixed: setup asks for the parts and writes the address itself |
| 11 | should-fix | Without openssl the keys were empty | Fixed |
| 12 | should-fix | Security updates of Caddy, Postgres and Node never came | Fixed: with each update |
| 13 | should-fix | Visitors over IPv6 could get an address of the server in the audit log | The guide asks for an IPv4 address only |
| 14 | should-fix | Two backups at once could break each other | Fixed: the second waits |
| 15 | nit | The check of a new dump did not read all of it | Fixed |
| 16 | nit | The database password was in the process list for a moment | Fixed |
| 17 | nit | An update removed unused images of other projects | Fixed |
| 18 | question | Is it fine for the pilot that names, claims and receipts are not encrypted by the app itself? | Open, for the product owner. The guide asks for an encrypted disk, which is what the BRD's encryption at rest needs at least |

# Review record: setup guide and company details (PR #34)

One round, one fresh reviewer (correctness, security, accessibility and true texts, plus a short harm check of the migration), on commit 4f0915f. "Fixed" means fixed in the commit "Fix what the review of the setup guide found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Saving company details did not look again whether the caller is still an admin | Fixed, with a test |
| 2 | must-fix | "Everything is saved as you go" was not true | Fixed: the text says each form is saved by its button, and leaving a changed form asks first |
| 3 | must-fix | The focus moved after a fixed 50 ms, so possibly before the new step was there, and not at all with the browser's Back | Fixed: it moves when the step changes |
| 4 | must-fix | The guide promised a link back that is gone once the setup is finished | Fixed: said only while it is there |
| 5 | must-fix | The last step said people can file claims while their manager had not joined | Fixed: it names them |
| 6 | must-fix | The guide showed limited rules as if they were for everyone | Fixed: same wording as on their own pages |
| 7 | must-fix | Texts about a new company also appeared in an older one, and one pointed to a list that the guide does not have | Fixed |
| 8 | must-fix | "Everyone in the company can see it" had no page behind it | Fixed: the account page has what a bill needs |
| 9 | must-fix | Four statements in the development guide were not true | Fixed |
| 10 | should-fix | Saving put back what another admin had changed meanwhile | Fixed: only changed fields are sent |
| 11 | should-fix | Chrome does not list Asia/Kolkata | Fixed |
| 12 | should-fix | Quick clicks on categories were ignored | Fixed: they are saved one after another |
| 13 | should-fix | The focus was lost after adding the approval rule | Fixed |
| 14 | should-fix | The People page could show an invite link that a newer one had replaced | Fixed: the page keeps only the latest |
| 15 | should-fix | A budget made at the same moment could get the old fiscal year | Fixed: both take turns. No test for the moment itself |
| 16 | should-fix | The deploy note left out the wait for `Tenant` | Fixed |
| 17 | should-fix | The Organization page opened, with errors, for employees who typed its address | Fixed |
| 18 | should-fix | A tab in an address was refused with an unclear message | Fixed, with a test |
| 19 | nit | Two lists with the same id on the People page | Fixed |
| 20 | nit | A hint spoke of numbers that other countries do not see | Fixed |
| 21 | nit | The step and the card have nearly the same heading | Fixed for company details. The cards for departments and projects keep theirs, as the Organization page needs them |
| 22 | nit | A stray space | Fixed |

# Review record: cost centres, project dates, people's fields and the registration switch (PR #35)

One round, one fresh reviewer (the same scope as above, plus a short harm check of the migration and the server installation), on commit 3b09baa. "Fixed" means fixed in the commit "Fix what the review of the new fields found".

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | Changing a project did not look again whether the caller is still an admin | Fixed, and for categories too, which had the same gap |
| 2 | must-fix | The rule about what runs before a tenant is known left out the question whether registration is open | Fixed |
| 3 | must-fix | `setup.sh` always said that only the first company can register | Fixed: only with `first`, and it speaks of restoring a backup first |
| 4 | must-fix | "The expense register shows it for every claim" was not true, and the form spoke of the person's department instead of the claim's | Fixed: the texts name the Excel and CSV registers and the claim's department |
| 5 | must-fix | An update of a server closes registration without saying so | Fixed in both guides |
| 6 | should-fix | A mistyped email address at the first registration locks the installation | Fixed: the server guide has the way out |
| 7 | should-fix | The new column moved the later ones in the CSV | Fixed: it is the last one |
| 8 | should-fix | The migration could end in a deadlock with a register that is being made | It locks the tables in the order of that query, which makes it unlikely. The guide has the command to try again |
| 9 | should-fix | Adding a cost centre cleared what was typed for a department | Fixed |
| 10 | should-fix | The registration page took the form away without saying so | Fixed: it waits for the answer, and the message gets the focus |
| 11 | should-fix | The name of a cost centre could not be corrected | Fixed: "Rename" |
| 12 | should-fix | The API accepted a cost centre that is out of use | Fixed, with a test |
| 13 | nit | An empty date counted as outside the project | Fixed |
| 14 | nit | Closed projects and unused cost centres were not marked in two lists | Fixed |
| 15 | nit | Pasted phone numbers with special spaces, hyphens or dots were refused | Fixed, with a test |
| 16 | nit | The description of the Organization page left out cost centres | Fixed |
