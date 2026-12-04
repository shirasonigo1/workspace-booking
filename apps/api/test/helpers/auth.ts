import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { createTokenVerifier } from '../../src/platform/auth';

export const TEST_ISSUER = 'https://test-project.supabase.co/auth/v1';
export const TEST_AUDIENCE = 'authenticated';

const { publicKey, privateKey } = await generateKeyPair('ES256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };

export const testVerifier = createTokenVerifier({
  issuer: TEST_ISSUER,
  audience: TEST_AUDIENCE,
  keys: createLocalJWKSet({ keys: [jwk] }),
});

export interface TokenOptions {
  sub: string;
  email?: string;
  issuer?: string;
  audience?: string;
  expiresIn?: string | number;
}

export function signToken(opts: TokenOptions): Promise<string> {
  const claims: Record<string, unknown> = { role: 'authenticated' };
  if (opts.email) claims.email = opts.email;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setSubject(opts.sub)
    .setIssuer(opts.issuer ?? TEST_ISSUER)
    .setAudience(opts.audience ?? TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '5m')
    .sign(privateKey);
}
