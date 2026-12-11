import { Role } from '@prisma/client';

/** The signed-in caller, attached to the request by AuthGuard. Every query is scoped by tenantId. */
export interface AuthUser {
  id: string;
  tenantId: string;
  roles: Role[];
  name: string;
  email: string;
}

export interface JwtPayload {
  sub: string;
  tid: string;
  /** Issued-at, in seconds; added by the signer. */
  iat?: number;
}

export const SESSION_COOKIE = 'et_session';
