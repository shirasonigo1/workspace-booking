import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/platform/config';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/wb',
  SUPABASE_URL: 'https://abc.supabase.co/',
};

describe('loadConfig', () => {
  it('the assistant is on only with both OPENAI_API_KEY and OPENAI_MODEL; half set is not fatal', () => {
    expect(loadConfig(valid)).toMatchObject({ openai: null, openaiHalfSet: false });
    expect(loadConfig({ ...valid, OPENAI_API_KEY: 'sk-test' })).toMatchObject({
      openai: null,
      openaiHalfSet: true,
    });
    expect(loadConfig({ ...valid, OPENAI_MODEL: 'some-model' }).openaiHalfSet).toBe(true);
    expect(
      loadConfig({ ...valid, OPENAI_API_KEY: 'sk-test', OPENAI_MODEL: 'some-model' }).openai,
    ).toEqual({ apiKey: 'sk-test', model: 'some-model', reasoningEffort: null });
    expect(() => loadConfig({ ...valid, OPENAI_REASONING_EFFORT: 'extreme' })).toThrow(ConfigError);
  });

  it('derives issuer and JWKS URL from SUPABASE_URL', () => {
    const c = loadConfig(valid);
    expect(c.auth.issuer).toBe('https://abc.supabase.co/auth/v1');
    expect(c.auth.jwksUrl).toBe('https://abc.supabase.co/auth/v1/.well-known/jwks.json');
    expect(c.auth.audience).toBe('authenticated');
    expect(c.port).toBe(3000);
  });

  it('uses an explicit JWKS URL when given, and treats an empty one as unset', () => {
    expect(
      loadConfig({ ...valid, SUPABASE_JWKS_URL: 'https://abc.supabase.co/auth/v1/jwks' }).auth
        .jwksUrl,
    ).toBe('https://abc.supabase.co/auth/v1/jwks');
    expect(loadConfig({ ...valid, SUPABASE_JWKS_URL: '' }).auth.jwksUrl).toMatch(/well-known/);
  });

  it('fails fast listing every missing variable', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({ SUPABASE_URL: '' });
    } catch (err) {
      expect((err as Error).message).toContain('DATABASE_URL');
      expect((err as Error).message).toContain('SUPABASE_URL');
    }
  });

  it.each([['0'], ['70000'], ['abc']])('rejects PORT=%s', (port) => {
    expect(() => loadConfig({ ...valid, PORT: port })).toThrow(/PORT/);
  });

  it('CRON_SECRET: unset or empty → null; short → refused', () => {
    expect(loadConfig(valid).cronSecret).toBeNull();
    expect(loadConfig({ ...valid, CRON_SECRET: '' }).cronSecret).toBeNull();
    expect(loadConfig({ ...valid, CRON_SECRET: 'x'.repeat(32) }).cronSecret).toBe('x'.repeat(32));
    expect(() => loadConfig({ ...valid, CRON_SECRET: 'short' })).toThrow(/CRON_SECRET/);
  });
});

describe('test-only sign-in (E2E_AUTH_JWKS)', () => {
  const jwks = JSON.stringify({ keys: [{ kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }] });
  const e2e = {
    ...valid,
    DATABASE_URL: 'postgresql://u:p@localhost:5432/wb_e2e',
    E2E_AUTH_JWKS: jwks,
  };

  it('is off unless set', () => {
    expect(loadConfig(valid).auth.e2eJwks).toBeNull();
  });

  it('is allowed on a local *_e2e database outside production and Vercel', () => {
    expect(loadConfig(e2e).auth.e2eJwks?.keys).toHaveLength(1);
    for (const host of ['127.0.0.1', '[::1]', 'db']) {
      expect(
        loadConfig({ ...e2e, DATABASE_URL: `postgresql://u:p@${host}:5432/x_e2e` }).auth.e2eJwks,
      ).not.toBeNull();
    }
  });

  it.each([
    ['production', { NODE_ENV: 'production' }, 'NODE_ENV is production'],
    ['on Vercel', { VERCEL: '1' }, 'running on Vercel'],
    [
      'remote database',
      { DATABASE_URL: 'postgresql://u:p@db.abc.supabase.co:5432/wb_e2e' },
      'not a local database',
    ],
    [
      'pooler host',
      { DATABASE_URL: 'postgresql://u:p@aws-0-eu.pooler.supabase.com:6543/postgres' },
      'not a local database',
    ],
    [
      'host that only starts with localhost',
      { DATABASE_URL: 'postgresql://u:p@localhost.evil.com:5432/wb_e2e' },
      'not a local database',
    ],
    [
      'dev database',
      { DATABASE_URL: 'postgresql://u:p@localhost:5432/wb' },
      'does not end in _e2e',
    ],
    [
      'test database',
      { DATABASE_URL: 'postgresql://u:p@localhost:5432/wb_test' },
      'does not end in _e2e',
    ],
    [
      '_e2e only in a parameter',
      { DATABASE_URL: 'postgresql://u:p@localhost:5432/wb?x=_e2e' },
      'does not end in _e2e',
    ],
    [
      'a private key',
      { E2E_AUTH_JWKS: JSON.stringify({ keys: [{ kty: 'EC', d: 'secret' }] }) },
      'public keys only',
    ],
    ['not JSON', { E2E_AUTH_JWKS: 'nope' }, 'JSON web key set'],
    ['empty key set', { E2E_AUTH_JWKS: '{"keys":[]}' }, 'JSON web key set'],
  ])('refuses to start: %s', (_n, patch, message) => {
    expect(() => loadConfig({ ...e2e, ...patch })).toThrow(message);
  });
});
