import type { Db } from '../../platform/db';
import { approvalsService } from './service';

export function createApprovalsModule(db: Db) {
  return { service: approvalsService(db) };
}
export { approvalsRoutes } from './routes';
export type { ApprovalsService } from './service';
