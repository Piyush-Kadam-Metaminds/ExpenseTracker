# Pilot test, Friday 18 December 2026

One pass through the whole app on the pilot server, by role, before the pilot company starts. Each step says what to do and what should happen. Write down anything else that happens, with the time, so it can be found in the server log. Fix only what blocks the pilot; the rest goes on the list for after.

Use six people, and one more for step 4.11, with real mailboxes you can read: an admin, finance, a manager, two employees who report to the manager (Asha and Ravi below), and an auditor. For step 1.5, their addresses must be in the pilot's Google Workspace domain or Microsoft Entra tenant, and you need one more account from another domain. Have a phone ready for the authenticator app and for notifications. Use JPEG or PNG photos: an iPhone set to "High efficiency" takes HEIC, which is attached but not read.

The company you register here is the pilot company's: with `COMPANY_REGISTRATION=first` there is room for one. Use the pilot company's real name and details, and delete the test claims afterwards, or register it on a server you will set up again.

## 0. Before the day

| Done | What | How to tell it works |
| --- | --- | --- |
| [ ] | The server runs `deploy/setup.sh` with the pilot domain, and `deploy/smoke-test.sh` passed in CI on the commit you install | `https://<domain>` shows the sign-in page with a valid certificate |
| [ ] | Mail goes out from the pilot domain (SPF and DKIM set) | Step 1.1's sign-in code reaches the admin's mailbox, not spam. Check a Gmail and an Outlook address in step 1.4 |
| [ ] | `RECEIPT_READING=anthropic` and `ANTHROPIC_API_KEY` are set, if the pilot reads receipts | Step 3.2 |
| [ ] | The Google and Microsoft apps are registered as `docs/SERVER.md` says, if the pilot uses them | Step 1.5 |
| [ ] | `COMPANY_REGISTRATION` is `first` | Step 1.7 |
| [ ] | Backups run (`docker compose exec backup backup check`, `docs/SERVER.md`) | Step 7 restores one |

## 1. Admin: company, people, sign-in

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 1.1 Register the company | The setup guide opens. Signing in again asks for a code from email after the password (admins always do), then shows My expenses with a line leading back to the guide |
| [ ] | 1.2 Go through the guide: details with PAN and GSTIN, two departments with cost centres, a project, categories, an approval rule (manager, then finance above an amount), a spending rule | Each step saves; skipping one and coming back works. The line at the top leads back until the guide is done |
| [ ] | 1.3 On the Organization page, set the lost-receipt amount (the "Lost receipts" card) to 1,000 | Saved. Until it is set, a claim that needs a receipt cannot go without one (step 3.4) |
| [ ] | 1.4 Invite the manager by the form. Add the others from a CSV with Name, Email, Department, Manager, Phone, Cost centre, Projects, Roles; Asha and Ravi in different departments | The preview shows every row and its problems; after fixing them, everyone is added and gets an invite. Each person accepts and sets a password; finance is asked for a code |
| [ ] | 1.5 On the Organization page, enter the Google Workspace domain or Microsoft Entra tenant ID. Sign in with Google or Microsoft as Asha, then as finance, then with the account from another domain | Asha is in. Finance is asked for the code. The other account is refused |
| [ ] | 1.6 Enter a wrong password five times for Ravi, then the right one | Each try says the same: email or password is incorrect, with the lockout rule. The right password is refused too for 15 minutes. A reset by email works and signs out his other sessions |
| [ ] | 1.7 In a private window, try to register another company | Refused: registration is closed |

## 2. Everyone: account page

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 2.1 Asha and Ravi enter bank details | Only the last four digits show; an email says they changed |
| [ ] | 2.2 Finance sets up the authenticator app and saves the recovery codes. Sign in once with a recovery code | The next sign-in asks for an app code; the recovery code works once |
| [ ] | 2.3 The admin resets finance's authenticator app on the People page | Finance gets codes by email again |
| [ ] | 2.4 The manager turns on notifications on their phone | Step 3.1 makes the phone show the claim, with Approve |

