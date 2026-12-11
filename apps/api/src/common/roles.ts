import { Role } from '@prisma/client';

/** Roles that may file and change their own expenses. Auditor alone is read-only. */
export const FILERS: Role[] = [Role.EMPLOYEE, Role.MANAGER, Role.FINANCE, Role.ADMIN];
