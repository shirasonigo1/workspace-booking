import type { Db } from '../../platform/db';
import { auditRoutes } from './routes';
import { auditService } from './service';

export function createAuditModule(db: Db) {
  const service = auditService(db);
  return { service, routes: auditRoutes(service) };
}
export { recordAudit, type AuditEntry } from './service';
