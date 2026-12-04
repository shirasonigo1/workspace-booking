import type { Role } from '@wb/shared';

/** Who is acting, for which organisation. Built by the auth middleware; never from request bodies. */
export interface RequestContext {
  orgId: string;
  userId: string;
  roles: Role[];
  groupIds: string[];
  requestId: string;
  actor: 'user' | 'assistant' | 'system';
}

declare module 'express-serve-static-core' {
  interface Request {
    ctx?: RequestContext;
  }
}
