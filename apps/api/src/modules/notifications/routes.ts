import { Router } from 'express';
import { requireCtx } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { NotificationsService } from './service';

export function notificationsRoutes(service: NotificationsService): Router {
  const router = Router();
  router.get('/notifications', async (req, res) => {
    res.json(await service.list(requireCtx(req), req.query));
  });
  router.post('/notifications/read-all', async (req, res) => {
    await service.readAll(requireCtx(req));
    res.status(204).end();
  });
  router.post('/notifications/:id/read', async (req, res) => {
    await service.markRead(requireCtx(req), idParam(req.params.id, 'Notification'));
    res.status(204).end();
  });
  return router;
}
