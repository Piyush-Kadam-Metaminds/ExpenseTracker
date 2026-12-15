# Development guide

The product requirements live in the BRD (README on the `docs/brd-readme` branch, and the live doc on claude.ai). This guide covers running and changing the code.

## What is built

The first slice of version 1: the foundation and the core expense loop, and the first AI feature, reading receipts.

| Area | What works | BRD IDs |
| --- | --- | --- |
| Login and registration | Company self-registration, which can be closed or kept to the first company, email + password login, 12-character minimum, 15-minute lockout after 5 failed attempts, invite emails, password reset by email, change password; a password change or reset signs out every other session | AUTH-01 (for people who register a company, or are invited to finance or as an admin), AUTH-04 (no breach check yet), AUTH-05, AUTH-06 |
| Google and Microsoft sign-in | When the installation has an app with Google or Microsoft, people can sign in with their work account instead of a password, but only if they have an account here and only from the Google Workspace domain or Microsoft Entra tenant their admin has named on the Organization page. Someone invited sets a password with their invite first. Finance and admins still enter a code after it | AUTH-02 (no user sync from the directory yet) |
| Two-step sign-in | Finance and admins always enter a code after their password: one we email, or from an authenticator app they set up on the account page. Everyone else can set up the app too. Ten recovery codes cover a lost phone, and another admin can reset the app on the People page. Registering a company, and accepting an invite to finance or as an admin, ends with the emailed code, so the address is known to work. Five wrong codes block signing in for 15 minutes and warn the person by email | AUTH-03 |
| Organization | Company profile with registered name, PAN, GSTIN, address, fiscal year and time zone; departments, projects with client, billable flag, first and last day; cost centres for departments and people, shown in the Excel and CSV registers | ORG-01, ORG-04, ADM-02 |
| Setup guide | After registering, the admin goes through company details, departments with cost centres, people, projects, categories, approvals and spending rules. Every step saves on its own and can be skipped; a line on every page leads back until the guide is finished, and it stays on the Organization page | ORG-02 |
| Employees | Invite, edit, phone number, cost centre, the projects each person works on, roles, reporting manager, deactivate (pending approvals move to the person's own manager). Admins can add up to 1,000 people at once from a CSV or Excel file, with the same fields: the People page first shows who would be added with their roles, and what to correct on which row, then adds everyone and emails their invites, or nobody while a row has a problem | EMP-01, EMP-02, EMP-03, EMP-04, EMP-06 |
| Expenses | Create and delete drafts, edit drafts and sent-back claims, submit, status tracking, full history (a submitted claim can no longer be deleted). A bill in another currency is converted at the day's exchange rate, or the person enters what they paid; approvers see both | EXP-01, EXP-03, EXP-11, EXP-12 |
| Expense reports | Claims that belong together, such as one trip or one month, under a title of the person's own, with their total and dates. Up to 50 claims, submitted together: all of them, or none with what is missing on which. The first approver of each claim gets one message for all of theirs and can approve them together; later steps are told claim by claim. Every claim keeps its own approval, rules and payment | EXP-04 |
| Receipts | JPG, PNG, HEIC, PDF up to 10 MB, type checked from file contents, SHA-256 stored, receipt required above a per-category limit (default 500 in the company's base currency). Up to an amount that admins set on the Organization page, a claim whose receipt is lost can go without it, with a reason that approvers, the history and the register show | RCP-01, RCP-06, RCP-07 (local disk, not write-once yet) |
| Reading receipts | When the installation turns it on, a new claim can start from a receipt: Claude reads the photo or PDF and fills in the merchant, date, amount and currency, category, a short description, and the GSTIN, invoice number and GST. The person sees which fields were filled and what the receipt lists, checks them and saves, with the receipt attached. When it cannot be read, they fill in the claim as before | RCP-04, EXP-02 (not HEIC photos, photos over 50 million pixels or PDFs over 5 pages yet; no learning from corrections; AI use is counted per company, without a limit per month or a price) |
| Approvals | Multi-level chains from admin rules matched on amount, category, department, project and grade; steps are reporting manager, project manager, department head, finance or a named person. Steps nobody fills, the filer, or a repeat approver are skipped with the reason shown. Without a matching rule the reporting manager approves. Approve, send back or reject (comment required for the last two); nobody approves their own claim. Admins manage rules on the Approval rules page (auditors see it read-only) and set department heads and project managers on Organization; each claim shows its approval path | APR-01, APR-02, APR-03, APR-09 |
| Delegation | From the account page, an approver hands their approvals to a colleague between two dates; admins can do it for anyone. The delegate sees and decides claims waiting on that person by name, marked "for X", and the history says who they acted for. Cancelled or ended delegations give no access | APR-05 |
| Bulk approval | Tick claims in the Approvals list and approve them together, with an optional shared comment. Each is checked, recorded and notified as if approved alone; the ones that could not be approved are listed with the reason | APR-04 |
| Approving from email | An email asking someone to approve one claim carries an Approve link that needs no sign-in, unless they would be signing off an overrun for finance, which is done in the app. It opens a page showing the claim, any budget it would overrun and one Approve button. The link works for 3 days, only for that person, that step and that submission, and stops when the claim changes or moves on, the person's password changes, or an admin turns email approvals off on the Approval rules page. The history says the approval came from an email link. Rejecting and sending back need a sign-in | APR-04 |
| Notifications on devices | On the account page, anyone can turn notifications on for the phone or computer they are using. They get the same notices as by email, and a claim waiting for approval has an Approve button that approves it at once, without opening the app; a message about several claims leads to them instead. The button is left out when the claim goes over any budget, breaks a spending rule, has no receipt for a stated reason, or has an amount more than 5% off its exchange rate or without one, and refuses if it has come to since, or when an admin has turned off approving without signing in. Signing out, or a new password, turns them off. Without push keys the feature is hidden | APR-04, ADM-08 (push channel only) |
| Reminders and escalation | The approver is reminded halfway through the company's limit (48 hours by default, set on the Approval rules page). At the limit the claim moves to their manager, or further up, or to an admin, with the move in its history. Finance steps stay with finance and admins are told. With nobody to move it to, the approver and admins are chased once per limit | APR-06 |
| Budgets | Finance and admins set budgets for any mix of department, project and category (or the whole company) by month, fiscal quarter or fiscal year. The Budgets page shows allocated, approved but not paid, paid, remaining and awaiting approval, added up live from the claims. Alerts go to the owner and finance at 75%, 90% and 100%, or percentages set per budget. Each budget warns, asks finance to approve too, or blocks; this is checked at submit and again at the last approval. Approvers see a claim's effect on its budgets before deciding | BUD-01, BUD-02, BUD-03, BUD-04 |
| Reimbursement | The Payouts page groups approved claims by employee. Finance ticks people or single claims and makes a payment batch with a mode (NEFT, IMPS, UPI, cheque or payroll) and an expected date, which the employee sees. Marking the batch as paid takes one reference, or one per person, and tells each employee once. Until then people can be taken out, or the batch cancelled. Single claims can still be paid alone. Nobody pays themselves | REI-01, REI-02, REI-06 |
| Bank details | Each person enters their own account on the account page, confirmed with their password. Details are stored encrypted, shown only as the last four digits, and every change is emailed to their owner | EMP-02 (bank details) |
| Bank files | For a batch paid by NEFT or IMPS, finance downloads one file with a line per person to upload to the bank. An admin sets the layout from the bank's own sample (columns and their order, headings, separator, date format, mode codes) with a live preview. Finance and admins are told about every layout change. Every download is recorded with the layout used, and the batch warns when the last file no longer matches it | REI-03 (delimited text only; no fixed-width or Excel formats) |
| Analytics | The Analytics page shows approved spend for any dates (up to five years) over time and by category, department, project, employee, merchant and client, beside the days just before; what is waiting for approval; the typical time to approve and to pay; who the company pays for cloud, software and hardware; and budgets against actual. Choosing any bar narrows everything, down to the claims. The view is in the address, so it can be bookmarked, and can be shown as tables. The figures download as a summary, and the claims as an expense or reimbursement register, in Excel and PDF; the registers also as CSV. Every file uses the page's dates, filters and access rules (reimbursements go by payment date), and the Excel and PDF files say what they cover | ANL-01, ANL-02, ANL-03, ANL-04, ANL-05, ANL-06 |
| Reports by email | Anyone can get a summary or register by email as PDF or Excel, each Monday or on the 1st from 7 am company time, for the week or month that just ended. It holds what they may see in Analytics on that day. Chosen on the account page, only for oneself | ANL-07 |
| GST input report | Claims can hold the supplier's GSTIN, invoice number and CGST, SGST or IGST from the bill. For any dates, finance, admins and auditors see the GST on approved claims sorted into complete, to check (with the reason) and no credit, and the claims without GST details, with Excel, PDF and CSV. Finance and admins can complete approved claims of others. Admins set the company's GSTIN and which categories are claimed back | ANL-05 (GST input report), GST-compliant tax fields |
| IT spend report | Finance, admins and auditors see cloud bills by provider, account and the month each is for, against the month before; subscriptions and licences by renewal date, with seats, who looks after them and the cost of a year; hardware with asset tag, serial number, who has it and when the warranty ends; and how much of it all has both a department and a project, with links to the claims that lack one. Also as an Excel file. It reads the default categories (cloud, software, development tools, hardware) and the fields they came with, on approved claims | ANL-03, EXP-05 |
| Overview | Finance, admins and auditors see the open work of the whole company on one page: claims waiting for approval with the ones that wait longest and for whom, what is to be paid back and the payment batches not paid yet, budgets of today that are overspent or past an alert, and unpaid claims that broke a spending rule. The figures count everything; each list shows the first eight | ADM-01 |
| Categories | Every company starts with the ten IT categories, their usual sub-categories and the fields each asks for, such as seats and renewal date for software. Admins add, rename and retire categories, and set GL code, receipt limit, GST credit, billable by default, sub-categories and fields (text, number, date, month, time or a list), with the ones needed to submit. The register shows sub-category and GL code, and for finance the answers | EXP-05, ADM-03, IT expense categories |
| Spending rules | Admins set rules for all claims, a category or some of its sub-categories together, and for everyone or one grade: a limit for one claim, a day, a month or a fiscal year, or for each person, night or seat; one claim a month (for each person, or for the same connection); not much more than the month before, such as for the same cloud account; only certain answers, such as economy class; only at certain times, such as late cabs; a project needed; approved merchants only; no weekends; and how old an expense may be. The limit for a day can share each bill among the people at the table, such as for team and overtime meals together, and the one for a year can be for each client, across everyone's claims. Rules that look at one claim alone can be for certain answers only, such as a hotel limit for each night in some cities and a lower one everywhere else. Each rule warns, asks finance to approve too, or stops the claim from being submitted. People see what is wrong, with the company's advice, while they fill in the form. It is checked again on submitting, and what was found then stays with the claim for approvers, the approval email, the history and the register. Analytics shows the share of approved claims that broke a rule. A claim without a sub-category is told to choose one when some have their own rules. Every rule that fits a claim applies, so one for a grade adds to the general ones. Admins set people's grades on the People page. New companies start with some of the BRD's examples, as warnings: limits for internet bills, hardware and development tools, one internet bill a month for each connection, a project for cloud and project expenses, and a cloud bill over 20% above the month before | EXP-13, ADM-03, ANL-04 |
| Audit log | What is added, changed or removed in claims, payments, budgets, people and settings, every step a claim takes and every sign-in, with the person, the time, their address, and what was there before and after. What was saved together, such as a payment batch with its claims, is one entry. Admins and auditors read it on the Audit log page and narrow it by date, person and subject. Nobody can change it through the app. Passwords, keys and bank details show only that they changed | ADM-06 |
| Notifications | In-app list with an unread badge, plus email, when a claim is submitted to you, approved, sent back, rejected or paid, and when approvals move to you; the person who acted is not notified | Notifications (in-app and email; no Slack or WhatsApp yet) |

## Stack

| Part | Choice |
| --- | --- |
| API | NestJS 11, TypeScript 5.9, Prisma 6, PostgreSQL 16 (`apps/api`) |
| Web | Next.js 15 (App Router), React 19, Tailwind CSS 4 (`apps/web`) |
| Tests | Jest + Supertest end-to-end tests against a real Postgres test database |
| Node | 22 (see `.nvmrc`) |

The web app reaches the API through its own origin: Next.js rewrites `/api/*` to the API. The session is an httpOnly, `SameSite=Strict` cookie, so the browser never exposes the token to scripts and the API needs no CORS.

## First run

```bash
nvm use                      # Node 22
npm install
npm run db:up                # Postgres on localhost:5433 (dev and _test databases), Mailpit on 1025/8025
cp apps/api/.env.example apps/api/.env   # then set JWT_SECRET: openssl rand -base64 48
                                         # and BANK_DETAILS_KEY: openssl rand -base64 32
cd apps/api && npx prisma migrate dev && npm run db:seed && cd ../..
npm run dev:api              # http://localhost:3001
npm run dev:web              # http://localhost:3000
```

The seed creates "Demo IT Services" with three users: `admin@demo.test` (admin and finance), `lead@demo.test` (manager) and `dev@demo.test` (employee, reports to the lead). The password is in `apps/api/prisma/seed.ts`. It is demo data only.

Signing in as `admin@demo.test` needs the code that arrives in Mailpit.

Every email the app sends in development lands in Mailpit at http://localhost:8025. Without `SMTP_URL` the API prints emails to its log instead; tests keep them in memory.

### Upgrading a checkout from before bank details

The API stops at the start with `Missing required environment variables: BANK_DETAILS_KEY` until you add one to `apps/api/.env`:

```bash
echo "BANK_DETAILS_KEY=\"$(openssl rand -base64 32)\"" >> apps/api/.env
```

### Upgrading a checkout from before row-level security

If the API or `npm test` fails with `password authentication failed for user "expense_app"`, your database volume predates the restricted role. Create it once, then update `.env`:

```bash
for db in expense_tracker expense_tracker_test; do
  docker compose exec -T db psql -U expense -d $db < infra/db/app-role.sql
done
# In apps/api/.env, copy the DATABASE_URL and DIRECT_URL lines from .env.example.
cd apps/api && npx dotenv -e .env -- npx prisma migrate deploy
```

### Production database setup

To run everything on one server, see [SERVER.md](SERVER.md); its `setup.sh` does all of this. For a database service of your own:

- Create a restricted login role for the API (like `expense_app`, with its own password, `NOSUPERUSER NOBYPASSRLS`) and point `DATABASE_URL` at it. Point `DIRECT_URL` at the role that owns the tables and runs migrations.
- Run `infra/db/app-role.sql` once with the role name and password changed, before the first `prisma migrate deploy`.
- Managed Postgres owners are usually not superusers, so forced row-level security applies to migrations too. A data migration that reads or updates rows (a backfill, for example) must start with `SET LOCAL app.system = 'on';`, or the migration owner needs `BYPASSRLS`.

### Deploying the email library upgrade

Run `npm ci`. There is nothing to migrate or set. Then send yourself one email, such as a password reset, because three things changed in how the API connects to the mail server:

- It now uses IPv6 first when both sides have it. A mail server that accepts only known IPv4 senders may refuse it; add `?localAddress=0.0.0.0` to `SMTP_URL` to keep using IPv4.
- It stops trying after a server drops 5 connections in a row, and logs the error. It used to try for ever without a word.
- `requireTLS=true` now wins over `ignoreTLS=true` when `SMTP_URL` has both.

To go back, switch the API back and run `npm ci` again.

### Rolling back row-level security

Reverting the code alone leaves the policies in place. To remove them from a database:

```sql
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['Tenant','User','Department','Project','ExpenseCategory','Expense','Receipt','ExpenseEvent','Notification'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS app_rls_allows(uuid);
DELETE FROM _prisma_migrations WHERE migration_name = '20261211140000_row_level_security';
```

Then point `DATABASE_URL` back at the owner.

### Notifications on devices

They need a key pair, made once per installation and kept on every API instance:

```bash
cd apps/api && npx web-push generate-vapid-keys   # put both in .env as VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY
```

Set `VAPID_SUBJECT` to an `https://` or `mailto:` address where push services can reach you. Leave the keys empty to keep the feature off. The API refuses to start with half a pair. Changing the pair stops delivery to every device until each person turns notifications off and on again.

Browsers allow this only on `https://` sites and on `localhost`. The API must be able to reach the browsers' push services: `fcm.googleapis.com`, `jmt17.google.com`, `*.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com`. On an iPhone or iPad the person first adds the site to the Home Screen.

### The approval check

The API looks for approvals to remind or escalate every `APPROVAL_CHECK_MINUTES` (15 by default, 0 turns it off). It runs inside the API process, so at least one instance must be running. Several instances are safe: each change applies only if the step has not moved.

### Reports by email

Every `REPORT_CHECK_MINUTES` (15 by default, 0 turns it off) the API looks for reports to send, also inside its own process and safe with several instances. Reports go out between 7 am and midnight in the company's time zone. One that fails is tried again after about 15 minutes, 1, 4 and 12 hours, or at 7 the next morning if that is at night. Then it is given up until the next week or month, the API logs an error, and the person sees it on their account page with a link to Analytics. When the mail server itself fails twice in a row for one company, the check goes on with the next company, and after four times in a row it ends until the next one.

A report can arrive more than once: when the API stops or the database fails between the mail server accepting it and the API recording it, or when the mail server accepts it but the connection breaks before it says so. The API waits 10 minutes for that answer. Files over 10 MB, or with too many claims for their format, are replaced by a mail that says so. Check that your mail server accepts messages of 14 MB, because attachments grow by a third on the way.

### Deploying the approval-routing migration

Run `prisma migrate deploy` and switch to the new API together. A claim submitted by the old API after the migration has no approval path, so the new API would refuse to act on it. If there was a gap, run the `INSERT … ExpenseApproval` and `UPDATE "Expense"` statements at the end of `20261211160000_approval_routing/migration.sql` again; they only touch claims that are waiting.

### Deploying and rolling back delegation

Run `prisma migrate deploy` before switching to the new API, because it reads the `Delegation` table on most approval pages. To go back to an older API, first run `DELETE FROM "Notification" WHERE "type" = 'DELEGATION_CHANGED';` as the owner (with `SET app.system = 'on';` if the owner is not a superuser): the older API fails to list notifications of a type it does not know.

### Deploying and rolling back escalation

Run `prisma migrate deploy` before switching to the new API. Claims already waiting start their clock at the migration, so nothing is chased at once. Their reminders do fall due together, half a limit later; mail goes out over at most five connections.

An older API cannot read the rows this adds. To go back, stop the new API, then run this as the owner (first `SET app.system = 'on';` if the owner is not a superuser). It sets the escalation history aside rather than inventing a person who did it:

```sql
DELETE FROM "Notification" WHERE "type" IN ('APPROVAL_REMINDER', 'APPROVAL_ESCALATED');
CREATE TABLE "EscalationHistoryBackup" AS SELECT * FROM "ExpenseEvent" WHERE "action" = 'ESCALATED';
REVOKE ALL ON "EscalationHistoryBackup" FROM expense_app;
DELETE FROM "ExpenseEvent" WHERE "action" = 'ESCALATED';
```

To come forward again, before starting the new API, restore the history and restart the clocks:

```sql
INSERT INTO "ExpenseEvent" SELECT b.* FROM "EscalationHistoryBackup" b JOIN "Expense" e ON e."id" = b."expenseId";
DROP TABLE "EscalationHistoryBackup";
UPDATE "ExpenseApproval" SET "pendingSince" = now() AT TIME ZONE 'UTC', "remindedAt" = NULL, "overdueAt" = NULL WHERE "status" = 'PENDING';
```

### Deploying and rolling back budgets

Run `prisma migrate deploy` before switching to the new API. No limit applies until someone creates a budget. One thing does change at once: submitting a claim that has no department saves its filer's department on it, so a later transfer no longer changes how that claim is routed if it is sent back. Building the new index briefly blocks changes to claims. Claims without a department that were submitted before this version count towards company, project and category budgets, but not their filer's department budget.

An older API ignores budgets, so going back turns their limits off. Finance steps already added to claims stay and work as ordinary finance steps. The older API fails to list notifications of a type it does not know, so first run this as the owner (with `SET app.system = 'on';` if the owner is not a superuser):

```sql
DELETE FROM "Notification" WHERE "type" = 'BUDGET_ALERT';
```

### Deploying and rolling back payment batches

Run `prisma migrate deploy`, stop the old API, then start the new one; do not run both. The old API does not know about batches, so it could pay a claim alone that is already in one, and that batch could then no longer be paid or cancelled. Claims already scheduled stay scheduled, and show up in the pay queue because they are still unpaid. If finance has already sent the money for any of them outside the app, mark those as paid before making the first batch. The new column on `Expense` is nullable, so adding it is quick; building its index and checking the foreign key briefly blocks changes to claims.

An older API does not know about batches, so it would let finance pay a claim alone that a batch is also paying. It also fails to show a claim whose history has an action it does not know. To go back, pay or cancel every open batch, stop the new API, and check that `SELECT count(*) FROM "PaymentBatch" WHERE "status" = 'OPEN';` gives 0 (start the new API again and close them if not). Then run this, and the check, as the owner (first `SET app.system = 'on';` if the owner is not a superuser):

```sql
CREATE TABLE "UnscheduledHistoryBackup" AS SELECT * FROM "ExpenseEvent" WHERE "action" = 'UNSCHEDULED';
REVOKE ALL ON "UnscheduledHistoryBackup" FROM expense_app;
DELETE FROM "ExpenseEvent" WHERE "action" = 'UNSCHEDULED';
```

To come forward again:

```sql
INSERT INTO "ExpenseEvent" SELECT b.* FROM "UnscheduledHistoryBackup" b JOIN "Expense" e ON e."id" = b."expenseId";
DROP TABLE "UnscheduledHistoryBackup";
```

### Deploying and rolling back bank files

Set `BANK_DETAILS_KEY` on every API instance first (`openssl rand -base64 32`, the same value everywhere, different from `JWT_SECRET`). The API does not start without it. Then run `prisma migrate deploy`, switch to the new API, and only then to the new web app: its batch page needs fields that an older API does not send. To go back, switch the web app first. The migration only adds tables.

Keep the key in the secrets vault, separate from database backups: a backup and the key together reveal everyone's bank details. If the key is lost, saved details cannot be read. The app then treats them as missing, so people enter them again. Run this as the owner so they are asked to; the first line matters when the owner is not a superuser, because without it nothing is changed and no error is shown:

```sql
SET app.system = 'on';
DELETE FROM "BankAccount";
UPDATE "BankFileSetup" SET "sealedAccount" = NULL;
```

There is no way to change the key yet without doing the same.

An older API ignores the new tables but fails to list notifications of a type it does not know. To go back, stop the new API, then run this as the owner (with `SET app.system = 'on';` first if the owner is not a superuser):

```sql
DELETE FROM "Notification" WHERE "type" IN ('BANK_DETAILS_CHANGED', 'BANK_FILE_LAYOUT_CHANGED');
```

Bank details stay in the database, encrypted, for when you come forward again.

### Analytics with a lot of data

Analytics needs no migration and reads only existing tables. Deploy the API before the web app, because the page needs a field an older API does not send. Measured with one company holding a million claims over three years, 2,000 people, 5,000 merchants and 326 budgets, on a laptop running on battery:

| View | Figures | Budgets | List of claims |
| --- | --- | --- | --- |
| This fiscal year (8 months), as admin | 2.1 to 2.3 s | 0.5 s | 0.5 s |
| The last 12 months, as admin | 2.7 s | 0.5 to 0.6 s | 0.6 s |
| The last 12 months, as a lead over all 2,000 people | 2.8 s | 0.4 s | 0.6 to 0.7 s |
| All three years at once | 4.7 to 5.0 s | 0.4 to 0.5 s | 1.3 to 1.6 s |

On mains power the figures took 1.3 s, 1.9 s, 2.7 s and 3.1 s. A month's register of 13,700 reimbursements takes 0.5 s.

- The BRD asks for dashboards under 3 seconds. The whole history at once misses it, and would need a nightly summary table.
- The BRD also asks for API answers under 500 ms (95th percentile). At this size the figures miss that for everyone who sees the whole company or a large team. Smaller companies were not measured.
- Each API instance answers two analytics questions at a time and the rest wait, up to 25 seconds, so they cannot take every database connection. Turns go to whoever has the fewest running. A ninth waiting question from one person is refused.
- The queries turn off Postgres's shared plans (`plan_cache_mode`), because one plan for every reader took over seven minutes for a large team. Row-level security also hides some statistics from the planner, so the register turns nested loops off.
- The IT spend report took 1.4 s for this month and 2.5 s for all three years, with 100,000 claims in each of the ten categories. At that size it follows subscriptions over the latest 50,000 claims for software and tools, and says so.

### Deploying and rolling back two-step sign-in

**Check first that the mail server works**, for example with a password reset: without mail, finance and admins cannot sign in unless they have an authenticator app. For the same reason, ask them to set one up soon after.

**Then check their addresses.** Until now nobody's address was ever tested, so someone who mistyped theirs signs in fine today and would get no code. List them as the owner, and ask anyone whose address looks wrong:

```sql
SET app.system = 'on';
SELECT t."name", u."name", u."email" FROM "User" u JOIN "Tenant" t ON t."id" = u."tenantId"
WHERE u."status" = 'ACTIVE' AND u."roles" && ARRAY['FINANCE','ADMIN']::"Role"[] ORDER BY 1, 2;
```

The app cannot change an address yet. Once you are sure who is asking, also after the deploy, change it as the owner with `UPDATE "User" SET "email" = 'right@company.example' WHERE "email" = 'wrong@company.example';` in lower case.

Run `npm ci` and `prisma migrate deploy`, switch to the new web app, and only then to the new API: an older web app does not know the page that asks for the code. Until the API is switched, the new card on the account page shows an error. Switch all API instances together: a session from an old one is refused by a new one. The migration adds an empty table; like the ones before, it waits for running queries on `User` and `Tenant`. When the API switches, everyone in finance and every admin is signed out once.

To go back, switch the API first. The older API asks for the password alone, also from people with an app. Their apps work again when you come forward. Sessions that ended only because an app was added, removed or reset work again on the older API until they are 8 hours old.

The keys of the apps are encrypted with `BANK_DETAILS_KEY`. If that key is lost, people with an app sign in with a recovery code or after a reset by an admin. When the only admin has lost both phone and recovery codes, check who is asking some other way, then run this as the owner. They get codes by email again:

```sql
SET app.system = 'on';
UPDATE "TwoStep" SET "appSecret" = NULL, "recoveryCodes" = '{}', "wrongCodes" = 0, "lockedUntil" = NULL, "changedAt" = now() AT TIME ZONE 'UTC'
WHERE "userId" = (SELECT "id" FROM "User" WHERE "email" = 'person@company.example');
DELETE FROM "PushDevice" WHERE "userId" = (SELECT "id" FROM "User" WHERE "email" = 'person@company.example');
```

### Category settings

Run `prisma migrate deploy` with the API stopped, then switch the API and the web app together: the older claim form would hide the new fields, and a claim that needs them could not be submitted from it.

Companies that exist already get the same sub-categories and fields, with nothing required, so drafts and claims on their way are not held up. In new companies, internet and mobile, cloud and client meeting claims need some of them. Admins can change both.

To go back, switch both to the older version; the new columns stay unused. A claim that is moved to another category meanwhile keeps its old sub-category and answers, which would then show under the new one. Before coming forward again, with the API stopped, clear those as the owner. Fill in when you went back, in UTC:

```sql
SET app.system = 'on';
UPDATE "Expense" SET "subcategoryId" = NULL, "details" = '{}' WHERE "id" IN (
  SELECT "entityId" FROM "AuditLog" WHERE "entity" = 'Expense' AND "was" ? 'categoryId' AND "at" >= '2026-12-15 10:00'
);
```

Companies that register meanwhile start without sub-categories and fields. Their admins can add them.

### Spending rules

Run `prisma migrate deploy` with the API stopped, then start the new API and web app. The migration adds an index to the claims table, which blocks reading and changing claims while it is built. No company gets rules from it, so nothing changes until an admin adds one.

To go back, switch both to the older version. It neither checks the rules nor touches what was found earlier, so after coming forward again a claim that was submitted meanwhile either shows no broken rules or shows those of its submission before that. Claims that were waiting for finance because of a rule keep that step.

An old finding can also send a corrected claim to finance for nothing. Before coming forward again, with the API stopped, clear the findings of claims submitted on the older version as the owner. Fill in when you went back, in UTC:

```sql
SET app.system = 'on';
UPDATE "Expense" SET "policyFlags" = '[]' WHERE "policyFlags" <> '[]' AND "submittedAt" >= '2026-12-15 10:00';
```

#### Limits a day and a year, allowed answers, and rules that depend on an answer

Run `prisma migrate deploy`, then start the new API, then the new web app. The migration adds three kinds of rule and five columns to the rules table, and does not touch claims. Do not add such rules while an older API is still running: it cannot read the new kinds, and fails for that company on every claim it checks.

For the same reason, before going back, stop the API and run this as the owner. It deletes the rules of the new kinds. It turns off those that depend on an answer or are for several sub-categories, and takes those settings away, because the older version can neither show nor apply them. Write the rules down first: they do not come back with the new version.

```sql
SET app.system = 'on';
DELETE FROM "PolicyRule" WHERE "kind" IN ('DAY_LIMIT', 'YEAR_LIMIT', 'ALLOWED_ANSWERS');
UPDATE "PolicyRule" SET "active" = false, "whenKey" = NULL, "whenAnswers" = '{}', "whenNot" = false, "otherSubcategoryIds" = '{}'
WHERE "whenKey" IS NOT NULL OR "otherSubcategoryIds" <> '{}';
```

Companies from before this version have no fields for the travel class, the city or the number of nights. Their admins add those to the travel category on the Organization page, and then the rules.

#### Bills that jump, and times of the day

Run `prisma migrate deploy`, stop every instance of the older API, then start the new API, then the new web app. The two must not run side by side: a company that registers on the new one gets the rule for cloud bills right away, and the older one then fails for that company on every cloud claim it checks. The migration adds two kinds of rule and three columns to the rules table, and does not touch claims.

Before going back, stop the API and run this as the owner. It deletes the rules of the two kinds, also the one for cloud bills that new companies start with, and turns fields for a time into text, because the older version refuses to save a category with one. The answers stay. After coming forward again, add the rules again; a field that was turned into text stays text, so take it out of use and add a new one.

```sql
SET app.system = 'on';
DELETE FROM "PolicyRule" WHERE "kind" IN ('MONTH_JUMP', 'TIME_OF_DAY');
UPDATE "ExpenseCategory" SET "fields" = (
  SELECT jsonb_agg(CASE WHEN f ->> 'type' = 'TIME' THEN f || '{"type": "TEXT"}' ELSE f END ORDER BY n) FROM jsonb_array_elements("fields") WITH ORDINALITY AS x(f, n)
) WHERE "fields" @> '[{"type": "TIME"}]';
```

Companies from before this version get neither the rule for cloud bills nor the field for the time of a cab. Their admins can add both.

### Missing receipts

Run `prisma migrate deploy`, then start the new API, then the new web app. The two migrations add a column each, to companies and to claims, without rewriting the tables. Each waits for running queries on its table while others wait behind it, so a long report can hold the app up for a few seconds.

To go back, switch both to the older version. It asks for a receipt again on drafts and sent-back claims. Claims already submitted with a reason go on, and only their history shows it.

The older version does not remove a reason when the receipt is added or the claim is changed. Before coming forward again, with the API stopped, do that as the owner. People then declare again on their drafts:

```sql
SET app.system = 'on';
UPDATE "Expense" e SET "missingReceiptReason" = NULL WHERE e."missingReceiptReason" IS NOT NULL
  AND (e."status" IN ('DRAFT', 'SENT_BACK') OR EXISTS (SELECT 1 FROM "Receipt" r WHERE r."expenseId" = e."id"));
```

### Expense reports

Run `prisma migrate deploy`, then start the new API, then the new web app. The first migration adds the table; the second adds a column with an index to claims. With a million claims the second held up everything that reads or changes claims for 0.4 s on a laptop, after it had waited for the queries that were running.

To go back, switch the web app to the older version first, then the API: the new web app cannot show reports without the new API. The older version treats every claim as one on its own, and links to a report in messages lead nowhere. Claims keep their place in a report, which shows again after coming forward.

### Bills in other currencies

The API asks the service in `EXCHANGE_RATES_URL` for the rate of the day of the expense. It sends two currency codes and a date, nothing about the claim, the person or the company. On a day without a new rate, one up to 7 days older counts. Answers are kept in memory for an hour. A claim keeps the rate it has until its currency or date changes, so other edits neither need the service nor change the amount. Without the setting, or when the service does not answer within 10 seconds, people can still file the claim with the amount they paid, and the approver is told that there was no rate to compare it with.

In production, allow the API to reach that address, or leave the setting out.

To deploy, run `prisma migrate deploy`, then start the new API, then the new web app. The migration adds three empty columns to claims without rewriting the table. It waits for running queries on claims while others wait behind it, so a long report can hold the app up for a few seconds.

To go back, switch the web app first, then the API. The older version shows such claims with their amount in the company's currency only. If it changes the date of a claim, the rate beside it stays that of the old day. Before coming forward again, with the API stopped, clear those as the owner; approvers are then told that there was no rate to compare with. Fill in when you went back, in UTC:

```sql
SET app.system = 'on';
UPDATE "Expense" SET "dayRate" = NULL WHERE "dayRate" IS NOT NULL AND "id" IN (
  SELECT "entityId" FROM "AuditLog" WHERE "entity" = 'Expense' AND "was" ? 'expenseDate' AND "at" >= '2026-12-15 10:00'
);
```

### Signing in with Google or Microsoft

Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`, to offer a provider; `docs/SERVER.md` says how to get them. The redirect address to register is `WEB_APP_URL` followed by `/api/auth/sso/google/callback` or `/api/auth/sso/microsoft/callback`.

- **The flow** is the authorization code flow with PKCE, a state and a nonce, kept for 10 minutes in a signed `et_sso` cookie (SameSite=Lax, so it comes back with the provider's redirect). The ID token comes straight from the provider's token endpoint over https, so its signature is not checked (OpenID Connect Core 3.1.3.7); its issuer, audience, times and nonce are.
- **Who gets in:** someone whose address has an account here, whose company has named the Google Workspace domain (the token's `hd`, with a verified address) or the Microsoft Entra tenant (the token's `tid`) they signed in from. An email address alone proves little: anyone who runs a Microsoft directory can give an account any address. Nobody is created this way, and someone invited accepts the invite with a password first. Having no account and being refused look the same from outside, so nobody learns who has an account; the server log says which it was, with the domain or tenant but not the address.
- **Afterwards** the API answers with a page that moves on to `/login?sso=…` by itself, because after a redirect from another site browsers hold back the session cookie, which is strict. The sign-in page then goes on, to the second step for finance and admins, or says what went wrong.

### Reading receipts

Set `RECEIPT_READING=anthropic` and `ANTHROPIC_API_KEY` to turn it on; `RECEIPT_READING_MODEL` picks the model (default `claude-opus-5-5`). Without them the claim form looks as before. It sends the receipt file, the company's currency, today's date and the names of its active categories to the Claude API, nothing else about the person or the company. Nothing is stored: the answer only fills in the form, and the receipt is saved with the claim as before.

- **The request** has a fixed JSON schema (so the API compiles it once), low effort (reading a receipt needs little thinking), the server-side fallback for a refused request, a 30-second timeout and one retry. Another model in `RECEIPT_READING_MODEL` must take effort and structured outputs, as the current Claude models do. Each reading is logged with the company, the model and the tokens used, as a start on cost per company.
- **What comes back** is checked as if a person had typed it: a date that is real, not in the future and not before 2000; a currency code that exists, and an amount only with one, within the claim limits; a GSTIN that passes its check digit and is not the company's own; an invoice number of up to 16 characters; GST only for companies in rupees and bills in rupees, and only as the claim accepts it (CGST and SGST alike, or IGST alone, within the highest rate); a category only when its name matches one of the company's; text on one line. What fails is left empty for the person.
- **Text on a receipt can try to steer the reading**, such as small print that says another total. It can only fill in the form of the person who chose that receipt, who is told to check the amount and date against the receipt itself, and approvers see the receipt beside the claim.
- **Limits**, so nobody can run up the bill: 30 readings an hour for each person and 300 a day for each company, counted in the database (`AiUse`, one row for each reading, so they hold across API servers and restarts), and 2,000 a day for the installation, counted in memory, so on several API servers each counts its own. Each row gets the model, the tokens and whether the receipt could be read, and admins see a month of it on the Organization page. A photo over 3.75 MB (the API's 5 MB once in base64) is made smaller first, one at a time: turned upright, at most 2,000 pixels a side, as JPEG without the camera's details. Photos of more than 50 million pixels (25 million for PNG), or that cannot be opened, are not; trying counts as a reading. HEIC photos and PDFs over 2 MB or 5 pages are not sent; the person is told to fill in the claim, and the receipt is still saved. With the default model, 2,000 readings a day cost at most about 120 US dollars, when every one is a PDF of 5 pages.
- **Tests** use `RECEIPT_READING=memory`, where `ReceiptReaderService.replies` stands in for the API and `requests` keeps what would have been sent.

In production, allow the API to reach `api.anthropic.com`. Each reading costs a few US cents with the default model, more for a PDF of several pages.

### Counting AI use

Apply the migration (`ai_use`) at a quiet moment: its links to companies and people hold back changes to them while it runs, and it waits for long reports to finish. Then start the new API and the new web app; the new API cannot read receipts before the migration. To go back, start the old API first; the table stays and is not used. It is not in the audit log, because it records use rather than a change, and it is kept for good, as the audit log is. A row is small: a year of 300 readings a day for 100 companies is about 11 million rows.

To see every company's readings of the last 30 days, run this as the database owner (first `SET app.system = 'on';` if the owner is not a superuser, or it sees no rows):

```sql
SELECT t."name", count(*) AS readings, sum(u."inputTokens") AS tokens_in, sum(u."outputTokens") AS tokens_out
FROM "AiUse" u JOIN "Tenant" t ON t."id" = u."tenantId"
WHERE u."createdAt" > now() - interval '30 days' GROUP BY t."name" ORDER BY readings DESC;
```

### Company details and the setup guide

Apply the migration (`company_setup`), start the new API, then the new web app. The migration marks every company that exists as set up, so only new ones are pointed to the guide; admins of the others find it on the Organization page. It changes `Tenant`, which nearly every request reads, in an instant, but it waits for queries that run already, and everyone else waits behind it. So do it at a quiet moment, when no large report is being made. The older API runs on the new table. To go back, switch the web app first, then the API; the new columns can stay. A company that registers while the older API runs sees the guide once the new one is back.

### Project dates, cost centres and the registration switch

Apply the migration (`people_and_project_fields`), start the new API, then the new web app. It adds empty columns and two new tables. Like the one before, it waits for running queries on `User`, `Department` and `Project` and holds up others meanwhile, so do it at a quiet moment. The older API runs on the new tables. To go back, switch the web app first, then the API; what was entered stays in the database.

`COMPANY_REGISTRATION` says who can register a company: `open` (the default), `first` (only the first company on this installation) or `closed`. The server installation uses `first`, also after an update if its `.env` does not say, so one that takes more companies needs `COMPANY_REGISTRATION='open'` there before the update.

The registers in Excel and CSV get one more column, "Cost centre", at the end. Tell whoever reads them with another program.

If the migration stops with a deadlock, nothing has changed. Run `npx prisma migrate resolve --rolled-back 20261216120000_people_and_project_fields`, then `migrate deploy` again.

### Adding people from a file

There is no migration. Start the new API, then the new web app; to go back, switch the web app first, then the API. People who were added stay.

Each person added gets an invite by email, so a full file sends 1,000 messages, two at a time and apart from other mail, so that sign-in codes do not wait for them. They are sent in the background after the people are saved. An API that stops meanwhile does not send the rest, and an address the mail server refuses is only logged. Either way the person shows as invited on the People page, where "New invite link" makes another one. Check how many messages an hour your mail service allows before adding a long list.

### The audit log

Database triggers write the log, in the same transaction as the change. So no code path can forget it, and a change that cannot be logged is not made. The API's role can only read it. A change or deletion by the owner is refused too, which stops mistakes. It cannot stop an owner who first switches the triggers off, so keep that login to very few people.

Not logged: the approval steps prepared for a claim and the approval links (the decisions themselves are), notifications, and technical fields such as failed sign-in counts and the times a report was tried. `test/audit.e2e-spec.ts` lists the tables, the migration the fields.

**The addresses are only as good as the servers in front.** The web app passes on the `X-Forwarded-For` header as it arrives, so a browser that reaches it directly can claim any address. In production, put a proxy in front that adds the caller's real address at the end of that header (nginx: `$proxy_add_x_forwarded_for`), and let nobody reach the web app or the API around it. `TRUSTED_PROXIES` says how many servers stand between the API and the proxy that first sees the browser: 1, the web app, in this setup, and 2 when a load balancer comes before that proxy.

An entry by "IT Expense Tracker" has no person and no address: the app did it by itself, such as moving an overdue approval, or someone changed the database directly. "Not signed in" is a request from before signing in, such as accepting an invite, or the wrong password that blocks an account.

To deploy, run `npm ci` and `prisma migrate deploy`, then switch the API and the web app in any order. **Stop the API while the migration runs.** It locks 20 tables one after another, so it can block a request that holds some of them, and Postgres then cancels one of the two. If that was the migration, nothing was changed: run `npx prisma migrate resolve --rolled-back 20261214150000_audit_log`, then deploy again. The log starts then; a claim's earlier steps stay on its own page.

An older API works with the new database. Its changes are logged too, without person and address. There is nothing to undo.

With 1,000,000 entries in one company, the query that finds a page took under 1 ms. An entry takes about 800 bytes with its indexes for a claim, and about 500 for a small record.

A full restore of a backup brings the log back as it was. Restoring data alone into an existing database would log every row again, so use `pg_restore --disable-triggers` for that.

### Deploying and rolling back GST details

Run `prisma migrate deploy`, switch to the new API, then to the new web app, whose claim form the old API refuses. The migration adds columns with fixed defaults, so no table is rewritten, but it needs a short lock on `Expense` and then on `ExpenseCategory`: it waits for running queries there, and others wait for it. Run it at a quiet moment. It marks two categories in every company, "Office food and transportation" and "Client meeting expenses", as not claimed back; tell admins to check the list on the Organization page and to enter the company's GSTIN. To go back, switch the web app first, then the API. The older API ignores the new columns and what is in them stays; it lets people lower an amount below the GST stored with it, which the new API then refuses only when they edit the claim again.

### Deploying and rolling back reports by email

Run `prisma migrate deploy`, switch to the new API, then to the new web app, whose account page shows an error while the API is old. The migration adds an empty table; like the ones before, it waits for running queries on `User` and `Tenant`. To go back, switch both. The older API ignores the table, and nothing is sent until the new one returns, which then sends only the latest period.

### Deploying report files

Run `npm ci`, because there are new libraries, and ship the `apps/api/assets` folder beside `apps/api/dist`: PDFs need the fonts in it. Switch to the new API first, then to the new web app. There is no migration or setting. Give each API instance at least 1 GB of memory: two of the largest PDFs at once took it to about 780 MB. To go back, switch the web app first.

### Deploying and rolling back approving from email

Run `prisma migrate deploy` first: the new API reads the new company setting on ordinary requests and fails without it. Then switch to the new web app, and only then to the new API, because the API starts sending links to a page an older web app does not have. Until the API is switched, the new checkbox on the Approval rules page shows an error. The migration adds a column with a fixed default and an empty table, so it is quick, but it waits for running queries to finish and holds up others while it waits. Run it at a quiet moment. To go back, switch the API first. The older API ignores the new table and column; Approve links already sent stop working, and "Review it" still does.

### Deploying and rolling back notifications on devices

Run `npm ci`, because there is a new library, then `prisma migrate deploy`, then switch to the new API, and only then to the new web app, whose account page shows an error while the API is old. Set the keys once both run. The migration adds an empty table, and an empty column with an index on `ApprovalLink`; like the one before, it waits for running queries on `User` and `Tenant`.

To go back, switch both, then run `DELETE FROM "PushDevice";` as the owner (with `SET app.system = 'on';` first if the owner is not a superuser). The older API does not remove a device when someone signs out or changes their password, so devices kept through a rollback could start receiving claims again later. Deleting them also ends the Approve buttons already sent.

## Checks

Run these before opening a pull request; CI runs the same.

```bash
npm run lint
npm run typecheck
npm test          # API end-to-end tests; needs `npm run db:up`
npm run build
```

`npm test` applies migrations to `expense_tracker_test` and the tests empty that database. They refuse to run against any database whose name does not end in `_test`.

## Rules the code follows

- Every query is scoped by the caller's `tenantId`. A record from another company returns 404, never 403, so IDs do not leak.
- Postgres row-level security enforces the same rule underneath. The API connects as `expense_app`, a role that is not a superuser and cannot bypass the policies. Before each model query, and at the start of each transaction, it sets the tenant from the verified session. With no tenant set, every table returns no rows. Raw `$queryRaw` calls carry no tenant, so on tenant tables they return nothing.
- Only six flows run before a tenant is known: the question whether a company can still register (it answers yes or no), register, sign-in (with its second step, and with Google or Microsoft), invite acceptance, password reset and an approval link from an email or a notification. They use `asSystem()`, the last one only to find the link by its token. The approval check and the emailed reports also use it, only to list companies, and then work inside each one with `asTenant()`. Nothing else should.
- Use `$transaction(async (tx) => …)` only. The batched `$transaction([...])` form would skip the tenant settings, and the type system rejects it.
- A new table with a `tenantId` needs its own policy migration. The tenancy test fails until it has one.
- A new table needs the `audit` trigger in its migration, with its secret columns named, or a reason in the audit test. The test fails until it has one. Do not call a column `action`: the log reads it as what happened to the row. A new secret column in a logged table must be added to that table's trigger.
- `serializable()` runs its callback again when Postgres reports a clash, so the callback must not send mail, touch files or rely on values left from an earlier try. A company's `serializable()` transactions take turns within one API instance, so the callback must also be short and must not call `serializable()` itself. What was read before the call can be seconds old when the callback runs, so it must read again whatever it decides on, including the caller's own access.
- Status changes are compare-and-set updates inside a transaction that also writes the history event, so two people acting at once cannot both succeed.
- The browser-supplied file name and type are never trusted for receipts.
- Every `<form>` has `method="post"` (enforced by lint), so a submit before the page's JavaScript loads never puts passwords or other fields in the URL.
- Changing the schema: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>`, and commit the migration.

## Decisions recorded for the product owner

These were settled by the working session and can be overruled.

| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-11 | A user whose only role is Auditor cannot file or submit expenses | The BRD defines Auditor as read-only; anyone who also files claims gets the Employee role too |
| 2026-12-11 | Lists load 50 at a time with a Show more button | Keeps pages fast for finance and auditors with long histories |
| 2026-12-11 | Every notification is also emailed; no per-user opt-out yet | Approvers act on email first; preferences come with the digest |
| 2026-12-11 | Reset links last 60 minutes, one email per account per minute; the form answers the same for unknown emails | Short-lived, cannot flood an inbox or reveal who has an account |
| 2026-12-11 | Invite emails go out automatically and the admin still sees the link | The admin can share it another way if mail is blocked |
| 2026-12-11 | Row-level security uses transaction-local settings on a shared pool, not a database per tenant | Works with one pool and one schema; a dedicated database for enterprise tenants (BRD) can come later |
| 2026-12-11 | Each standalone query runs in a short transaction that sets the tenant first | Correct with pooled connections; costs one extra round trip per query, fine at pilot scale |
| 2026-12-11 | A claim's chain is fixed when it is submitted; editing a rule later does not change claims already in flight | Approvers and filers see a stable path; resubmitting a sent-back claim picks up the current rules |
| 2026-12-11 | A step that nobody can fill is skipped and recorded, not a blocker; submission fails only if every step is skipped | A missing project manager should not freeze spending; the skip reason is visible on the claim |
| 2026-12-11 | A finance step can be approved by anyone with the Finance role except the filer | Finance works as a team queue; naming one person would create a bottleneck |
| 2026-12-11 | A rule's amount condition means "at least" this amount | Clearer for admins than a strict "over"; set 50,000.01 for a strict threshold |
| 2026-12-11 | Approvers further down the chain cannot see the claim until it reaches them | Keeps the 404-for-what-you-cannot-see rule simple; they are notified when it is their turn |
| 2026-12-12 | Delegation is checked when someone acts; claims are not moved to the delegate | Starts and ends on time without a scheduled job, covers claims already waiting, and leaves the person away able to act |
| 2026-12-12 | A delegate cannot decide a claim they filed, or one where they approve another step | Keeps "nobody approves their own claim" and "two steps means two people" true while someone is away |
| 2026-12-12 | Finance steps are not delegated | Anyone in finance can already take them |
| 2026-12-12 | Delegations are not passed on, and a person already away on the same days cannot be chosen as cover. Someone who is covering can still go away later; the people they cover are told | Nobody ends up approving for someone who did not choose them, and nobody is stopped from taking leave |
| 2026-12-12 | Every step of a claim needs a different person. A finance step with nobody left to fill it is skipped at submit, and a delegated approval, role change or deactivation that would leave one unfilled is refused | The claim would otherwise get stuck at finance |
| 2026-12-12 | Every employee can see the names and job titles of active colleagues when choosing cover | Needed to pick a delegate; emails and roles stay admin-only |
| 2026-12-12 | The reminder goes out at half the limit and the claim moves at the limit | The BRD asks for escalation within 48 hours "with reminders"; a reminder at the limit itself would be too late to prevent the move |
| 2026-12-12 | The limit counts every hour, including weekends and holidays | The BRD says 48 hours and the app has no holiday calendar yet; a longer limit is the workaround |
| 2026-12-12 | After a move, the new approver gets the full limit and the earlier one can no longer decide, even while covering for the new one | One person is responsible at a time |
| 2026-12-12 | A claim never moves until half a limit has passed since its reminder, so lowering the limit or restarting a stopped API can delay a move | Nobody loses a claim without being warned |
| 2026-12-12 | Finance steps are never moved out of finance | Keeps the finance check independent; admins are told so they can act |
| 2026-12-12 | One limit per company, not per rule step | Covers the Must; the BRD's data model allows per-step limits later |
| 2026-12-12 | Only approving works in bulk; sending back and rejecting stay one at a time | Each needs a comment that fits that claim |
| 2026-12-12 | Bulk approval skips a claim resubmitted since the list was loaded | The approver would otherwise approve an amount they never saw |
| 2026-12-12 | A claim counts towards every budget it matches, by its expense date | A late claim lands in the month the money was spent, and a department and a project can each watch their own total |
| 2026-12-12 | Only approved and paid claims use up a budget; waiting ones are shown separately | The BRD defines committed as "approved, unpaid". The limit is checked again at the last approval, so waiting claims cannot slip past together |
| 2026-12-12 | "Extra approval" means someone in finance approves the claim while it is over budget. A finance step is added when nobody in finance is on the path, or when the budget fills up after submission | Finance controls budgets in the BRD. A finance approval given while there was still room does not count, and approving one budget's overrun does not cover another's |
| 2026-12-12 | If nobody in finance is free to give the extra approval, the claim is refused instead of skipping the step | Skipping would quietly turn the control off; finance can raise the budget |
| 2026-12-12 | Going over an extra-approval budget cannot be approved by finance in bulk | The list does not show budgets, so the approver would not know |
| 2026-12-12 | The filer is told which budget a claim goes over, but no amounts. Whoever is deciding a claim sees the amounts, even for a budget outside their department | Employees have no budget access in the BRD; an approver needs the figures to decide |
| 2026-12-12 | Managers see budgets for their own department; owners, department heads and project managers see the ones they answer for | Matches "View own dept" in the BRD, extended to people who get the alerts |
| 2026-12-12 | Each threshold alerts once. Raising the budget lets it alert again | Avoids an email for every claim near the limit |
| 2026-12-12 | What a budget covers cannot be edited, only its amount, control, alerts and owner | Changing the scope would rewrite what past alerts meant; delete and create instead |
| 2026-12-12 | Corporate card claims are kept out of batches and closed one at a time | The company already paid the card, so a batch would pay the employee for money they never spent |
| 2026-12-12 | Finance cannot put their own claims in a batch, and cannot mark as paid a batch that pays them | Keeps "nobody pays themselves" true for batches |
| 2026-12-12 | While a claim is in a batch it cannot be scheduled or paid alone | It could otherwise be paid twice |
| 2026-12-12 | A claim scheduled alone stays in the pay queue and can join a batch | It has not been paid yet |
| 2026-12-12 | A paid batch cannot be undone | Paid is the final status of a claim, as it already was for single payments |
| 2026-12-12 | A cancelled batch keeps its people and amounts; someone taken out of a batch is only kept in their claims' history | Batch numbers never have unexplained gaps |
| 2026-12-12 | Employees are told when a batch is paid, not when it is scheduled | One email per payment; the expected date is on the claim and in the list |
| 2026-12-12 | Notices of a paid batch are saved in the app together with the payment; the emails go out after finance gets the answer | A large batch means hundreds of emails. If the API stops midway, the rest are not emailed, but everyone still has the notice in the app |
| 2026-12-12 | Marking a batch as paid is refused if anyone was added or taken out since finance opened it | Finance may already have sent the money for the batch they saw |
| 2026-12-12 | Only a batch carries an expected payment date. Scheduling a single claim does not | A batch can hold one claim, so finance uses that when they want to give a date |
| 2026-12-12 | Claims from a cancelled batch go back to Approved, even if they had been scheduled alone before | Nothing is scheduled for them any more |
| 2026-12-12 | A batch holds at most 500 claims, and the queue shows the 1,000 that have waited longest | Keeps each batch quick to save and the page usable |
| 2026-12-12 | Companies describe their bank's file layout themselves; no ready-made bank templates | I found no published templates for the big banks, and the samples that are public differ. A wrong guess could send money to the wrong place |
| 2026-12-12 | Only the employee can enter their bank details, with their password. Admins and finance cannot set or read them in the app | Redirecting someone's reimbursement is the classic payroll fraud. Finance still sees full numbers in the file, because the bank needs them |
| 2026-12-12 | Finance sees when someone's bank details were saved in the last week | A recent change is worth a call before sending money |
| 2026-12-12 | No file is made while anyone in the batch has no bank details | Leaving people out silently would end with the batch marked as paid for them too |
| 2026-12-12 | Someone paid by a batch cannot download its file | Keeps "nobody pays themselves" true |
| 2026-12-12 | Files are not kept, only who downloaded one, when, for how many people and how much, the layout used and a keyed fingerprint | A stored file would be a list of everyone's account numbers. A plain hash could be matched by trying account numbers, so the fingerprint needs the encryption key |
| 2026-12-12 | Finance and admins are told about every bank file layout change, and a layout cannot hold an account number or IFSC as text | A layout decides which account the bank reads, so an admin could use it to redirect payments. A layout can still put columns in the wrong place, so finance has to compare it with the bank's sample |
| 2026-12-12 | Bank files cover NEFT and IMPS, in INR. UPI, cheque and payroll batches have none | UPI needs a UPI ID, which the app does not collect; payroll export is REI-04 |
| 2026-12-12 | Bank details of people who have left are kept | They may still be owed money. A retention rule is for the product owner |
| 2026-12-12 | Spend in analytics is what was approved, paid or not, by expense date. Claims still waiting are shown apart | The same rule as budgets, so the two pages agree |
| 2026-12-12 | Finance, admins and auditors see everyone's spend. Everyone else sees their own, that of everyone below them in the reporting line, and the departments they head and projects they manage | The BRD says "own spend" and "team or department". A person's role alone does not widen it; their place in the company does |
| 2026-12-12 | People outside finance see amounts and merchants of their team's claims, but can open only the claims they filed or acted on, and their files leave out descriptions and payment references | Those can be personal, and opening a claim already has its own rule |
| 2026-12-12 | Typical times are medians. Time to approve runs from the last submission, so days spent fixing a claim that was sent back are not counted; time to pay leaves out corporate cards | One forgotten claim would distort an average, and nobody waits for money the company paid itself |
| 2026-12-12 | A cloud provider or software vendor is the merchant on the claim. Spelling is matched only for letter case and outer spaces | Claims have no provider field yet, so "AWS" and "Amazon Web Services" show apart |
| 2026-12-12 | Budgets on the Analytics page always cover their own full period, not the chosen dates | Half a budget's spend against the whole budget would mislead |
| 2026-12-12 | Excel and CSV registers hold at most 50,000 claims, PDF ones 5,000 | 5,000 claims are often around 300 pages, more with long names, and take about 3 seconds to lay out; longer lists are for a spreadsheet |
| 2026-12-12 | The API writes Excel files itself, with `yazl` for the zip, and PDFs with `pdfkit` 0.20 | The usual Excel library has had no release since 2023 and brings nine others, while these reports need only plain sheets. `pdfkit` 0.21 needs Node 22.12 and does not load in the tests |
| 2026-12-12 | Excel and PDF files say "Paid" and "Personal card"; the CSV keeps codes such as `PAID` | People read the first two; other programs read the CSV |
| 2026-12-14 | A file adds everyone in it or nobody, and only what the admin saw in the check | Half a list is hard to finish by hand. If someone changes a person, department or the file in between, the admin checks again |
| 2026-12-14 | A file only adds people; those who are here already stay as they are, except that someone named as a manager gets that role | An old list must not undo changes to roles and managers. The role is needed to approve, as when inviting one person. Changing many people at once can follow if people ask |
| 2026-12-14 | An address with an account in another company is left out when adding, and the check does not say so beforehand | As when inviting one person. Saying it in the check would let anyone test a list of addresses without leaving a trace |
| 2026-12-14 | A file can make people finance, admins or auditors | An admin can do that one by one already. The check lists everyone with their roles before they are added, and the people here who become managers, and the audit log names the admin |
| 2026-12-14 | Finance and admins get codes by email from the first day; the authenticator app is their choice | The BRD allows both and asks for two steps for these roles. Email needs no setup, so it works from the first day for everyone whose address is right (see the deploy steps). It is weaker, because a password reset goes to the same mailbox; the account page says so |
| 2026-12-14 | Someone with an app cannot fall back to an emailed code, only to a recovery code or a reset by another admin | A fallback to email would make the app no safer than email |
| 2026-12-14 | A bill is compared with what was filed for the month before when it is submitted, and not again | Bills are mostly filed in order. One filed late for an earlier month does not change what approvers of the later one were told. The claims of one report are submitted in the order of the months they are for |
| 2026-12-14 | The warning about a jump does not say the amounts. Someone who knows the account ID and tries amounts in the form can still work out what was filed for it the month before | As for the yearly limit for a client, a live check cannot avoid that, and it does not say whose claims they are. A company that minds can delete the rule |
| 2026-12-14 | For jumps, an account is the same when its ID is, apart from capitals, spaces and signs | An ID written with another word in it counts as a first bill, so a jump is missed. The form says so |
| 2026-12-14 | The first bill for an account breaks no rule about jumps | There is nothing to compare it with, and a new account is not a jump. The same goes for an account that had no bill the month before |
| 2026-12-14 | New companies get the field for the time of a cab, but no rule for it | The BRD allows late-night cabs only after 9 PM, but not every cab is a late one. A warning on each trip in the day would teach people to ignore warnings |
| 2026-12-14 | A company lists the cities of each hotel limit itself; there are no fixed city tiers | The BRD names tiers but not which city is in which, and companies differ. "Anything but these" covers every other city, so a misspelt one gets the stricter limit if the admin sets it that way |
| 2026-12-14 | A rule that depends on an answer also speaks up when the answer is empty and the claim would break it for some answer | Otherwise leaving the city out would be a way around the limit |
| 2026-12-14 | A choice that an active rule uses cannot be renamed or removed until the rule is changed | Rules compare the words of a choice, so it would stop applying, or refuse everyone, without a sign |
| 2026-12-14 | Limits for a day, month or year cannot depend on an answer | They would have to count only the claims with that answer too, and nothing in the BRD asks for it |
| 2026-12-14 | The yearly limit for a client counts everyone's claims, and does not say what they add up to | The BRD caps gifts for each client, not for each employee. The person filing need not know what colleagues claimed. Someone who tries amounts in the form until the warning appears can still work out the total for that client, but not whose claims they are; a live check cannot avoid that |
| 2026-12-14 | For the yearly limit, a client is the same when the name is, apart from capitals, spaces and signs | Matching by words would count "Acme" and "Acme Labs" together. Different spellings each get a limit of their own; the form says so. A client list to choose from would solve it |
| 2026-12-14 | A shared bill counts towards a person's day with the amount for each person at the table | So a dinner for four does not use up one person's day. What colleagues at the table claim themselves is not compared |
| 2026-12-14 | The spending rules of a new company only warn, and companies that exist get none | Their admins know their policy; ours are examples. The BRD's amounts are in rupees, so other currencies start without them |
| 2026-12-14 | "Extra approval" for a broken rule means finance, as for budgets. Who else must approve, such as the IT head, is set in the approval rules | One way to add approvers by category and amount is enough |
| 2026-12-14 | A claim keeps the broken rules found when it was submitted, also when the rules change later | Approvers and auditors see what applied at the time |
| 2026-12-14 | Monthly limits count submitted, approved and paid claims by expense date. Drafts, sent-back and rejected claims do not count | Only what may be paid uses up the limit |
| 2026-12-14 | "Once a month" finds the same connection across the company, and says so without naming the other person | Two people claiming one bill is what the rule is for |
| 2026-12-14 | The share of claims that broke a rule covers approved claims, like the rest of Analytics, and counts those from before the rules as following them | One meaning for every figure on the page |
| 2026-12-14 | Vendor and training provider are the claim's merchant, not extra fields. Cloud claims do name the provider | Asking twice gives two spellings; cloud spend must be compared by provider whoever sent the bill |
| 2026-12-14 | Required fields are checked when a claim is submitted, not when a draft is saved | People start a claim from a receipt and finish it later |
| 2026-12-14 | Fields, sub-categories and categories go out of use and are never deleted, and the kind of a field cannot change | Earlier claims keep their answers and stay readable |
| 2026-12-14 | Only new companies start with required fields | A change on our side should not stop claims that were fine yesterday |
| 2026-12-14 | Admins and auditors read the audit log, finance does not | It shows sign-ins and changes to people; the BRD gives managing people to admins, and viewing to auditors |
| 2026-12-14 | The log holds who was signed in. Before that, such as on a blocked account or an invite, it says nobody was. An approval from an email or a notification is the exception: it is logged under the person it was sent to, and says how it was made | That link is meant to act for them; the others only lead to signing in |
| 2026-12-14 | Looking at data is not logged, except downloading a bank file | The BRD asks for changes. Logging every page view would bury them |
| 2026-12-14 | Adding an app asks for the password, not also for an emailed code | As for bank details. Someone at an unlocked computer who knows the password could add their own; the owner is told by email at once and an admin can reset it |
| 2026-12-14 | Adding or removing an app turns notifications off on every other device | They can approve a claim without signing in, and a lost phone is a common reason for the change |
| 2026-12-14 | Codes are asked at every sign-in, with no "trust this device" | A session lasts 8 hours, so that is about once a working day. It can be added if people ask |
| 2026-12-14 | Auditors, managers and employees sign in with a password unless they set up an app | The BRD names only finance and admins |
| 2026-12-14 | Approving one claim from an email or a notification still needs no code | That is what it is for. It covers one claim for 3 days, never finance's sign-off of an overrun, and an admin can turn it off |
| 2026-12-14 | The GST report prepares figures and says what to check; it does not decide what may be claimed | That depends on GSTR-2B, the name on each bill and what the expense was for. "Complete" only means that nothing the app knows of is missing |
| 2026-12-14 | Which categories carry GST credit is the admin's setting. Food and transport, and client meetings, start without it | Section 17(5) of the CGST Act normally blocks credit on food, cabs and gifts. Press reports of October 2026 say the GST Council proposed to relax this; we could not confirm it is in force, so nothing is fixed in the code |
| 2026-12-14 | The report always goes by today's settings: a changed category or company GSTIN also changes what it says about past months. The app does not record who changed them | Keep the file you filed from. The Excel and PDF files name the categories that were not claimed back when they were made |
| 2026-12-14 | An invoice counts as repeated with the same supplier GSTIN and number in the same April to March, whatever signs stand between the letters and digits | Numbers are unique for a supplier's financial year only, and people type INV/26-1 and INV-26-1 for the same bill |
| 2026-12-14 | The GST report looks at every claim and receipt of the company each time, to find repeated invoices | Between 1 and 3 seconds with 200,000 claims, up to 7 with 400,000, under a limit of 20. An index can come when a company gets there |
| 2026-12-14 | GST details are optional on a claim and never stop it being paid. Finance can add or correct them once it is approved, not on their own claims | Employees should not wait for money over a missing invoice number. The amount cannot change there, and the history keeps the old details |
| 2026-12-14 | The report goes by expense date, and there is no separate invoice date | The form asks for the date on the bill; they differ rarely |
| 2026-12-14 | No field for compensation cess, and one GSTIN for each company | Cess is rare on IT expenses. Several registrations come with branches (ORG-03) |
| 2026-12-14 | A GSTIN is checked by its last character only, not on the GST portal | That catches typing mistakes without an outside service. Cancelled numbers pass |
| 2026-12-14 | The IT spend report reads subscriptions from claims; there is no list of subscriptions to keep | Nothing extra to fill in. A list that people maintain (the BRD's Subscription and Asset records) can come with the spend optimizer |
| 2026-12-14 | A subscription is a string of claims for one merchant and department, each coming when the next payment was due, first of all from the same person. One that comes too soon is another subscription beside it, such as a second seat or domain | Claims do not name the subscription they are for. Adding up all claims of a merchant would hide seats and renewals |
| 2026-12-14 | A subscription leaves the list when no approved claim came for about twice its billing period (62 days for monthly, 186 for quarterly), and one paid yearly 90 days after its renewal date passed (400 days after the last claim when that date is not known) | A forgotten renewal should be seen for a while, and one that ended should not stay for ever |
| 2026-12-14 | The IT spend report downloads as Excel only, and its links lead to the claims in Analytics | It is four lists with many columns. The claims themselves download as PDF and CSV from Analytics (ANL-06) |
| 2026-12-14 | Cloud bills count in the month they are for, everything else by expense date | Two bills are often paid in one month, which would show a jump that is not there |
| 2026-12-14 | A claim's amount is always in the company's currency. The bill's own amount and currency and the day's rate are kept beside it | Budgets, limits, payments and reports need one currency, and the rate of a past claim must not change later |
| 2026-12-14 | People may enter what they paid instead of the day's rate. An amount more than 5% above or below the rate, or without a rate, is marked for the approver | Card statements show the true cost, and banks often add up to about 5%. Refusing it would leave people out of pocket. Far below is usually a typing mistake |
| 2026-12-14 | Exchange rates come from frankfurter.dev, which collects them from central banks, is free and needs no key | The BRD asks for a rates service without naming one. Any server that answers in the same way can take its place, also one of our own |
| 2026-12-14 | An expense report is a title over claims, without a status, approval or payment of its own | Claims of one trip often go to different approvers and have different limits, and one that is sent back should not hold up the rest |
| 2026-12-14 | Submitting a report submits all of its claims or none | Half a trip submitted is easily forgotten. Any claim can still be submitted alone, on its own page |
| 2026-12-14 | A message about several claims of a report has no Approve link, only a link to the report | One press would approve claims nobody looked at. Someone with just one claim of the report to approve gets the usual message with the link |
| 2026-12-14 | Claims move in and out of a report, and its title can change, only while they are not submitted | Approvers know the report by its title, and what they were sent should not change under them |
| 2026-12-14 | Others see only the claims of a report that they may open anyway, with the total of those | Being asked to approve one claim of a trip gives no right to see the rest |
| 2026-12-14 | No company accepts a reason instead of a receipt until an admin sets an amount | A company may not want it at all, and GST credit needs the bill |
| 2026-12-12 | People schedule reports only for themselves, and what a report holds is decided when it is sent | Nobody is sent figures they may not see, and a role taken away counts from the next report. Once sent, a file is out of the app's control; the mail says so |
| 2026-12-12 | Scheduled reports cover the whole of what the person sees, without filters, and leave out CSV | Filters can name a project or person who is gone by then; CSV is for programs. Both can follow if people ask |
| 2026-12-12 | A report may, rarely, arrive more than once, but is not silently lost: after a long stop the account page names the latest period that was skipped, and the log has every one | Recording it before the mail server has accepted it would lose it when anything fails in between |
| 2026-12-12 | The fonts for PDFs are in `apps/api/assets/fonts` | No single font has Latin letters, ₹ and the Indian scripts. Arabic, Chinese and emoji show as empty boxes in PDFs; Excel shows them |
| 2026-12-12 | A question that takes over 20 seconds is stopped with a message, and each API instance answers two at a time | One person's questions must not use up the database connections everyone needs |
| 2026-12-12 | The Approve link in an email opens a page with one button; opening it approves nothing | Mail scanners open every link they see, so a link that approved on opening would approve claims nobody had read |
| 2026-12-12 | Approval links are on by default and an admin can turn them off | The BRD marks this as a Must. Anyone holding the email can approve that claim as its reader, so companies with shared mailboxes need a way out |
| 2026-12-12 | An approval link works for 3 days and never signs anyone in | Longer than the default 48-hour limit, so it lasts until the claim moves on. A leaked link exposes one claim, not the account |
| 2026-12-12 | Turning email approvals off deletes the links already sent | Someone who turns it off because an email leaked must not bring that link back by turning it on again |
| 2026-12-12 | Only approving works from email | Rejecting and sending back need a comment, and receipts need a sign-in to open |
| 2026-12-12 | Finance signing off a claim that is over a budget must open it in the app | The same rule as bulk approval: that sign-off is a separate decision |
| 2026-12-12 | Approve in a notification approves at once, with no second page | A scanner cannot press it, and the notification shows who, how much, where and for what. A claim over any budget has no button, because there is no room to explain the overrun |
| 2026-12-12 | One company switch covers approving from email and from notifications | Both let someone approve without signing in |
| 2026-12-12 | Each person turns notifications on per device; nothing is on by default | Browsers require consent, and a shared computer must not show someone's claims |
| 2026-12-12 | Each device gets its own approval token, which ends when the device is removed | A button still showing on a shared computer or a lost phone must not approve after sign-out or after the device is turned off from elsewhere |
| 2026-12-12 | Signing out or a new password turns notifications off; a session that merely runs out does not | Sessions last 8 hours, so notifications would otherwise stop every evening. If someone else signs in on that browser, the app stops the earlier person's and closes the ones still showing |
| 2026-12-12 | The API sends only to the push services of Chrome, Firefox, Safari and Edge | The address comes from the browser, so anything else could aim the API at machines inside its own network |
| 2026-12-12 | Approvals, submissions and the other checks that must not overlap take turns per company, in the API rather than with a database lock | They all read the same budget totals, so together they kept clashing and could run out of tries. A database lock would hold a connection for everyone waiting. With several API instances, one from each can still clash, and trying again covers that. One change waits 10 seconds at most, then the person is asked to try again. A turn lasts at most 2 seconds before the next may start alongside, so one stuck change does not stop the company; Postgres still refuses real clashes. Bulk approval starts no more claims after 18 seconds and says which it left. Very large budgets make each turn longer: with 300,000 claims on one budget, about 28 of 47 approvals sent at the same instant got through in 10 seconds |
| 2026-12-14 | The setup guide can be left at any step, and nothing is locked until it is finished | Admins seldom have everything at hand on the first day |
| 2026-12-14 | The guide saves to the same places as the Organization, People and Approval rules pages, and shares their forms for company details, departments, people and projects. Only the choice of categories and one ready-made approval rule have a shorter form of their own | Everything can be changed later on those pages |
| 2026-12-14 | Everyone in the company can see its PAN, GSTIN and address, on their account page | People need them when a shop makes out a bill to the company. They are on the company's invoices anyway |
| 2026-12-14 | The PAN must be the one inside the GSTIN when both are there | The GSTIN contains it, so a difference is always a typing mistake |
| 2026-12-14 | The first month of the fiscal year cannot change once there are budgets for a quarter or a year | Budgets keep the dates they were made with, so new ones would overlap them |
| 2026-12-14 | A person's own cost centre comes before that of the claim's department, and the registers go by today's setting | The BRD gives both a cost centre and does not say which counts. An own one is only entered for an exception |
| 2026-12-14 | A cost centre cannot be deleted or get another code, only taken out of use | Files that went to the accountant name it by its code |
| 2026-12-14 | The projects of a person come first in their claim form. They can still file for any other | People help out elsewhere, and the approver sees the project |
| 2026-12-14 | A claim dated outside its project's days gets a hint in the form, and can be submitted | Bills for a project often come before it starts or after it ends |
| 2026-12-14 | Only admins and auditors see phone numbers | Nobody else needs them in the app |
| 2026-12-14 | An installation on a server takes one company, unless its `.env` says otherwise | Otherwise anyone who finds the address could use it |
| 2026-12-14 | Finance and auditors see the overview too, not only admins | They see every claim, batch and budget already |
| 2026-12-14 | In the overview, a claim is over the limit when its current approver has had it longer than the company's limit | Reminders and escalation count the same way. A claim that moves to someone else starts again |
| 2026-12-14 | The overview shows claims that broke a spending rule until they are paid, also when they are approved | Until then finance can still look into them. Analytics and the registers have the paid ones |
| 2026-12-15 | Reading receipts is off unless the installation turns it on, and then for every company on it | Receipts go to Anthropic to be read. Whoever runs the installation decides that, and should have a data processing agreement; the BRD asks for zero data retention, which Anthropic arranges per account. A switch per company can come later |
| 2026-12-15 | Receipts are read with `claude-opus-5-5` at low effort | The current default model; low effort keeps it near the BRD's 5 seconds. Another model is one setting away once there is a test set of real receipts to compare them on |
| 2026-12-15 | A reading only fills in the form; it is not stored and does not mark the claim | The person checks every field before saving, so the claim says what they confirmed. Storing what was read, to measure accuracy and learn from corrections (AI-02), comes with the test set |
| 2026-12-15 | Signing in with Google or Microsoft needs the company to name its Google Workspace domain or Microsoft Entra tenant; a matching email address is not enough | Without it, anyone who controls a Microsoft directory, or an address at a domain that later changes hands, could sign in as someone else |
| 2026-12-15 | Signing in with Google or Microsoft only finds people who have an account here and have accepted their invite with a password; it creates nobody | Admins decide who is in the company and with which roles and manager. Saving bank details and the authenticator app ask for the password, and it is the way back in if the company stops this way of signing in. Creating people from the directory (user sync) can come later |
| 2026-12-15 | Finance and admins still enter our code after Google or Microsoft | We cannot see whether the company's directory asked for a second factor, and the rule for these roles stays the same |
| 2026-12-15 | Google and Microsoft accounts are matched by email address within the company's named domain or tenant, not by the provider's fixed ID for the person | Inside its own directory a company decides who has which address, as it does for its mail. Keeping the fixed ID would need a first sign-in to tie it, which a renamed account could take over all the same. Revisit with user sync |

## Known gaps, in planned order

The pilot is planned for Friday 18 December 2026, on the web only. Items 2 and 3 are planned for it as far as they fit; the rest comes after. Must items come first, in the order we plan to build them. We went through the BRD's Must and Should items on 2026-12-14; the BRD stays the reference, and Could items are not listed.

1. Spending rules that need a list kept elsewhere: an asset record for each hardware purchase, a check for two tools that do the same, and paying back training when someone leaves early.
2. AI layer: a monthly limit or price for each company's AI use (it is counted, and limited per day), reading HEIC photos (the image library we use cannot open them, because of the patents on their format), a test set of real receipts to measure accuracy, categories learned from corrections (AI-02), questions in plain language (ANL-08) and the rest of the AI section.
3. Creating people from Google Workspace or Microsoft Entra (user sync, AUTH-02), checking new passwords against known leaks (AUTH-04), changing an email address, and freeing an address that someone registered without ever confirming it.
4. Object storage with write-once retention for receipts (RCP-07), and the iOS and Android app with camera capture and cropping (RCP-02).
5. Running it as a service: plans, seats and billing (ORG-06) and our own console (ADM-09). Open question for the product owner: should there be a limit on how many invites a company can send in a day? A new company can now invite 1,000 addresses at once, under a name it chooses.
6. Changing the key for bank details and authenticator apps without asking everyone to set them up again, a retention rule for people who have left, and one for the audit log: the BRD asks for 8 years, and today it is kept for good. The log cannot be downloaded or searched for one record yet.
7. Upgrade to NestJS 12, Prisma 7 and Next.js 16; the previous majors are pinned for stability.
8. Should items: a limit for a grade in place of the general one, not beside it (EMP-05), request before spending (APR-08), mileage, per diem, split and recurring claims, and cash advances (EXP-06 to EXP-10, REI-05), receipts by email and a receipt wallet (RCP-03, RCP-05), payroll file and statement for each person (REI-04, REI-07), budget history, transfers, forecasts and client billing (BUD-05 to BUD-07), idle timeout and a sessions list (AUTH-07), integrations such as accounting export (ADM-07), notification preferences, Slack, a daily digest, and one message when several claims reach the same later step together (ADM-08), and several companies or branches under one (ORG-03).
