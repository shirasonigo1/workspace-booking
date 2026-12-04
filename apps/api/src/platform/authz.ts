import type { Request, RequestHandler } from 'express';
import type { Role } from '@wb/shared';
import { forbidden, unauthenticated } from './errors';
import type { RequestContext } from './context';

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    const ctx = requireCtx(req);
    if (!roles.some((r) => ctx.roles.includes(r))) throw forbidden();
    next();
  };
}

export function requireCtx(req: Request): RequestContext {
  if (!req.ctx) throw unauthenticated();
  return req.ctx;
}
