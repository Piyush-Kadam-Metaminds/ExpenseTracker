# Development guide

The product requirements live in the BRD (README on the `docs/brd-readme` branch, and the live doc on claude.ai). This guide covers running and changing the code.

## What is built

The first slice of version 1: the foundation and the core expense loop, with no AI yet.

| Area | What works | BRD IDs |
| --- | --- | --- |
| Login and registration | Company self-registration, email + password login, 12-character minimum, 15-minute lockout after 5 failed attempts, invite emails, password reset by email, change password; a password change or reset signs out every other session | AUTH-01 (no email verification yet), AUTH-04 (no breach check yet), AUTH-05, AUTH-06 |
| Organization | Company profile, departments, projects with client and billable flag | ORG-01, ORG-04 |
| Employees | Invite, edit, roles, reporting manager, deactivate (pending approvals move to the person's own manager) | EMP-01 (no CSV yet), EMP-02, EMP-03, EMP-04, EMP-06 |
| Expenses | Create and delete drafts, edit drafts and sent-back claims, submit, status tracking, full history (a submitted claim can no longer be deleted) | EXP-01, EXP-03, EXP-11, EXP-12 |
| Receipts | JPG, PNG, HEIC, PDF up to 10 MB, type checked from file contents, SHA-256 stored, receipt required above a per-category limit (default 500 in the company's base currency) | RCP-01, RCP-07 (local disk, not write-once yet) |
| Approvals | Single level: the reporting manager approves, sends back or rejects (comment required for the last two); nobody approves their own claim | APR-01 (one level), APR-03, APR-09 |
| Reimbursement | Finance schedules and marks claims paid with a reference; finance cannot pay their own claim | REI-01, REI-02 (per claim, no batches yet) |
| Categories | The ten IT categories are created for every new company | IT expense categories |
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
cd apps/api && npx prisma migrate dev && npm run db:seed && cd ../..
npm run dev:api              # http://localhost:3001
npm run dev:web              # http://localhost:3000
```

The seed creates "Demo IT Services" with three users: `admin@demo.test` (admin and finance), `lead@demo.test` (manager) and `dev@demo.test` (employee, reports to the lead). The password is in `apps/api/prisma/seed.ts`. It is demo data only.

Every email the app sends in development lands in Mailpit at http://localhost:8025. Without `SMTP_URL` the API prints emails to its log instead; tests keep them in memory.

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
- Status changes are compare-and-set updates inside a transaction that also writes the history event, so two people acting at once cannot both succeed.
- The browser-supplied file name and type are never trusted for receipts.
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

## Known gaps, in planned order

1. Database row-level security as a second tenant wall (today isolation is enforced in the API layer and covered by tests).
2. Multi-level and rule-based approval routing (APR-01, APR-02), delegation and escalation (APR-05, APR-06).
3. Budgets (module 7), analytics (module 9), payment batches and bank files (REI-02, REI-03).
4. Object storage with write-once retention for receipts.
5. AI layer, starting with receipt extraction (AI-01).
6. Upgrade to NestJS 12, Prisma 7 and Next.js 16; this slice pins the previous majors for stability.
7. Notification preferences (which events email you), Slack and WhatsApp channels, and a daily digest for approvers.
