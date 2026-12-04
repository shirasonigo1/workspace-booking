import type { Db } from '../../platform/db';
import type { PolicyService } from '../policy';
import { catalogService } from './service';
import { catalogRoutes } from './routes';

export function createCatalogModule(db: Db, policy: PolicyService) {
  const service = catalogService(db, policy);
  return { service, routes: catalogRoutes(service) };
}

export type { CatalogService, BookableResource } from './service';
