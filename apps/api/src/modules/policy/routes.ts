import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { PolicyService } from './service';

export function policyRoutes(service: PolicyService): Router {
  const router = Router();
  const catalogAdmin = requireRole('org_admin', 'resource_admin');

  router.get('/admin/access-grants', catalogAdmin, async (req, res) => {
    res.json(await service.listGrants(requireCtx(req)));
  });
  router.post('/admin/access-grants', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createGrant(requireCtx(req), req.body));
  });
  router.delete('/admin/access-grants/:id', catalogAdmin, async (req, res) => {
    await service.deleteGrant(requireCtx(req), idParam(req.params.id, 'Access grant'));
    res.status(204).end();
  });
  router.get('/admin/booking-rules', catalogAdmin, async (req, res) => {
    res.json(await service.listRules(requireCtx(req)));
  });
  router.post('/admin/booking-rules', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createRule(requireCtx(req), req.body));
  });
  router.patch('/admin/booking-rules/:id', catalogAdmin, async (req, res) => {
    res.json(
      await service.updateRule(requireCtx(req), idParam(req.params.id, 'Booking rule'), req.body),
    );
  });
  router.delete('/admin/booking-rules/:id', catalogAdmin, async (req, res) => {
    await service.deleteRule(requireCtx(req), idParam(req.params.id, 'Booking rule'));
    res.status(204).end();
  });
  router.get('/admin/approval-rules', catalogAdmin, async (req, res) => {
    res.json(await service.listApprovalRules(requireCtx(req)));
  });
  router.post('/admin/approval-rules', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createApprovalRule(requireCtx(req), req.body));
  });
  router.patch('/admin/approval-rules/:id', catalogAdmin, async (req, res) => {
    res.json(
      await service.updateApprovalRule(
        requireCtx(req),
        idParam(req.params.id, 'Approval rule'),
        req.body,
      ),
    );
  });
  router.delete('/admin/approval-rules/:id', catalogAdmin, async (req, res) => {
    await service.deleteApprovalRule(requireCtx(req), idParam(req.params.id, 'Approval rule'));
    res.status(204).end();
  });
  return router;
}
