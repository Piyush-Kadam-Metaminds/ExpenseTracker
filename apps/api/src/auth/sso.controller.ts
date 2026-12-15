import { Controller, Get, Inject, NotFoundException, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators';
import { APP_ENV, AppEnv } from '../config/env';
import { setSession, setStep } from './cookies';
import { Provider, PROVIDERS, SSO_STATE_MINUTES, SsoService } from './sso.service';

/** Holds the state of a sign-in that went to the provider. Lax, so it comes back with the provider's redirect. */
const STATE_COOKIE = 'et_sso';

@Controller('auth/sso')
export class SsoController {
  constructor(
    private readonly sso: SsoService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** Which buttons the sign-in page shows. */
  @Public()
  @Get()
  offered() {
    return this.sso.offered;
  }

  @Public()
  @Get(':provider')
  async start(@Param('provider') name: string, @Query('next') next: unknown, @Res() res: Response): Promise<void> {
    const { url, state } = await this.sso.start(provider(name), next);
    res.cookie(STATE_COOKIE, state, this.stateCookie());
    res.set('Cache-Control', 'no-store').redirect(302, url);
  }

  /**
   * The provider sends the browser here. The answer is a page that moves on to the sign-in page by itself:
   * after a redirect from another site the browser would hold back the session cookie, which is strict.
   */
  @Public()
  @Get(':provider/callback')
  async callback(@Param('provider') name: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response): Promise<void> {
    const cookie = (req.cookies as Record<string, string> | undefined)?.[STATE_COOKIE];
    const result = await this.sso.finish(provider(name), query, cookie);
    res.clearCookie(STATE_COOKIE, this.stateCookie(false));
    let outcome: string;
    if ('error' in result) {
      outcome = result.error;
    } else if (result.signIn.step) {
      setStep(res, result.signIn.token, this.env);
      outcome = 'step';
    } else {
      setSession(res, result.signIn.token, this.env);
      outcome = 'ok';
    }
    const to = `/login?${new URLSearchParams({ sso: outcome, next: result.next }).toString()}`;
    res
      .status(200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        // The address held the code from the provider.
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'",
      })
      .send(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${escape(to)}"><title>Signing in</title><p><a href="${escape(to)}">Continue</a></p>`);
  }

  /** Clearing it must leave out maxAge, which would keep it. */
  private stateCookie(keep = true) {
    return { httpOnly: true, sameSite: 'lax' as const, secure: this.env.isProduction, path: '/', ...(keep && { maxAge: SSO_STATE_MINUTES * 60_000 }) };
  }
}

function provider(name: string): Provider {
  if (!(PROVIDERS as readonly string[]).includes(name)) throw new NotFoundException();
  return name as Provider;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
