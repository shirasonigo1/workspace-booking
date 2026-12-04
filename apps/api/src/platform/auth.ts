import {
  createLocalJWKSet,
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  type JSONWebKeySet,
  type JWTVerifyGetKey,
} from 'jose';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';
import { unauthenticated } from './errors';
import type { RequestContext } from './context';

/** Only asymmetric algorithms: tokens are verified locally against the public JWKS (ADR-0004). */
export const ALLOWED_ALGORITHMS = ['ES256', 'RS256'];

export interface VerifiedIdentity {
  subject: string;
  email: string | null;
}

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

export function createTokenVerifier(opts: {
  issuer: string;
  audience: string;
  keys: JWTVerifyGetKey;
}): TokenVerifier {
  return {
    async verify(token) {
      const { payload } = await jwtVerify(token, opts.keys, {
        issuer: opts.issuer,
        audience: opts.audience,
        algorithms: ALLOWED_ALGORITHMS,
        requiredClaims: ['sub', 'exp'],
      });
      if (typeof payload.sub !== 'string' || payload.sub === '') {
        throw new joseErrors.JWTClaimValidationFailed('missing sub', payload, 'sub', 'missing');
      }
      const email =
        typeof payload.email === 'string' && payload.email !== '' ? payload.email : null;
      return { subject: payload.sub, email };
    },
  };
}

export function createSupabaseVerifier(auth: {
  issuer: string;
  audience: string;
  jwksUrl: string;
}) {
  return createTokenVerifier({
    issuer: auth.issuer,
    audience: auth.audience,
    keys: createRemoteJWKSet(new URL(auth.jwksUrl)),
  });
}

/** Issuer and audience of test-only tokens; Supabase tokens never carry this issuer. */
export const E2E_ISSUER = 'urn:wb:e2e';
export const E2E_AUDIENCE = 'authenticated';

/** Test-only sign-in (config.ts decides whether it may be used at all). */
export function createE2EVerifier(jwks: { keys: Record<string, unknown>[] }) {
  return createTokenVerifier({
    issuer: E2E_ISSUER,
    audience: E2E_AUDIENCE,
    keys: createLocalJWKSet(jwks as unknown as JSONWebKeySet),
  });
}

export type ContextResolver = (
  identity: VerifiedIdentity,
  requestId: string,
) => Promise<RequestContext>;

/** Verifies the bearer token, then resolves the app user and attaches req.ctx. */
export function authenticate(
  verifier: TokenVerifier,
  resolve: ContextResolver,
  logger: Logger,
): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match?.[1]) throw unauthenticated();

    let identity: VerifiedIdentity;
    try {
      identity = await verifier.verify(match[1]);
    } catch (err) {
      // Log the reason, never the token.
      logger.info({ reason: (err as Error).name, requestId: req.id }, 'token rejected');
      throw unauthenticated('Invalid or expired token');
    }
    req.ctx = await resolve(identity, String(req.id));
    next();
  };
}
