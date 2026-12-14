import { Role } from '@prisma/client';

export type StepMethod = 'APP' | 'EMAIL';

/** Finance and admins always need a second step; for everyone else it is their choice. */
export const needsTwoSteps = (roles: Role[]) => roles.includes(Role.FINANCE) || roles.includes(Role.ADMIN);

/** What this person must enter after their password, if anything. An app always goes before email. */
export function stepFor(user: { roles: Role[]; twoStep: { appSecret: string | null } | null }): StepMethod | null {
  if (user.twoStep?.appSecret) return 'APP';
  return needsTwoSteps(user.roles) ? 'EMAIL' : null;
}
