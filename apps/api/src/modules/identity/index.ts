import type { Db } from '../../platform/db';
import type { EmailSender } from '../../platform/email';
import { identityService } from './service';
import { identityRoutes } from './routes';

/** Module entry point. */
export function createIdentityModule(db: Db, email: EmailSender) {
  const service = identityService(db, email);
  return { service, routes: identityRoutes(service) };
}

export type { IdentityService } from './service';
