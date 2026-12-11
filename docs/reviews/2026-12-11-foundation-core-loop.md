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
