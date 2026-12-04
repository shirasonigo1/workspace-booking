// Makes a fresh key pair for one smoke-test run (TASKS T2.10). The API gets only the public
// half; the private half stays in e2e/.auth/ (gitignored) for the test to sign its token.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { exportJWK, generateKeyPair } from 'jose';

const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
const kid = `e2e-${Date.now()}`;
const pub = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
const priv = { ...(await exportJWK(privateKey)), kid, alg: 'ES256' };
const dir = path.join(import.meta.dirname, '.auth');
mkdirSync(dir, { recursive: true });
writeFileSync(
  path.join(dir, 'keys.json'),
  JSON.stringify({ jwks: { keys: [pub] }, privateJwk: priv }),
  { mode: 0o600 },
);
console.log('e2e keys written');
