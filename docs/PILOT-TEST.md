# Pilot test, Friday 18 December 2026

One pass through the whole app on the pilot server, by role, before the pilot company starts. Each step says what to do and what should happen. Write down anything else that happens, with the time, so it can be found in the server log. Fix only what blocks the pilot; the rest goes on the list for after.

Use five people with real mailboxes you can read: an admin, finance, a manager, two employees (one of them reports to the manager). An auditor is optional. Have a phone ready for the authenticator app and for notifications.

## 0. Before the day

| Done | What | How to tell it works |
| --- | --- | --- |
| [ ] | The server runs `deploy/setup.sh` with the pilot domain, and `deploy/smoke-test.sh` passed in CI on the commit you install | `https://<domain>` shows the sign-in page with a valid certificate |
| [ ] | Mail goes out from the pilot domain (SPF and DKIM set) | A password reset reaches a Gmail and an Outlook address, not in spam |
| [ ] | `RECEIPT_READING=anthropic` and `ANTHROPIC_API_KEY` are set, if the pilot reads receipts | One receipt is read (step 3.2) |
| [ ] | The Google and Microsoft apps are registered as `docs/SERVER.md` says, if the pilot uses them | Step 1.5 |
| [ ] | `COMPANY_REGISTRATION` is `first`, so only the pilot company can register | A second registration is refused |
| [ ] | Backups run, and one was restored on another machine | `deploy/restore.sh` brings back the claims of step 3 |

## 1. Admin: company, people, sign-in

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 1.1 Register the company. Sign in again | You enter a code from email after the password (admins always do). The setup guide opens |
| [ ] | 1.2 Go through the guide: details with PAN and GSTIN, two departments with cost centres, a project, categories, an approval rule (manager, then finance above an amount), a spending rule | Each step saves; skipping one and coming back works. The line at the top leads back until the guide is done |
| [ ] | 1.3 Invite the manager by the form. Add the others from a CSV with Name, Email, Department, Manager, Phone, Cost centre, Projects, Roles | The file's preview shows every row and its problems; after fixing them, everyone is added and gets an invite |
| [ ] | 1.4 Each person accepts their invite and sets a password | They land on their claims. Finance is asked for a code |
| [ ] | 1.5 On the Organization page, enter the Google Workspace domain or Microsoft Entra tenant ID. Sign in with Google or Microsoft as the employee, then as finance | The employee is in. Finance is asked for the code. An account from another domain is refused |
| [ ] | 1.6 Enter a wrong password five times for one employee | The sixth try says the account is locked for 15 minutes. Reset by email works and signs out other sessions |

## 2. Everyone: account page

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 2.1 Each employee enters bank details | Only the last four digits show; an email says they changed |
| [ ] | 2.2 Finance sets up the authenticator app and saves the recovery codes | The next sign-in asks for an app code |
| [ ] | 2.3 The manager turns on notifications on their phone | A test claim in step 3 makes the phone show it, with Approve |

## 3. Employee: claims

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 3.1 New claim by hand with a receipt photo, below the approval amount; submit | It shows as waiting for the manager, who gets an email and a notification |
| [ ] | 3.2 New claim from a receipt (a real rupee bill with GST, and a large phone photo) | The form fills in merchant, date, amount, category and GST; the receipt is attached. A blurry photo says it could not be read and the form stays usable |
| [ ] | 3.3 A claim in US dollars | It converts at the day's rate, or takes the amount paid |
| [ ] | 3.4 A claim above the receipt limit without a receipt, with the reason the receipt is lost | Allowed up to the admin's amount, refused above it |
| [ ] | 3.5 A claim that breaks the spending rule | The form shows what is wrong while it is filled in, and the approver sees the rule broken |
| [ ] | 3.6 An expense report of three claims for one trip; submit | All three go together, or none with what is missing on which |

## 4. Manager and finance: approvals and payment

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 4.1 The manager approves 3.1 from the email link, without signing in | The claim is approved; the employee is told |
| [ ] | 4.2 The manager sends one claim back with a comment; the employee corrects and resubmits | The history shows both |
| [ ] | 4.3 The manager approves several at once from the Approvals list | Each one is approved; any that could not be say why |
| [ ] | 4.4 The manager delegates to the other employee for two days | The delegate sees "for <manager>" and can decide; the history says so |
| [ ] | 4.5 Finance approves the claim above the amount | It goes to the payouts |
| [ ] | 4.6 Finance makes a NEFT payment batch, downloads the bank file, marks it paid with a reference | The employee sees the expected date, then paid. The file opens in the bank's format (check with the bank's sample) |
| [ ] | 4.7 Leave a claim waiting past the approval limit (set it to 2 hours, the shortest, for the test) | The approver is reminded halfway; at the limit it moves up, with the move in its history |

## 5. Finance, admin and auditor: reports

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 5.1 Set a monthly budget for a department below what was approved | The Budgets page and the Overview show it overspent |
| [ ] | 5.2 Open Analytics, the GST input report, the IT spend report and the Overview | The numbers agree with the claims of step 3 |
| [ ] | 5.3 Download the register as Excel and CSV | It opens in Excel with the cost centre column |
| [ ] | 5.4 As the auditor: open claims, the audit log and the reports; try to approve or edit | Can read everything, cannot change anything |
| [ ] | 5.5 Open the audit log as the admin | Every step above is there, with who, when and the address |
| [ ] | 5.6 On the Organization page, the receipts read with AI | The count matches the readings of step 3.2 |

## 6. On a phone

| Done | Do | Should happen |
| --- | --- | --- |
| [ ] | 6.1 File a claim with a photo from the camera, in the phone's browser | The page fits the screen; the photo attaches |
| [ ] | 6.2 Approve from the notification | Approved without opening the app |

## Record

| Step | Time | What happened | Blocks the pilot? | Fixed in |
| --- | --- | --- | --- | --- |
| | | | | |
