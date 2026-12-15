import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { APP_ENV, AppEnv, SsoClient } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem } from '../prisma/tenant-context';
import { AuthService, SignIn } from './auth.service';
import { LOCKED } from './two-step.service';

export type Provider = 'google' | 'microsoft';
export const PROVIDERS: readonly Provider[] = ['google', 'microsoft'];

/** Why signing in with a provider did not work, for the sign-in page to explain. */
export type SsoError = 'cancelled' | 'expired' | 'failed' | 'not-allowed' | 'inactive' | 'invited' | 'locked';

/** The sign-in started here is finished within this time, or started again. */
export const SSO_STATE_MINUTES = 10;
const TOKEN_TIMEOUT_MS = 10_000;
/** Clocks differ a little between servers. */
const SKEW_S = 120;

interface ProviderInfo {
  authorize: string;
  token: string;
  /** Whether the ID token comes from where this provider signs its people in. */
  issuer: (iss: unknown, claims: Claims) => boolean;
}

const INFO: Record<Provider, ProviderInfo> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    issuer: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
  },
  // Work and school accounts of any organization; the company says which one is its own.
  microsoft: {
    authorize: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
    issuer: (iss, c) => typeof c.tid === 'string' && iss === `https://login.microsoftonline.com/${c.tid}/v2.0`,
  },
};

type Claims = Record<string, unknown>;

/** What the browser keeps between leaving for the provider and coming back. */
interface State {
  p: Provider;
  s: string;
  n: string;
  v: string;
  next: string;
}

/**
 * Signing in with Google Workspace or Microsoft Entra ID (AUTH-02), by the authorization code flow with PKCE.
 * It only lets in people who have an account here, and only from the Google domain or Microsoft tenant their
 * company has named: an email address alone proves little, since anyone who runs a Microsoft directory can give
 * an account any address. It takes the place of the password; finance and admins still enter a code after it.
 */
@Injectable()
export class SsoService {
  private readonly logger = new Logger(SsoService.name);
  private readonly stateSecret: string;
  /** Replaced in tests by one that answers for the provider. */
  fetch: typeof fetch = (input, init) => fetch(input, init);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {
    this.stateSecret = Buffer.from(hkdfSync('sha256', env.jwtSecret, '', 'sso-state', 32)).toString('hex');
  }

  /** Which providers this installation offers. */
  get offered(): Record<Provider, boolean> {
    return { google: !!this.env.sso.google, microsoft: !!this.env.sso.microsoft };
  }

