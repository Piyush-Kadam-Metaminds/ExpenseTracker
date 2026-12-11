# Design: approval delegation (APR-05), in progress

Status: designed, not built. Branch `feat/approval-delegation`.

- New `Delegation` model: tenantId, delegatorId, delegateId, startDate and endDate (`@db.Date`, inclusive, read in the tenant's timezone), cancelledAt, createdAt. Forced row-level security with the `tenant_isolation` policy, like every tenant table.
- Delegation is checked when someone acts, not by moving claims, so no scheduled job is needed. While a delegation is active, the delegate can view, approve, reject or send back claims whose current `approverId` is the delegator. The delegator can still act.
- The usual rules still apply. The delegate cannot act on a claim they filed. They also cannot act if they already approved a step of the claim, or approve a later one.
- Role steps (Finance) are not delegated, because others in finance cover them.
- The decision records `decidedBy` as the delegate, and the event comment says "on behalf of X".
- Notifications go to the delegate as well as the delegator when a claim reaches the delegator.
- Delegations are not passed on: the delegate's own delegation does not cover claims delegated to them.
- Each delegator can have at most one delegation whose dates overlap.
- Deactivating either person cancels their delegations.
- API:
  - `GET /delegations` lists mine, given and received.
  - `POST /delegations` takes `{delegateId, startDate, endDate}`. Admins may also pass `delegatorId`.
  - `DELETE /delegations/:id` cancels a delegation.
  - `GET /delegations/candidates` lists active people other than the caller.
- Code to change: `expenses.service.ts` (the approvals list query, `canView`, `isCurrentApprover`, `decide`), `notifications.service.ts` (`toApprovers`), and `users.service.ts` (cancel on deactivate).
- Web:
  - The account page gets a delegation section.
  - On the claim page, "Waiting on" shows the delegate.
  - The Approvals list shows "for X" on delegated items.
