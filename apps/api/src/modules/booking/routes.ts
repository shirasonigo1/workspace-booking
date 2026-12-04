import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { BookingService } from './service';

export function bookingRoutes(service: BookingService): Router {
  const router = Router();

  router.get('/resources/:id/availability', async (req, res) => {
    res.json(
      await service.availability(requireCtx(req), idParam(req.params.id, 'Resource'), req.query),
    );
  });
  router.post('/availability/search', async (req, res) => {
    res.json(await service.search(requireCtx(req), req.body));
  });

  router.post('/booking-requests/preview', async (req, res) => {
    res.json(await service.preview(requireCtx(req), req.body));
  });
  router.post(
    '/admin/policy/simulate',
    requireRole('org_admin', 'resource_admin'),
    async (req, res) => {
      res.json(await service.simulate(requireCtx(req), req.body));
    },
  );
  router.post('/booking-requests', async (req, res) => {
    const out = await service.create(requireCtx(req), req.body, req.get('idempotency-key'));
    res.status(out.status).json(out.body);
  });
  router.get('/booking-requests', async (req, res) => {
    res.json(await service.list(requireCtx(req), req.query));
  });
  router.get('/booking-requests/:id', async (req, res) => {
    res.json(await service.get(requireCtx(req), idParam(req.params.id, 'Booking')));
  });
  router.post('/booking-requests/:id/cancel', async (req, res) => {
    res.json(
      await service.cancelRequest(requireCtx(req), idParam(req.params.id, 'Booking'), req.body),
    );
  });

  router.patch('/booking-items/:id', async (req, res) => {
    res.json(
      await service.modify(requireCtx(req), idParam(req.params.id, 'Booking item'), req.body),
    );
  });
  router.post('/booking-items/:id/cancel', async (req, res) => {
    res.json(
      await service.cancelItem(requireCtx(req), idParam(req.params.id, 'Booking item'), req.body),
    );
  });
  router.post(
    '/admin/booking-items/:id/cancel',
    requireRole('org_admin', 'resource_admin'),
    async (req, res) => {
      res.json(
        await service.cancelItem(
          requireCtx(req),
          idParam(req.params.id, 'Booking item'),
          req.body,
          true,
        ),
      );
    },
  );

  return router;
}