  /** Where to send the browser, and what it must keep until it comes back. */
  async start(provider: Provider, next: unknown): Promise<{ url: string; state: string }> {
    const client = this.client(provider);
    const state: State = { p: provider, s: random(), n: random(), v: random(), next: cleanNext(next) };
    const url = new URL(INFO[provider].authorize);
    url.search = new URLSearchParams({
      client_id: client.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri(provider),
      scope: 'openid email profile',
      state: state.s,
      nonce: state.n,
      code_challenge: createHash('sha256').update(state.v).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { url: url.toString(), state: await this.jwt.signAsync({ ...state }, { secret: this.stateSecret, expiresIn: `${SSO_STATE_MINUTES}m` }) };
  }

  /** The provider sent the browser back. */
  async finish(provider: Provider, query: Record<string, unknown>, cookie: string | undefined): Promise<{ next: string } & ({ signIn: SignIn } | { error: SsoError })> {
    const client = this.client(provider);
    let state: State;
    try {
      state = await this.jwt.verifyAsync<State & { exp: number }>(cookie ?? '', { secret: this.stateSecret });
    } catch {
      return { next: '/expenses', error: 'expired' };
    }
    const fail = (error: SsoError) => ({ next: state.next, error });
    // Only the browser that started can finish, and only for the provider it went to.
    if (state.p !== provider || typeof query.state !== 'string' || query.state !== state.s) return fail('expired');
    if (query.error === 'access_denied') return fail('cancelled');
    if (query.error) {
      // Such as an app that the company's directory admin has not approved yet.
      this.logger.warn(`${provider} refused to sign someone in: ${text(query.error).slice(0, 100)}: ${text(query.error_description).slice(0, 500)}`);
      return fail('failed');
    }
    if (typeof query.code !== 'string' || !query.code || query.code.length > 4096) return fail('failed');

    let claims: Claims;
    try {
      claims = await this.exchange(provider, client, query.code, state);
    } catch (e) {
      this.logger.warn(`Signing in with ${provider} failed: ${e instanceof Error ? e.message : String(e)}`);
      return fail('failed');
    }
    const email = this.emailOf(provider, claims);
    // From where they signed in, for the log: never the address.
    const from = provider === 'google' ? `Google domain ${text(claims.hd) || 'none'}` : `Entra tenant ${text(claims.tid)}`;
    // No account and an account of another company look the same, so this tells nobody who has one.
    const refuse = (why: string) => {
      this.logger.warn(`Refused signing in with ${provider} from ${from}: ${why}`);
      return fail('not-allowed');
    };
    if (!email) return refuse('no verified address');

    try {
      return await asSystem(async () => {
        const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, tenant: { select: { googleDomain: true, entraTenantId: true } } } });
        if (!user) return refuse('no account');
        const allowed =
          provider === 'google'
            ? !!user.tenant.googleDomain && claims.hd === user.tenant.googleDomain
            : !!user.tenant.entraTenantId && claims.tid === user.tenant.entraTenantId;
        if (!allowed) return refuse(`not the company's own, for user ${user.id}`);
        const signIn = await this.auth.enterFromProvider(user.id);
        if (typeof signIn === 'string') return fail(signIn);
        this.logger.log(`User ${user.id} signed in with ${provider} from ${from}`);
        return { next: state.next, signIn };
      });
    } catch (e) {
      // Such as a second step locked after wrong codes, or mail that could not be sent.
      if (e instanceof BadRequestException && e.message === LOCKED) return fail('locked');
      this.logger.error(`Signing in with ${provider} failed after the provider: ${e instanceof Error ? e.message : String(e)}`);
      return fail('failed');
    }
  }

  /**
   * Trades the code for the ID token. It comes straight from the provider over https, so its signature need not
   * be checked (OpenID Connect Core 3.1.3.7); what it says is.
   */
  private async exchange(provider: Provider, client: SsoClient, code: string, state: State): Promise<Claims> {
    const res = await this.fetch(INFO[provider].token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri(provider),
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code_verifier: state.v,
      }),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      redirect: 'error',
    });
    if (!res.ok) throw new Error(`the token endpoint answered ${res.status}`);
    const body = (await res.json()) as { id_token?: unknown };
    if (typeof body.id_token !== 'string') throw new Error('no ID token');
    const parts = body.id_token.split('.');
    if (parts.length !== 3) throw new Error('the ID token is not a JWT');
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
    if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) throw new Error('the ID token has no claims');
    const c = claims as Claims;
    const now = Date.now() / 1000;
    if (!INFO[provider].issuer(c.iss, c)) throw new Error(`unexpected issuer ${String(c.iss)}`);
    if (!(c.aud === client.clientId || (Array.isArray(c.aud) && c.aud.includes(client.clientId)))) throw new Error('the ID token is for another app');
    if (typeof c.exp !== 'number' || c.exp < now - SKEW_S) throw new Error('the ID token has expired');
    if (typeof c.iat === 'number' && c.iat > now + SKEW_S) throw new Error('the ID token is from the future');
    if (c.nonce !== state.n) throw new Error('the ID token is for another sign-in');
    return c;
  }

  /** The address the account has, lowercased as ours are. Google says whether it is verified; in Entra, the tenant vouches for it. */
  private emailOf(provider: Provider, c: Claims): string | null {
    const value = provider === 'google' ? (c.email_verified === true ? c.email : null) : (c.email ?? c.preferred_username);
    if (typeof value !== 'string' || value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
    return value.trim().toLowerCase();
  }

  private client(provider: Provider): SsoClient {
    const client = this.env.sso[provider];
    if (!client) throw new NotFoundException(`Signing in with ${provider === 'google' ? 'Google' : 'Microsoft'} is not turned on`);
    return client;
  }

  /** Registered with the provider. The web app forwards /api to this API. */
  redirectUri(provider: Provider): string {
    return `${this.env.webAppUrl}/api/auth/sso/${provider}/callback`;
  }
}

const random = () => randomBytes(32).toString('base64url');

/** A path on this site; the web app checks it again before going there. */
function cleanNext(next: unknown): string {
  return typeof next === 'string' && next.length <= 500 && /^\/(?![/\\])[\x21-\x7e]*$/.test(next) ? next : '/expenses';
}

/** A value from the query or the ID token, which may be anything. */
function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
