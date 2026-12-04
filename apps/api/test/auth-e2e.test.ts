import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { createE2EVerifier, E2E_AUDIENCE, E2E_ISSUER } from '../src/platform/auth';
import { signToken, testVerifier } from './helpers/auth';

const { publicKey, privateKey } = await generateKeyPair('ES256');
const verifier = createE2EVerifier({
  keys: [{ ...(await exportJWK(publicKey)), kid: 'e2e', alg: 'ES256' }],
});
const e2eToken = (key = privateKey, issuer = E2E_ISSUER) =>
  new SignJWT({ email: 'e2e@example.test' })
    .setProtectedHeader({ alg: 'ES256', kid: 'e2e' })
    .setSubject('e2e-user')
    .setIssuer(issuer)
    .setAudience(E2E_AUDIENCE)
    .setExpirationTime('5m')
    .sign(key);

describe('test-only verifier', () => {
  it('accepts a token signed with the run’s private key', async () => {
    expect(await verifier.verify(await e2eToken())).toEqual({
      subject: 'e2e-user',
      email: 'e2e@example.test',
    });
  });

  it('rejects a token signed with any other key', async () => {
    const other = await generateKeyPair('ES256');
    await expect(verifier.verify(await e2eToken(other.privateKey))).rejects.toThrow();
  });

  it('rejects Supabase-issued tokens, and the Supabase verifier rejects test tokens', async () => {
    await expect(verifier.verify(await signToken({ sub: 'x' }))).rejects.toThrow();
    await expect(testVerifier.verify(await e2eToken())).rejects.toThrow();
  });
});
