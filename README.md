# IT Expense Tracker: Project Plan & Business Requirements Document

Dec 11, 2026 · @Piyush

## Executive summary

We will build a multi-tenant, AI-assisted expense tracker for IT companies that takes an expense from receipt photo to reimbursement in under 3 days, with AI doing the data entry, coding and first-pass audit. Version 1 ships in about 24 weeks across four phases, with the core expense-to-reimbursement loop live by week 12.

IT companies carry expense types that generic tools handle poorly: recurring SaaS and cloud bills, hardware purchases tied to asset records, certifications, and costs billable to client projects. This product treats those as first-class categories with their own policy rules, budgets and reports.

### Business objectives

| # | Objective | Target (12 months after launch) |
| --- | --- | --- |
| O1 | Cut time to submit an expense | Under 60 seconds per receipt, median |
| O2 | Speed up approval and payout | Submit to reimbursement in 3 working days or less |
| O3 | Keep spend inside budget | Fewer than 5% of departments exceed budget without a pre-approved override |
| O4 | Catch policy breaches and fraud early | 90%+ of duplicates and policy violations flagged before approval |
| O5 | Give finance real-time visibility | Month-end expense close in 2 days instead of 7–10 |
| O6 | Track IT spend precisely | 100% of cloud, software and hardware spend mapped to a department and project |

### Document control

| Item | Detail |
| --- | --- |
| Document | Project Plan and Business Requirements Document (BRD) |
| Version | 0.1 draft |
| Product | IT Expense Tracker (working name) |
| Owner | Piyush |
| Reviewers | Finance lead, Engineering lead, HR/Admin lead (to be named) |

## Scope

Version 1 covers the ten modules below plus the AI layer, delivered as a cloud SaaS with a responsive web app and a mobile app for receipt capture.

### In scope

- Ten modules: Login & Registration, Organization, Employee Management, Expense Management, Receipt Management, Approval Management, Budget Management, Reimbursement, Analytics, Admin Dashboard
- Ten IT-specific expense categories, each with configurable policy rules (section: IT expense categories)
- AI features: receipt extraction, auto-categorization, duplicate and fraud detection, policy checks, approval risk scoring, budget forecasting, natural-language analytics, subscription tracking
- Multi-tenant SaaS: many companies on one platform, data fully isolated per company
- Web app (all roles) and mobile app (iOS and Android) for employees and approvers
- Export to accounting tools (CSV/Excel first, then Tally, Zoho Books, QuickBooks, Xero connectors)
- Email and in-app notifications

### Out of scope for version 1

- Corporate card issuing and live card-feed reconciliation (phase 2 candidate)
- Direct bank payouts; v1 records payouts and exports payment files instead
- Payroll processing, tax filing and GST return filing
- Travel booking (flights, hotels); v1 records travel expenses only
- Vendor invoice / accounts-payable workflow for non-employee suppliers

### Assumptions

- Target customers are IT services and product companies with 20–2,000 employees.
- Base currency is set per company (INR default); expenses can be submitted in any currency and converted at the day's rate.
- Indian GST fields (GSTIN, CGST/SGST/IGST) are supported on receipts; other tax regimes can be added per country.
- Customers bring their own SSO (Google Workspace or Microsoft Entra ID) where they have one.

## Stakeholders and user roles

Six in-product roles cover everyone from the employee filing a cab receipt to the platform operator; a user can hold more than one role (a manager is also an employee).

### Stakeholders

| Stakeholder | Interest |
| --- | --- |
| Customer company leadership (CFO, CEO) | Spend visibility, budget control, audit readiness |
| Finance and accounts team | Fast, accurate close; clean exports; fewer manual checks |
| Department and project managers | Quick approvals, budget tracking for their team |
| Employees | Easy submission, fast and transparent reimbursement |
| HR / Admin | Onboarding, departments, policy communication |
| IT / Procurement | Hardware, software and cloud spend control |
| Product owner and delivery team (us) | Build, launch and operate the platform |

### Roles and permissions

