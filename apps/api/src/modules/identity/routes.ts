import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { IdentityService } from './service';

export function identityRoutes(service: IdentityService): Router {
  const router = Router();
  const orgAdmin = requireRole('org_admin');
  // Resource admins need to read groups to grant access (D19).
  const catalogAdmin = requireRole('org_admin', 'resource_admin');

  router.get('/me', async (req, res) => {
    res.json(await service.getMe(requireCtx(req)));
  });

  router.get('/admin/users', orgAdmin, async (req, res) => {
    res.json(await service.listUsers(requireCtx(req)));
  });
  router.post('/admin/users', orgAdmin, async (req, res) => {
    res.status(201).json(await service.inviteUser(requireCtx(req), req.body));
  });
  router.patch('/admin/users/:id', orgAdmin, async (req, res) => {
    res.json(await service.updateUser(requireCtx(req), idParam(req.params.id, 'User'), req.body));
  });

  router.get('/admin/groups', catalogAdmin, async (req, res) => {
    res.json(await service.listGroups(requireCtx(req)));
  });
  router.post('/admin/groups', orgAdmin, async (req, res) => {
    res.status(201).json(await service.createGroup(requireCtx(req), req.body));
  });
  router.patch('/admin/groups/:id', orgAdmin, async (req, res) => {
    res.json(await service.updateGroup(requireCtx(req), idParam(req.params.id, 'Group'), req.body));
  });
  router.delete('/admin/groups/:id', orgAdmin, async (req, res) => {
    await service.deleteGroup(requireCtx(req), idParam(req.params.id, 'Group'));
    res.status(204).end();
  });
  router.put('/admin/groups/:id/members', orgAdmin, async (req, res) => {
    res.json(
      await service.setGroupMembers(requireCtx(req), idParam(req.params.id, 'Group'), req.body),
    );
  });

  return router;
}
