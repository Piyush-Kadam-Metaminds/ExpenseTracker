import type { Response } from 'express';
import { SESSION_COOKIE, STEP_COOKIE } from '../common/auth-user';
import { STEP_TTL_MINUTES } from '../common/security';
import type { AppEnv } from '../config/env';

// Strict same-site, httpOnly cookies: the browser never exposes the token to scripts
// and never sends it on cross-site requests, which also blocks CSRF.
const options = (env: AppEnv) => ({ httpOnly: true, sameSite: 'strict' as const, secure: env.isProduction, path: '/' });

export function setSession(res: Response, token: string, env: AppEnv): void {
  res.clearCookie(STEP_COOKIE, options(env));
  res.cookie(SESSION_COOKIE, token, options(env));
}

/** The password was right and a code is still to come. Whoever was signed in here before no longer is. */
export function setStep(res: Response, token: string, env: AppEnv): void {
  res.clearCookie(SESSION_COOKIE, options(env));
  res.cookie(STEP_COOKIE, token, { ...options(env), maxAge: STEP_TTL_MINUTES * 60_000 });
}

export function clearCookies(res: Response, env: AppEnv): void {
  res.clearCookie(SESSION_COOKIE, options(env));
  res.clearCookie(STEP_COOKIE, options(env));
}
