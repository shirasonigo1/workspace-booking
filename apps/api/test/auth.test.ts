import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ErrorEnvelope, MeResponse } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { signToken, TEST_AUDIENCE, TEST_ISSUER } from './helpers/auth';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

const me = (app: ReturnType<typeof buildTestApp>['app'], token?: string) => {
  const req = request(app).get('/api/v1/me');
  return token ? req.set('authorization', `Bearer ${token}`) : req;
};
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;

describe('authentication', () => {
  const { app } = buildTestApp();

  it('no token → 401', async () => {
    const res = await me(app);
    expect(res.status).toBe(401);
    expect(code(res.body)).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['garbage', 'Bearer not-a-jwt'],
    ['wrong scheme', 'Basic abc'],
    ['empty bearer', 'Bearer '],
  ])('%s → 401', async (_name, header) => {
    const res = await request(app).get('/api/v1/me').set('authorization', header);
    expect(res.status).toBe(401);
  });

  it('wrong issuer, wrong audience, expired → 401', async () => {
    const sub = randomUUID();
    for (const token of [
      await signToken({ sub, issuer: 'https://evil.example/auth/v1' }),
      await signToken({ sub, audience: 'anon' }),
      await signToken({ sub, expiresIn: Math.floor(Date.now() / 1000) - 60 }),
    ]) {
      expect((await me(app, token)).status).toBe(401);
    }
  });

  it('HS256 token (legacy shared secret) is refused even with valid claims → 401', async () => {
    const token = await new SignJWT({ email: 'x@example.com' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(randomUUID())
      .setIssuer(TEST_ISSUER)
      .setAudience(TEST_AUDIENCE)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-shared-secret-of-sufficient-length-123'));
    expect((await me(app, token)).status).toBe(401);
  });

  it('valid token for an unknown user with no invite → 403', async () => {
    const res = await me(
      app,
      await signToken({ sub: randomUUID(), email: 'stranger@example.com' }),
    );
    expect(res.status).toBe(403);
    expect(code(res.body)).toBe('FORBIDDEN');
  });

  it('first sign-in links an invited user by email (case-insensitive), then uses the subject', async () => {
    const org = await createOrg();
    const invited = await createUser(org.id, { email: 'Dana@Example.com', status: 'invited' });
    const sub = randomUUID();

    const first = await me(app, await signToken({ sub, email: 'dana@example.com' }));
    expect(first.status).toBe(200);
    const body = MeResponse.parse(first.body);
    expect(body.user.id).toBe(invited.id);
    expect(body.organization.id).toBe(org.id);
    expect(body.roles).toEqual(['employee']);

    const stored = await db.user.findUniqueOrThrow({ where: { id: invited.id } });
    expect(stored.authSubject).toBe(sub);
    expect(stored.status).toBe('active');

    // Later sign-ins are by subject; the email claim no longer matters.
    const again = await me(app, await signToken({ sub, email: 'changed@example.com' }));
    expect(again.status).toBe(200);
  });

  it('an email invited in two organisations is refused rather than guessed → 403', async () => {
    const a = await createOrg();
    const b = await createOrg();
    await createUser(a.id, { email: 'twice@example.com', status: 'invited' });
    await createUser(b.id, { email: 'twice@example.com', status: 'invited' });
    const res = await me(app, await signToken({ sub: randomUUID(), email: 'twice@example.com' }));
    expect(res.status).toBe(403);
  });

  it('a new sign-in cannot take over an already linked account by email → 403', async () => {
    const org = await createOrg();
    await createUser(org.id, { email: 'linked@example.com', status: 'active' });
    const res = await me(app, await signToken({ sub: randomUUID(), email: 'linked@example.com' }));
    expect(res.status).toBe(403);
  });

  it('deactivated user → 403, both when linked and when invited-then-deactivated', async () => {
    const org = await createOrg();
    const linked = await createUser(org.id, { status: 'deactivated', authSubject: randomUUID() });
    expect((await me(app, await signToken({ sub: linked.authSubject! }))).status).toBe(403);

    await createUser(org.id, {
      email: 'gone@example.com',
      status: 'deactivated',
      authSubject: null,
    });
    const res = await me(app, await signToken({ sub: randomUUID(), email: 'gone@example.com' }));
    expect(res.status).toBe(403);
  });

  it('two concurrent first sign-ins for the same invite both resolve to the same user', async () => {
    const org = await createOrg();
    const invited = await createUser(org.id, { email: 'race@example.com', status: 'invited' });
    const token = await signToken({ sub: randomUUID(), email: 'race@example.com' });
    const results = await Promise.all([me(app, token), me(app, token), me(app, token)]);
    for (const r of results) {
      expect(r.status).toBe(200);
      expect(MeResponse.parse(r.body).user.id).toBe(invited.id);
    }
  });

  it('never writes the bearer token to the logs', async () => {
    const t = buildTestApp();
    const org = await createOrg();
    const user = await createUser(org.id);
    const good = await signToken({ sub: user.authSubject! });
    const bad = good.slice(0, -4) + 'AAAA';
    await me(t.app, good);
    await me(t.app, bad);
    const logs = t.logs();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toContain(good);
    expect(logs).not.toContain(bad);
    expect(logs).not.toContain(good.split('.')[2]!);
  });
});
