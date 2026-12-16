# Review: pages a role cannot open, PR #43

One review by a fresh reviewer, given the diff, the requirement and the API's role rules.

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | must-fix | The `/admin` area sent finance away from the bank file layout page, which the API lets finance and auditors read | Fixed: `/admin/bank-file` is its own area for admins, finance and auditors |
| 2 | must-fix | `approves` and `seesBudgets` are read once at sign-in, so someone who became an approver or a budget owner meanwhile was sent away from Approvals or Budgets; those pages never showed the permission error | Fixed: the check uses roles only |
| 3 | nit | The approve-by-link page's "back" link to Approvals bounced an approver without the manager role | Fixed by 2 |
| 4 | open question (API, product) | Another person's claim at `/expenses/<id>` answers "Expense not found" to the next person signing in | Recorded: a per-claim answer, not the role error; whether to send them elsewhere is a product decision |

Checked in a headless browser against the local app after the fixes: dev@demo.test from `next=/overview` lands on My expenses and still opens Approvals, Budgets, Analytics, New expense, Expense reports, Account and Notifications, while Payouts, a batch, People, Setup and Bank file go to My expenses; employee@demo.test stays on Approvals; finance@demo.test (with its emailed code) opens Bank file, Payouts and Overview and is sent away from People; auditor@demo.test opens People, Overview, Payouts and Audit log.