## 3. Employees: claims

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 3.1 Asha files a claim by hand with a receipt photo, below the approval amount, in an IT category such as software; submit | It waits for the manager, who gets an email, a notification on the phone and one in the app's list |
| [ ] | 3.2 Ravi starts a claim from a receipt: a real rupee bill with GST, then a large phone photo (JPEG, under 10 MB), then a blurry one | The form fills in merchant, date, amount, category and GST, and the receipt is attached. The blurry one says it could not be read and the form stays usable |
| [ ] | 3.3 A claim in US dollars | It converts at the day's rate, or takes the amount paid |
| [ ] | 3.4 A claim above the category's receipt limit without a receipt, with the reason it is lost: once under 1,000, once over | Allowed under 1,000, refused over it |
| [ ] | 3.5 A claim that breaks the spending rule | The form shows what is wrong while it is filled in, and the approver sees the rule broken |
| [ ] | 3.6 Asha makes an expense report of three claims for one trip and submits it | All three go together, or none, with what is missing on which |
| [ ] | 3.7 A claim above the amount that needs finance | Waits for the manager, then finance |

## 4. Manager and finance: approvals and payment

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 4.1 The manager approves 3.1 from the Approve button on the phone | Approved without opening the app; Asha is told |
| [ ] | 4.2 The manager approves one of Ravi's claims from the email link, without signing in | Approved; Ravi is told |
| [ ] | 4.3 The manager sends one claim back with a comment; the employee corrects and resubmits. The manager rejects another | The history shows each step; the rejected claim cannot be submitted again |
| [ ] | 4.4 The manager approves several at once from the Approvals list | Each one is approved; any that could not be say why |
| [ ] | 4.5 The manager delegates to the admin for two days; Ravi submits a claim | The admin sees it "for <manager>" and can decide; the history says so. Cancel the delegation afterwards |
| [ ] | 4.6 Finance approves 3.7 | It goes to the payouts |
| [ ] | 4.7 The admin sets the bank file layout from the bank's sample (Admin, Bank file layout) | The preview matches the sample |
| [ ] | 4.8 Finance makes a NEFT batch for Asha and Ravi, downloads the bank file, marks it paid with a reference. Then makes a batch of one ticked claim, and makes and cancels another | They see the expected date, then paid. The file matches the bank's sample. A cancelled batch puts its claims back in the payouts |
| [ ] | 4.9 On the Approval rules page, set the approval limit to 2 hours (the shortest). Leave one claim waiting for 3 hours. Put it back to 48 afterwards | The new limit applies to every claim waiting. The approver is reminded after about 1 hour; about an hour after that, the claim moves to their manager or an admin, with the move in its history. The check runs every 15 minutes, so allow that much more |
| [ ] | 4.10 The admin turns approving from email off, then on, and tries an Approve link sent before | The old link no longer works |
| [ ] | 4.11 The admin invites a temporary team lead who reports to the manager and makes them Ravi's manager. Ravi submits a claim; the admin deactivates the team lead, then sets Ravi's manager back | The waiting claim moves to the manager. Deactivating cannot be undone, so never try it on a real person |

## 5. On a phone

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 5.1 Asha files a claim with a photo from the camera, in the phone's browser | The page fits the screen; the photo attaches |
| [ ] | 5.2 The manager approves it from the notification | Approved without opening the app. (No Approve button appears for a claim that would go over a budget, so this comes before step 6.1) |

## 6. Finance, admin and auditor: reports

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 6.1 Set a monthly budget for Ravi's department below what was approved there | The Budgets page and the Overview show it overspent. A new claim from that department shows the overrun to its approvers |
| [ ] | 6.2 Open Analytics, the GST input report, the IT spend report and the Overview | Analytics and the GST report count approved claims only: they agree with the approved claims of steps 3 to 5. The IT spend report shows the software claim of 3.1 (it reads cloud, software, development tools and hardware) |
| [ ] | 6.3 Download the register as Excel and CSV | It opens in Excel with the cost centre column |
| [ ] | 6.4 As the auditor: open claims, the audit log and the reports; try to approve or edit | Can read everything, cannot change anything |
| [ ] | 6.5 Open the audit log as the admin | Sign-ins and the changes to claims, payments, people and settings above are there, with who, when and the address. Moves the app made itself, such as the escalation of 4.9, have no person. Notifications are not logged |
| [ ] | 6.6 On the Organization page, the receipts read with AI | The readings match step 3.2 |

## 7. Backup

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 7.1 Restore the latest backup on another machine with `deploy/restore.sh` | The claims, receipts and people of this test are there |

## Record

| Step | Time | What happened | Blocks the pilot? | Fixed in |
| --- | --- | --- | --- | --- |
| | | | | |