| Capability | Employee | Manager / Approver | Finance | Org Admin | Auditor (read-only) | Platform Super Admin |
| --- | --- | --- | --- | --- | --- | --- |
| Submit and edit own expenses | Yes | Yes | Yes | Yes | No | No |
| Approve team expenses | No | Yes | Yes (final level) | Yes | No | No |
| Set and edit budgets | No | View own dept | Yes | Yes | View | No |
| Process reimbursements | No | No | Yes | Yes | View | No |
| Manage employees and departments | No | No | No | Yes | View | No |
| Configure policies, categories, workflows | No | No | Propose | Yes | View | No |
| View analytics | Own spend | Team / dept | Whole org | Whole org | Whole org | Platform metrics only |
| Ask AI analytics questions | Own data | Team data | Org data | Org data | Org data | No |
| Manage tenants, plans, billing | No | No | No | Own subscription | No | Yes |

Access is enforced by role and by scope: a manager sees only the departments and projects they own, and no tenant ever sees another tenant's data.

## Expense workflow

An expense moves from receipt to payout in six steps; AI does the data entry and first-pass checks, and people make every approval and payment decision.

> Diagram: expense workflow (6 steps, 1 decision). View it in the [live BRD](https://claude.ai/artifact/7opgH4D4UwctE1Ti8sb7Wk).

Sent-back items return to the employee for edits; rejected items close with a reason. Multi-level rules (project manager, department head, IT head, finance) add approval steps between the manager and finance where the amount or category requires it.

### Expense statuses

| Status | Meaning | Who acts next |
| --- | --- | --- |
| Draft | Saved, not submitted | Employee |
| Submitted | Waiting for first approver | Approver |
| In approval | Approved at one level, more levels pending | Next approver |
| Sent back | Approver asked for changes | Employee |
| Rejected | Closed with reason; cannot be paid | Nobody |
| Approved | All approvals done | Finance |
| Scheduled for payment | Added to a payment batch | Finance |
| Paid | Money sent and reference recorded | Nobody |

## Functional requirements by module

Each requirement has an ID for traceability and a priority: Must (v1 launch), Should (v1 if time allows), Could (later).

### 1. Login & Registration

| ID | Requirement | Priority |
| --- | --- | --- |
| AUTH-01 | Email + password sign-up and login with email verification | Must |
| AUTH-02 | SSO via Google Workspace and Microsoft Entra ID (OAuth 2.0 / OIDC) | Must |
| AUTH-03 | Multi-factor authentication (TOTP app, email OTP); mandatory for Finance and Admin roles | Must |
| AUTH-04 | Password policy (min 12 chars, breach check), lockout after 5 failed attempts | Must |
| AUTH-05 | Forgot / reset password with time-limited link | Must |
| AUTH-06 | Invite-based registration: employees join via an admin invite link tied to their company | Must |
| AUTH-07 | Session timeout (configurable, default 30 min idle) and device / session list with remote logout | Should |
| AUTH-08 | SAML 2.0 SSO and SCIM user provisioning for enterprise plans | Could |

### 2. Organization

| ID | Requirement | Priority |
| --- | --- | --- |
| ORG-01 | Company self-registration: name, legal entity, GSTIN/PAN, address, base currency, fiscal year start, time zone | Must |
| ORG-02 | Guided setup wizard: departments, cost centres, projects, approval rules, categories, policies | Must |
| ORG-03 | Multiple branches / legal entities under one company, each with its own currency and tax ID | Should |
| ORG-04 | Project and client master: project code, client, billable flag, start/end dates, project manager | Must |
| ORG-05 | Company branding: logo and colours on the app and exported reports | Could |
| ORG-06 | Subscription plan, seat count and billing details for the tenant | Must |

### 3. Employee Management

| ID | Requirement | Priority |
| --- | --- | --- |
| EMP-01 | Add employees one by one or by CSV / Excel bulk upload | Must |
| EMP-02 | Employee profile: ID, name, email, phone, designation, grade, department, reporting manager, cost centre, bank details | Must |
| EMP-03 | Assign departments and reporting manager; one employee can be mapped to multiple projects | Must |
| EMP-04 | Assign roles (Employee, Manager, Finance, Admin, Auditor) | Must |
| EMP-05 | Grade-based spending limits (e.g. travel class, daily meal cap by grade) | Should |
| EMP-06 | Deactivate on exit: block new claims, route pending approvals to a delegate, settle pending reimbursements | Must |
| EMP-07 | Org chart view built from reporting lines | Could |
| EMP-08 | Sync employees from HRMS (Zoho People, Keka, Darwinbox, BambooHR) | Could |

### 4. Expense Management

| ID | Requirement | Priority |
| --- | --- | --- |
| EXP-01 | Create expense: date, amount, currency, category, merchant, description, payment mode, department, project, billable flag, receipt | Must |
| EXP-02 | Create an expense straight from a receipt photo or forwarded email; AI pre-fills all fields | Must |
| EXP-03 | Save as draft; edit or delete while in draft or after send-back; locked once approved | Must |
| EXP-04 | Group expenses into an expense report (e.g. one trip, one month) and submit together | Must |
| EXP-05 | Category-specific fields (e.g. cloud provider and account ID for cloud; seats and renewal date for software; asset tag and serial no. for hardware) | Must |
| EXP-06 | Mileage expense: distance x per-km rate, with optional map route | Should |
| EXP-07 | Per diem / daily allowance by city tier and grade | Should |
| EXP-08 | Split one expense across projects or departments by % or amount | Should |
| EXP-09 | Recurring expenses (monthly internet, mobile, SaaS) auto-created each cycle for confirmation | Should |
| EXP-10 | Cash advance request and settlement against later expenses | Should |
| EXP-11 | Real-time status tracking: Draft, Submitted, In approval, Sent back, Approved, Rejected, Scheduled for payment, Paid | Must |
| EXP-12 | Full history and comment thread on each expense | Must |
| EXP-13 | Live policy check while filling the form with inline warnings | Must |

### 5. Receipt Management

| ID | Requirement | Priority |
| --- | --- | --- |
| RCP-01 | Upload JPG, PNG, HEIC and PDF up to 10 MB; multiple receipts per expense | Must |
| RCP-02 | Mobile camera capture with auto-crop, de-skew and enhancement | Must |
| RCP-03 | Forward receipts to a per-company email inbox (e.g. receipts@company.app) | Should |
| RCP-04 | AI extraction of merchant, date, amount, tax, GSTIN, invoice no., line items (see AI features) | Must |
| RCP-05 | Unattached receipt wallet: snap now, attach to an expense later | Should |
| RCP-06 | Missing-receipt declaration with reason, allowed under a configurable amount | Must |
| RCP-07 | Store originals immutably with checksum for audit; retention per company policy (default 8 years) | Must |
| RCP-08 | Full-text search across receipts | Could |

### 6. Approval Management

| ID | Requirement | Priority |
| --- | --- | --- |
| APR-01 | Configurable multi-level approval: reporting manager, then project manager, department head, finance | Must |
| APR-02 | Rule-based routing by amount, category, department, project, grade (e.g. hardware over 50,000 goes to IT head) | Must |
| APR-03 | Approve, reject, or send back with mandatory comment on reject / send back | Must |
| APR-04 | Bulk approval from a list, and one-tap approval from mobile, email and push notification | Must |
| APR-05 | Delegation when an approver is on leave, with start and end dates | Must |
| APR-06 | Escalation if not acted on within SLA (default 48 hours), with reminders | Must |
| APR-07 | AI risk score and reason shown on each item; low-risk items eligible for auto-approval under a configured limit | Should |
| APR-08 | Pre-approval request for planned spend (travel, hardware, training) before money is spent | Should |
| APR-09 | Approvers cannot approve their own expenses; self-approval is blocked by rule | Must |

### 7. Budget Management

| ID | Requirement | Priority |
| --- | --- | --- |
| BUD-01 | Set budgets by department, project, category and period (month, quarter, year) | Must |
| BUD-02 | Live budget usage: allocated, committed (approved, unpaid), spent, remaining | Must |
| BUD-03 | Alerts at configurable thresholds (default 75%, 90%, 100%) to budget owner and finance | Must |
| BUD-04 | Control mode per budget: warn only, require extra approval, or hard block | Must |
| BUD-05 | Budget revision and transfer between departments with approval and audit trail | Should |
| BUD-06 | AI forecast of month-end and year-end spend vs. budget | Should |
| BUD-07 | Project budgets linked to client billing for billable expenses | Should |

### 8. Reimbursement

| ID | Requirement | Priority |
| --- | --- | --- |
| REI-01 | Approved expenses move to a reimbursement queue grouped by employee | Must |
| REI-02 | Finance creates payment batches, records payment mode (NEFT, IMPS, UPI, cheque, payroll) and reference | Must |
| REI-03 | Export bank bulk-payment file (bank-specific CSV formats) | Should |
| REI-04 | Add to payroll option: export a payroll file for the next salary run | Should |
| REI-05 | Net off outstanding cash advances against reimbursements | Should |
| REI-06 | Employee sees payout status and expected date; notified when paid | Must |
| REI-07 | Reimbursement statement per employee per period (PDF) | Should |
| REI-08 | Direct payouts through a payment gateway (e.g. RazorpayX) | Could |

### 9. Analytics

| ID | Requirement | Priority |
| --- | --- | --- |
| ANL-01 | Dashboards: spend by category, department, project, employee, merchant, over time | Must |
| ANL-02 | Budget vs. actual by department and project | Must |
| ANL-03 | IT spend views: cloud spend by provider, SaaS subscriptions and renewals, hardware purchases | Must |
| ANL-04 | Operational metrics: approval turnaround, reimbursement time, policy violation rate | Must |
| ANL-05 | Standard reports: expense register, reimbursement register, tax (GST input) report, billable expenses by client | Must |
| ANL-06 | Filters, drill-down and export to Excel, CSV and PDF | Must |
| ANL-07 | Scheduled reports by email (weekly, monthly) | Should |
| ANL-08 | Natural-language questions and AI-written monthly spend summary (see AI features) | Should |

### 10. Admin Dashboard

| ID | Requirement | Priority |
| --- | --- | --- |
| ADM-01 | Single view of organization health: pending approvals, pending payouts, budget alerts, flagged expenses | Must |
| ADM-02 | Manage users, roles, departments, projects, cost centres | Must |
| ADM-03 | Configure expense categories, sub-categories, GL codes and per-category policy rules | Must |
| ADM-04 | Configure approval workflows with a visual rule builder | Must |
| ADM-05 | Configure AI settings: auto-approve limit, risk thresholds, which checks are on | Should |
| ADM-06 | Audit log of every create, edit, approve, pay and settings change, with user, time and IP | Must |
| ADM-07 | Integrations: accounting export, HRMS, SSO, email inbox | Should |
| ADM-08 | Notification templates and channels (email, in-app, push, Slack / Microsoft Teams) | Should |
| ADM-09 | Platform Super Admin console (ours): tenants, plans, usage, health, support access with customer consent | Must |

## IT expense categories

The ten categories below ship as defaults; each has its own required fields, default policy and approval route, and admins can rename them, add sub-categories and change limits. Amounts are example defaults in INR.

| Category | Typical sub-categories | Extra fields captured | Default policy rule | Default approval route |
| --- | --- | --- | --- | --- |
| Internet and mobile bills | Home broadband, mobile postpaid, data card | Billing period, connection / phone no. | Monthly cap by grade (e.g. 1,500); one claim per month per connection | Manager |
| Office food and transportation | Team meals, overtime meals, cab, fuel, parking | Attendees (meals), from/to (cab) | Meal cap per person per day; late-night cab only after 9 PM | Manager |
| Laptop and hardware purchases | Laptop, monitor, peripherals, mobile device, server hardware | Asset tag, serial no., vendor, warranty end, assigned to | Pre-approval required over 25,000; must create an asset record | Manager, IT head, Finance |
| Software subscriptions | SaaS seats, annual licences, plugins | Vendor, plan, seats, billing cycle, renewal date, owner | Must be on approved software list or need IT approval; duplicate-tool check | Manager, IT head |
| Cloud services (AWS, Azure, GCP) | Compute, storage, database, networking, marketplace | Provider, account / subscription ID, billing month, project, environment (prod/dev) | Must map to a project; flag month-on-month jump over 20% | Project manager, Finance |
| Development tools and licenses | IDEs, CI/CD, testing tools, API credits, domains, SSL | Tool, seats, licence term, project | Approved tool list; annual licence over 50,000 needs pre-approval | Manager, IT head |
| Employee training and certifications | Courses, exam fees (AWS, Azure, PMP), conferences, books | Provider, certification name, exam date, result | Pre-approval required; optional bond / clawback if employee leaves within 12 months | Manager, HR |
| Client meeting expenses | Client meals, gifts, venue | Client name, project, attendees, purpose | Per-head cap; gifts capped per client per year; client and purpose mandatory | Manager, Dept head |
| Business travel | Flights, trains, hotel, local conveyance, per diem, visa | Trip ID, from/to, dates, purpose, project | Class of travel and hotel cap by grade and city tier; pre-approval for flights | Manager, Finance |
| Project-related expenses | Third-party services, test devices, project events, courier | Project code, client, billable flag | Must map to an active project; billable items tagged for client invoicing | Project manager |

Category-level settings available to admins: GL code mapping, tax treatment (GST input credit eligible or not), receipt required above amount (default 500), billable by default, and whether AI auto-approval is allowed.

## AI features

AI removes manual entry for employees, does the first-pass audit for approvers and finance, and answers spend questions in plain language; every AI decision is explained, editable and logged, and a human stays accountable for approval and payment.

### Feature list

| ID | Feature | What it does | Who benefits | Phase | Target |
| --- | --- | --- | --- | --- | --- |
| AI-01 | Receipt and invoice extraction | Reads photos, PDFs and emailed bills; extracts merchant, date, total, currency, tax split, GSTIN, invoice no. and line items; works with printed, handwritten and multi-language receipts | Employee | 2 | 95% field accuracy on amount and date; under 5 s per receipt |
| AI-02 | Auto-categorization | Picks category, sub-category, project and GL code from merchant, line items, history and calendar; learns from corrections per company | Employee, Finance | 2 | 90% top-1 accuracy after 3 months of company data |
| AI-03 | Duplicate detection | Finds the same receipt submitted twice (by the same or different employees), using image similarity plus amount, date and merchant matching | Finance | 2 | 95% of duplicates caught; under 2% false flags |
| AI-04 | Policy violation check | Checks every expense against company policy in real time (caps, grades, weekend spend, missing attendees, unapproved software) and explains which rule broke | Employee, Approver | 2 | 100% of rule-based violations flagged before submission |
| AI-05 | Fraud and anomaly detection | Flags unusual patterns: altered or AI-generated receipts, round-number habits, split purchases to stay under limits, spend far above peer average, weekend or holiday claims, merchant-employee links | Finance, Auditor | 3 | Precision 70%+ on items sent for review |
| AI-06 | Approval risk score | Scores each expense 0–100 (low / medium / high) with top reasons; low-risk items under the auto-approve limit are approved automatically, high-risk items go to finance review | Approver, Finance | 3 | 50% of low-value items auto-approved; approval time down 60% |
| AI-07 | Budget forecasting | Projects month-end and year-end spend per department, project and category from run-rate, seasonality, committed spend and renewals; warns before overrun | Dept heads, Finance | 3 | Forecast within 10% of actual at month-end |
| AI-08 | Natural-language analytics | Ask questions like "What did the Mobile team spend on AWS last quarter vs budget?" and get a chart, table and short answer; respects the user's data scope | Managers, Finance, Leadership | 3 | 85% of questions answered correctly without rephrasing |
| AI-09 | SaaS and cloud spend optimizer | Detects duplicate tools, unused or underused seats, upcoming renewals and cloud cost spikes; suggests savings | IT head, Finance | 4 | Identify 10%+ savings on SaaS spend |
| AI-10 | AI monthly spend summary | Writes a one-page monthly narrative per department and for leadership: what changed, why, what to watch | Leadership | 4 | Sent automatically on day 2 of each month |
| AI-11 | Expense assistant (chat) | Employees ask "Can I claim my AWS certification exam?" or "Where is my reimbursement?" and get answers grounded in the company's policy and their own claims | Employee | 4 | 60% fewer policy questions to HR / finance |
| AI-12 | Smart reminders and auto-fill | Detects recurring bills (internet, SaaS) and drafts the monthly claim; reminds employees of unsubmitted receipts in the wallet | Employee | 4 | 30% of recurring claims auto-drafted |

### How AI fits the expense flow

1. Capture: AI-01 extracts fields and AI-02 fills category and project the moment a receipt is uploaded.
2. Before submit: AI-04 shows policy warnings inline and AI-03 blocks obvious duplicates.
3. Approval: AI-05 and AI-06 attach a risk score with reasons to every item in the approver's queue.
4. Finance: high-risk items land in an audit queue; low-risk items flow to payout.
5. Planning and reporting: AI-07, AI-08, AI-09 and AI-10 run on the approved data.

### AI guardrails

- Explainable: every flag, category or score shows its reasons and the data it used.
- Human in control: AI never rejects an expense or releases a payment on its own; auto-approval runs only under a limit the company sets, and can be turned off.
- Editable and learning: users can correct any AI field; corrections are logged and used to improve the company's model.
- Confidence thresholds: low-confidence extractions are highlighted for the user to confirm instead of silently filled.
- Data privacy: tenant data is never used to train models for other tenants; AI providers are contracted with zero data retention; personal data is masked in prompts where not needed.
- Scoped answers: natural-language analytics only reads data the asking user is allowed to see.
- Fairness checks: anomaly scores are reviewed quarterly so no department, grade or location is flagged at a disproportionate rate without cause.
- Audit trail: model version, inputs, outputs and the human decision are stored for each AI action.

### AI approach (to be confirmed in the technical design)

| Capability | Suggested approach |
| --- | --- |
| Extraction (AI-01) | Vision-capable LLM with a fixed JSON schema, backed by a cloud OCR engine for fallback and confidence scores |
| Categorization (AI-02) | LLM classification with company-specific few-shot examples from past approved expenses; lightweight per-tenant classifier once data volume allows |
| Duplicates and anomalies (AI-03, AI-05) | Perceptual image hashing plus rule features and an unsupervised anomaly model (e.g. isolation forest) per tenant |
| Risk score (AI-06) | Gradient-boosted model on policy, anomaly and history features; LLM writes the plain-language reason |
| Forecasting (AI-07) | Time-series forecasting per budget line with committed spend and known renewals added |
| NL analytics and assistant (AI-08, AI-11) | LLM that translates questions to queries on a governed semantic layer (never raw SQL on production), plus retrieval over the company's policy documents |

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Multi-tenancy | Every record carries a tenant ID; isolation enforced in the database (row-level security) and in every API; option for a dedicated database for enterprise tenants |
| Security | TLS 1.2+ in transit, AES-256 at rest, secrets in a managed vault, OWASP Top 10 covered, annual penetration test, role- and scope-based access checks on every request |
| Compliance | India DPDP Act 2023 and GDPR-ready (consent, data export, deletion); SOC 2 Type II and ISO 27001 targeted within 12 months of launch; GST-compliant tax fields |
| Audit | Immutable audit log of all financial actions and settings changes, retained 8 years; receipts stored write-once |
| Performance | Page load under 2 s (p95); API responses under 500 ms (p95); receipt extraction under 5 s (p95); dashboards under 3 s for up to 1 million expenses per tenant |
| Scalability | 500 tenants and 100,000 active users in year one; horizontal scaling of API and AI workers; async queues for OCR and AI jobs |
| Availability | 99.9% monthly uptime; RPO 15 minutes, RTO 4 hours; daily backups kept 35 days, tested monthly |
| Usability | Submit an expense in 3 taps on mobile; WCAG 2.1 AA accessibility; English at launch, Hindi and other languages later |
| Mobile | iOS 15+ and Android 10+; offline receipt capture that syncs when online |
| Data residency | Indian customer data hosted in an India region by default; region choice for international tenants |
| Observability | Centralised logs, metrics, tracing and alerting; per-tenant usage and AI cost tracking |
| Maintainability | Automated tests (80%+ coverage on core services), CI/CD, infrastructure as code, versioned public API |

## Data model outline

All business tables carry `tenant_id`, `created_at`, `created_by`, `updated_at`; amounts are stored in both original and base currency.

| Entity | Key fields | Relationships |
| --- | --- | --- |
| Tenant (Organization) | name, legal name, GSTIN, PAN, base currency, fiscal year start, time zone, plan, status | Has many entities below |
| Entity / Branch | name, country, currency, tax ID | Belongs to Tenant |
| Department | name, code, head (user), parent department, cost centre | Has many Users, Budgets |
| Project | code, name, client, billable flag, start/end, project manager | Has many Expenses, Budgets; many-to-many Users |
| User (Employee) | employee ID, name, email, phone, grade, designation, status, bank details (encrypted) | Belongs to Department; reports to User; has Roles |
| Role / Permission | role name, permission set, scope | Many-to-many with User |
| Expense Category | name, parent, GL code, tax treatment, receipt-required limit, custom field schema | Has many Policy Rules |
| Policy Rule | category, condition (grade, city tier, amount), limit, action (warn, block, extra approval) | Belongs to Category |
| Expense | date, merchant, amount, currency, FX rate, base amount, tax amounts, category, project, department, billable, payment mode, status, custom fields (JSON) | Belongs to User, Report; has Receipts, Approvals, AI Insights |
| Expense Report | title, period / trip, total, status | Has many Expenses |
| Receipt | file URL, checksum, mime type, extracted JSON, extraction confidence | Belongs to Expense (or wallet) |
| Approval Workflow | name, conditions, ordered steps (approver type, SLA) | Used by Expenses |
| Approval Action | step, approver, action, comment, timestamp, delegated from | Belongs to Expense |
| Budget | department / project / category, period, allocated, control mode, thresholds | Tracks Expenses |
| Reimbursement Batch | batch no., date, mode, reference, total, status | Has many Payouts |
| Payout | user, amount, advance netted, status, paid date | Links Expenses to Batch |
| Cash Advance | user, amount, purpose, settled amount, status | Settled by Expenses |
| Asset | asset tag, serial no., type, vendor, warranty end, assigned user | Created from hardware Expense |
| Subscription | vendor, plan, seats, cycle, renewal date, owner, cost | Linked to software / cloud Expenses |
| AI Insight | type (category, duplicate, policy, risk, anomaly), score, reasons, model version, accepted / overridden | Belongs to Expense |
| Notification | user, channel, template, payload, read status | Belongs to User |
| Audit Log | actor, action, entity, before / after, IP, timestamp | Append-only |

## Architecture and integrations

The suggested build is a modular cloud backend with a separate AI service and async job queue, so slow AI work (OCR, scoring) never blocks the user. Final choices are made in the technical design in phase 0.

### Suggested technology stack

| Layer | Suggested choice |
| --- | --- |
| Web app | React / Next.js, TypeScript |
| Mobile app | React Native or Flutter (one codebase for iOS and Android) |
| Backend API | Node.js (NestJS) or Python (FastAPI), REST + webhooks |
| AI service | Python service calling a hosted LLM API with vision, plus ML models for anomaly, risk and forecasting |
| Database | PostgreSQL with row-level security per tenant; Redis for cache and queues |
| Analytics store | Read replica or columnar store (e.g. ClickHouse) behind a semantic layer for dashboards and NL queries |
| File storage | Object storage (S3 or equivalent) with write-once retention for receipts |
| Hosting | AWS, Azure or GCP in an India region; containers on Kubernetes or a managed container service |
| Auth | Managed identity provider (e.g. Auth0, Cognito, Keycloak) for SSO, MFA, SAML |

### Integrations

| Integration | Purpose | Phase |
| --- | --- | --- |
| Google Workspace, Microsoft Entra ID | SSO and user sync | 1 |
| Email (inbound and outbound) | Receipt forwarding, notifications, email approvals | 1–2 |
| Currency rates API | Daily FX conversion | 1 |
| Tally, Zoho Books, QuickBooks, Xero | Push approved expenses and payouts to accounting | 3 |
| Bank bulk-payment files, RazorpayX (later) | Reimbursement payouts | 3 / future |
| HRMS (Keka, Zoho People, Darwinbox, BambooHR) | Employee and department sync | 4 |
| Slack, Microsoft Teams | Approval notifications and one-click approve | 4 |
| AWS / Azure / GCP billing exports | Import cloud bills automatically per project | 4 |

## Project plan

Version 1 launches in week 24 after five phases: the core expense-to-payout loop goes to pilot customers in week 12, AI capture and budgets follow, and advanced AI ships after launch. Two gates decide whether to move on: pilot readiness at week 12 and general launch at week 24.

> Diagram: delivery roadmap (5 phases, 2 gates). View it in the [live BRD](https://claude.ai/artifact/7opgH4D4UwctE1Ti8sb7Wk).

Each phase ends with a demo; a phase that misses its gate criteria extends by up to two weeks before scope is cut from the next phase.

### Team

| Role | Count | Main responsibilities |
| --- | --- | --- |
| Product owner | 1 | Backlog, priorities, customer feedback, sign-off |
| Business analyst | 1 | Requirements, policy rules, acceptance criteria |
| UI/UX designer | 1 | Web and mobile design, design system, usability tests |
| Tech lead / architect | 1 | Architecture, security, code quality |
| Backend engineers | 3 | APIs, workflows, integrations, multi-tenancy |
| Frontend engineers | 2 | Web app and admin dashboard |
| Mobile engineer | 1 | iOS and Android app, receipt capture |
| AI / ML engineer | 2 | Extraction, categorization, anomaly, risk, forecasting, NL analytics |
| QA engineers | 2 | Test plans, automation, performance and security testing |
| DevOps engineer | 1 | Cloud setup, CI/CD, monitoring, backups |

### Ways of working

- Two-week sprints with a demo to stakeholders at the end of each sprint.
- Pilot with 3–5 IT companies from week 12; weekly feedback calls.
- Weekly status report: progress against milestones, risks, decisions needed.
- Steering review at each gate with the product owner and finance and engineering leads.

## Success metrics

Success is measured 6 months after general launch against the baselines captured from pilot customers in phase 0.

| Metric | Target | How measured |
| --- | --- | --- |
| Median time to submit one expense | Under 60 s | Product analytics, upload to submit |
| Submit-to-reimbursement time | 3 working days or less | Expense status timestamps |
| Median approval time | Under 24 hours | Approval action timestamps |
| AI extraction accuracy (amount, date, merchant) | 95%+ | Fields left unchanged by users |
| AI categorization accuracy | 90%+ | Categories left unchanged by users |
| Duplicates caught before payout | 95%+ | Audit sample each quarter |
| Expenses auto-approved (low risk) | 30–50% of items under the limit | Approval records |
| Budget forecast error at month-end | Within 10% | Forecast vs. actual |
| Departments overspending without override | Under 5% | Budget records |
| Month-end close time for expenses | 2 days | Finance team survey |
| Weekly active employees per tenant | 70%+ of those who submitted in the month | Product analytics |
| Customer satisfaction | NPS 40+; app rating 4.5+ | Surveys, app stores |
| Paying tenants | 50 by month 6 after launch | Billing records |
| Platform uptime | 99.9% | Monitoring |

## Risks, dependencies and open questions

### Risks

| Risk | Impact | Likelihood | Mitigation |
| --- | --- | --- | --- |
| Poor OCR accuracy on faded, handwritten or regional-language receipts | High | Medium | Vision LLM plus OCR fallback; confidence highlighting; test set of 2,000 real Indian receipts in phase 0 |
| AI false positives annoy approvers and slow approvals | Medium | Medium | Start in "flag only" mode; tune thresholds per tenant; track override rate |
| Data leak between tenants | High | Low | Row-level security, automated isolation tests in CI, external penetration test before launch |
| LLM cost grows faster than revenue | Medium | Medium | Per-tenant AI usage tracking, caching, smaller models for simple tasks, AI limits by plan |
| Low adoption because employees keep using spreadsheets or email | High | Medium | Mobile-first capture, email forwarding, 3-tap submit, onboarding playbook for pilots |
| Complex approval rules differ by company | Medium | High | Visual rule builder plus templates for common IT company setups |
| Accounting integration delays | Medium | Medium | Ship CSV / Excel exports first; build connectors in order of pilot demand |
| Regulatory change (DPDP rules, GST) | Medium | Low | Compliance review each quarter; tax logic kept configurable |

### Dependencies

- 3–5 pilot companies committed by week 4, with sample receipts and policies.
- Cloud account, LLM API contract with zero data retention, and SSO app registrations by week 3.
- Legal review of privacy policy, terms and data processing agreement before pilot.

### Open questions

- [ ] Is this a SaaS product for many companies, or an internal tool for one company? (This draft assumes multi-tenant SaaS.)
- [ ] Which markets at launch: India only, or also US / Middle East? This decides currencies, tax fields and data residency.
- [ ] Pricing model: per active user per month, or tiered plans with AI features in higher tiers?
- [ ] Which accounting tool do pilot customers use most (Tally, Zoho Books, QuickBooks)?
- [ ] Should corporate cards and direct payouts move into version 1?
- [ ] Preferred tech stack and cloud, if the team already has one?
