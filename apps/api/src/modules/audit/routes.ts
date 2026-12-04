import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import type { AuditService } from './service';

export function auditRoutes(service: AuditService): Router {
  const router = Router();
  router.get('/admin/audit-log', requireRole('org_admin'), async (req, res) => {
    res.json(await service.list(requireCtx(req), req.query));
  });
  return router;
}
