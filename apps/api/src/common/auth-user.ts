import { Role } from '@prisma/client';

/** The signed-in caller, attached to the request by AuthGuard. Every query is scoped by tenantId. */
export interface AuthUser {
  id: string;
  tenantId: string;
  roles: Role[];
  name: string;
  email: string;
  /** Signed in with a second step. Not set outside a request. */
  secondStep?: boolean;
  /** Signed in with a recovery code a short time ago. */
  recovered?: boolean;
}

export interface JwtPayload {
  sub: string;
  tid: string;
  /** Issued-at, in seconds; added by the signer. */
  iat?: number;
  /** Signed in with a second step. */
  mfa?: boolean;
  /** That step was a recovery code. */
  rec?: boolean;
}

/** Whether a token is older than a change that ends earlier sessions. Tokens carry whole seconds. */
export const issuedBefore = (token: JwtPayload, change: Date | null | undefined) => !!change && (token.iat ?? 0) < Math.floor(change.getTime() / 1000);

export const SESSION_COOKIE = 'et_session';
/** Between the password and the second step. It opens nothing else. */
export const STEP_COOKIE = 'et_step';
