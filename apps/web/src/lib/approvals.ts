import { money, STEP_KIND_LABEL } from './format';
import type { ApprovalRule } from './types';

/** Which claims a rule is for. */
export function claimsOf(r: ApprovalRule, currency: string): string {
  const parts = [
    r.minAmount !== null && `${money(r.minAmount, currency)} or more`,
    r.category?.name,
    r.department && `${r.department.name} department`,
    r.project && `project ${r.project.code}`,
    r.grade && `grade ${r.grade}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Every claim';
}

/** Who approves, in order. */
export const approversOf = (r: ApprovalRule) => r.steps.map((s) => (s.kind === 'SPECIFIC_USER' ? (s.user?.name ?? 'Removed person') : STEP_KIND_LABEL[s.kind])).join(' → ');
