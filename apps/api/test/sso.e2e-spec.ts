import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { loadEnv } from '../src/config/env';
import { SsoService } from '../src/auth/sso.service';
import { createApp, invite, registerCompany, Session, takeCode, uniqueEmail } from './helpers';

const GOOGLE = 'test-google-client.apps.googleusercontent.com';
const MICROSOFT = '11111111-2222-3333-4444-555555555555';
const TENANT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OTHER_TENANT = '9b2f8e4a-1c3d-4e5f-8a7b-6c5d4e3f2a1b';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** An ID token as the token endpoint gives it. Its signature is not checked, so it has none worth the name. */
const idToken = (claims: object) => `${b64({ alg: 'RS256' })}.${b64(claims)}.c2ln`;

describe('Signing in with Google or Microsoft', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let sso: SsoService;
  let admin: Session & { email: string };
  let dev: Session & { email: string };
  /** What the token endpoint was asked. */
  let asked: { url: string; body: URLSearchParams }[];

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    sso = app.get(SsoService);
    admin = await registerCompany(app);
    dev = await invite(app, admin, { name: 'Dev' });
    await admin.agent.patch('/company').send({ googleDomain: ' Acme.TEST ', entraTenantId: TENANT.toUpperCase() }).expect(200);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    asked = [];
  });

  /**
   * Goes to the provider and back, as a browser does. `claims` are what the ID token says, besides the
   * nonce, audience and times, which are right unless given. Returns where the page moves on to.
   */
  async function signIn(provider: 'google' | 'microsoft', claims: Record<string, unknown>, opts: { tokenStatus?: number; query?: Record<string, string>; agent?: ReturnType<typeof request.agent> } = {}) {
    const agent = opts.agent ?? request.agent(app.getHttpServer());
    const start = await agent.get(`/auth/sso/${provider}?next=${encodeURIComponent('/budgets?x=1')}`).expect(302);
    const to = new URL(start.headers.location);
    const nonce = to.searchParams.get('nonce')!;
    const now = Math.floor(Date.now() / 1000);
    sso.fetch = (url, init) => {
      asked.push({ url: url instanceof Request ? url.url : url.toString(), body: new URLSearchParams(init?.body as URLSearchParams) });
      const iss = provider === 'google' ? 'https://accounts.google.com' : `https://login.microsoftonline.com/${String(claims.tid)}/v2.0`;
      const token = idToken({ iss, aud: provider === 'google' ? GOOGLE : MICROSOFT, iat: now, exp: now + 3600, nonce, ...claims });
      return Promise.resolve(new Response(JSON.stringify({ id_token: token, access_token: 'x' }), { status: opts.tokenStatus ?? 200, headers: { 'Content-Type': 'application/json' } }));
    };
    const query = opts.query ?? { code: 'the-code', state: to.searchParams.get('state')! };
    const back = await agent.get(`/auth/sso/${provider}/callback`).query(query).expect(200);
    const target = new URL(/url=([^"]+)"/.exec(back.text)![1].replace(/&amp;/g, '&'), 'http://web.test');
    return { agent, start, to, back, outcome: target.searchParams.get('sso'), next: target.searchParams.get('next'), path: target.pathname };
  }

  const google = (email: string, over: Record<string, unknown> = {}) => ({ email, email_verified: true, hd: 'acme.test', ...over });
  const microsoft = (email: string, over: Record<string, unknown> = {}) => ({ tid: TENANT, preferred_username: email, ...over });

  it('offers the providers this installation has apps for', async () => {
    expect((await request(app.getHttpServer()).get('/auth/sso').expect(200)).body).toEqual({ google: true, microsoft: true });
    await request(app.getHttpServer()).get('/auth/sso/github').expect(404);
  });

  it('sends the browser to Google with PKCE, and signs in someone of the company from its domain', async () => {
    const { agent, to, outcome, next, path, back, start } = await signIn('google', google(dev.email.toUpperCase()));
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(to.searchParams)).toMatchObject({
      client_id: GOOGLE,
      response_type: 'code',
      redirect_uri: 'http://localhost:3000/api/auth/sso/google/callback',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(String(start.headers['set-cookie'])).toMatch(/^et_sso=.*HttpOnly; SameSite=Lax/);
    const [{ url, body }] = asked;
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(body)).toMatchObject({ grant_type: 'authorization_code', code: 'the-code', client_id: GOOGLE, client_secret: 'test-google-secret', redirect_uri: 'http://localhost:3000/api/auth/sso/google/callback' });
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(to.searchParams.get('code_challenge'));
    expect([path, outcome, next]).toEqual(['/login', 'ok', '/budgets?x=1']);
    expect(back.headers['referrer-policy']).toBe('no-referrer');
    expect(String(back.headers['set-cookie'])).toMatch(/et_sso=;/);
    expect((await agent.get('/auth/me').expect(200)).body.id).toBe(dev.id);
  });

  it('signs in from the Microsoft tenant of the company', async () => {
    const { agent, to, outcome } = await signIn('microsoft', microsoft(dev.email));
    expect(to.origin + to.pathname).toBe('https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize');
    expect(asked[0].url).toBe('https://login.microsoftonline.com/organizations/oauth2/v2.0/token');
    expect(outcome).toBe('ok');
    await agent.get('/auth/me').expect(200);
    // The address may also come as email.
    expect((await signIn('microsoft', microsoft('', { preferred_username: undefined, email: dev.email }))).outcome).toBe('ok');
  });

  it('lets nobody in from another domain or tenant, or with an address Google has not verified', async () => {
    for (const [provider, claims] of [
      ['google', google(dev.email, { hd: 'evil.test' })],
      ['google', google(dev.email, { hd: undefined })],
      ['google', google(dev.email, { email_verified: false })],
      ['microsoft', microsoft(dev.email, { tid: OTHER_TENANT })],
    ] as const) {
      const { agent, outcome } = await signIn(provider, claims);
      expect(outcome).toBe('not-allowed');
      await agent.get('/auth/me').expect(401);
    }
    // A company that has not named its domain lets nobody in with Google.
    const other = await registerCompany(app, 'Other IT');
    expect((await signIn('google', google(other.email))).outcome).toBe('not-allowed');
    // No account looks the same, so nobody learns who has one.
    expect((await signIn('google', google(uniqueEmail('nobody')))).outcome).toBe('not-allowed');
  });

  it('refuses an ID token that is not for this sign-in', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const bad of [{ nonce: 'other' }, { aud: 'another-app' }, { exp: now - 600 }, { iat: now + 600 }, { iss: 'https://evil.test' }]) {
      expect((await signIn('google', google(dev.email, bad))).outcome).toBe('failed');
    }
    // An issuer of another tenant than the one the token names.
    expect((await signIn('microsoft', microsoft(dev.email, { iss: `https://login.microsoftonline.com/${OTHER_TENANT}/v2.0` }))).outcome).toBe('failed');
    expect((await signIn('microsoft', microsoft(dev.email), { tokenStatus: 400 })).outcome).toBe('failed');
  });

  it('needs the same browser and the state the provider was given', async () => {
    const { to } = await signIn('google', google(dev.email));
    // Another browser coming back with that state.
    const stranger = request.agent(app.getHttpServer());
    const back = await stranger.get('/auth/sso/google/callback').query({ code: 'c', state: to.searchParams.get('state')! }).expect(200);
    expect(back.text).toContain('sso=expired');
    expect((await signIn('google', google(dev.email), { query: { code: 'c', state: 'guessed' } })).outcome).toBe('expired');
    expect((await signIn('google', google(dev.email), { query: { error: 'access_denied', state: 'x' } })).outcome).toBe('expired');
    const agent = request.agent(app.getHttpServer());
    const start = await agent.get('/auth/sso/google').expect(302);
    const state = new URL(start.headers.location).searchParams.get('state')!;
    expect((await agent.get('/auth/sso/google/callback').query({ error: 'access_denied', state }).expect(200)).text).toContain('sso=cancelled');
    // Another refusal, such as an app the directory admin has not approved.
    const refused = await agent.get('/auth/sso/google').expect(302);
    const s1 = new URL(refused.headers.location).searchParams.get('state')!;
    expect((await agent.get('/auth/sso/google/callback').query({ error: 'consent_required', state: s1 }).expect(200)).text).toContain('sso=failed');
    // Started for Google, back at Microsoft.
    const again = await agent.get('/auth/sso/google').expect(302);
    const s2 = new URL(again.headers.location).searchParams.get('state')!;
    expect((await agent.get('/auth/sso/microsoft/callback').query({ code: 'c', state: s2 }).expect(200)).text).toContain('sso=expired');
  });

  it('keeps the next page only when it is on this site', async () => {
    const agent = request.agent(app.getHttpServer());
    for (const next of ['//evil.test', 'https://evil.test', '/\\evil.test', '/a b']) {
      const start = await agent.get('/auth/sso/google').query({ next }).expect(302);
      const state = new URL(start.headers.location).searchParams.get('state')!;
      sso.fetch = () => Promise.resolve(new Response('', { status: 500 }));
      const back = await agent.get('/auth/sso/google/callback').query({ code: 'c', state }).expect(200);
      expect(back.text).toContain('next=%2Fexpenses"');
    }
  });

  it('asks finance and admins for the second step, as after a password', async () => {
    const { agent, outcome } = await signIn('google', google(admin.email));
    expect(outcome).toBe('step');
    await agent.get('/auth/me').expect(401);
    expect((await agent.get('/auth/step').expect(200)).body).toEqual({ step: 'EMAIL', email: admin.email });
    await agent.post('/auth/step').send({ code: takeCode(app, admin.email) }).expect(200);
    await agent.get('/auth/me').expect(200);

    // With the second step locked after wrong codes, the page says so instead of showing an error.
    await prisma.twoStep.update({ where: { userId: admin.id }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
    expect((await signIn('google', google(admin.email))).outcome).toBe('locked');
    await prisma.twoStep.update({ where: { userId: admin.id }, data: { lockedUntil: null } });
  });

  it('sends someone invited to their invite first, and lets nobody in who left', async () => {
    const email = uniqueEmail('newcomer');
    await admin.agent.post('/users').send({ name: 'Newcomer', email }).expect(201);
    const { agent, outcome } = await signIn('microsoft', microsoft(email));
    expect(outcome).toBe('invited');
    await agent.get('/auth/me').expect(401);
    expect(await prisma.user.findUniqueOrThrow({ where: { email } })).toMatchObject({ status: 'INVITED' });

    const leaver = await invite(app, admin, { name: 'Leaver' });
    await admin.agent.post(`/users/${leaver.id}/deactivate`).expect(200);
    expect((await signIn('google', google(leaver.email))).outcome).toBe('inactive');
  });

  it('lets only admins name the domain and tenant, and checks them', async () => {
    const company = (await dev.agent.get('/company').expect(200)).body;
    expect(company).toMatchObject({ googleDomain: 'acme.test', entraTenantId: TENANT });
    await dev.agent.patch('/company').send({ googleDomain: 'x.test' }).expect(403);
    for (const googleDomain of ['not a domain', 'gmail.com', 'https://acme.test']) await admin.agent.patch('/company').send({ googleDomain }).expect(400);
    await admin.agent.patch('/company').send({ entraTenantId: 'acme' }).expect(400);
    // Empty turns it off.
    await admin.agent.patch('/company').send({ googleDomain: '' }).expect(200);
    expect((await signIn('google', google(dev.email))).outcome).toBe('not-allowed');
    await admin.agent.patch('/company').send({ googleDomain: 'acme.test' }).expect(200);
  });

  it('is off for a provider without its app, and the pair goes together', () => {
    const base = { DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), BANK_DETAILS_KEY: Buffer.alloc(32).toString('base64') };
    expect(loadEnv(base).sso).toEqual({ google: undefined, microsoft: undefined });
    expect(() => loadEnv({ ...base, GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com' })).toThrow(/go together/);
    expect(() => loadEnv({ ...base, MICROSOFT_CLIENT_ID: 'a b', MICROSOFT_CLIENT_SECRET: 's' })).toThrow(/does not look like/);
    expect(loadEnv({ ...base, MICROSOFT_CLIENT_ID: MICROSOFT, MICROSOFT_CLIENT_SECRET: 's' }).sso.microsoft).toEqual({ clientId: MICROSOFT, clientSecret: 's' });
  });
});
