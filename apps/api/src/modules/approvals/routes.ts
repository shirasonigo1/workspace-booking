import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { BookingService } from '../booking';

/** D6: org admins see one queue and any of them decides. The booking service does the work. */
export function approvalsRoutes(booking: BookingService): Router {
  const router = Router();
  const orgAdmin = requireRole('org_admin');
  router.get('/approvals', orgAdmin, async (req, res) => {
    res.json(await booking.approvalQueue(requireCtx(req), req.query));
  });
  router.post('/approvals/:id/approve', orgAdmin, async (req, res) => {
    res.json(
      await booking.approve(
        requireCtx(req),
        idParam(req.params.id, 'Approval'),
        req.body,
        req.get('idempotency-key'),
      ),
    );
  });
  router.post('/approvals/:id/reject', orgAdmin, async (req, res) => {
    res.json(
      await booking.reject(
        requireCtx(req),
        idParam(req.params.id, 'Approval'),
        req.body,
        req.get('idempotency-key'),
      ),
    );
  });
  return router;
}
