import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { CatalogService } from './service';

export function catalogRoutes(service: CatalogService): Router {
  const router = Router();
  const catalogAdmin = requireRole('org_admin', 'resource_admin');

  // ---- admin ----
  router.get('/admin/locations', catalogAdmin, async (req, res) => {
    res.json(await service.listLocations(requireCtx(req)));
  });
  router.post('/admin/locations', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createLocation(requireCtx(req), req.body));
  });
  router.patch('/admin/locations/:id', catalogAdmin, async (req, res) => {
    res.json(
      await service.updateLocation(requireCtx(req), idParam(req.params.id, 'Location'), req.body),
    );
  });

  router.get('/admin/resource-types', catalogAdmin, async (req, res) => {
    res.json(await service.listTypes(requireCtx(req)));
  });
  router.post('/admin/resource-types', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createType(requireCtx(req), req.body));
  });
  router.patch('/admin/resource-types/:id', catalogAdmin, async (req, res) => {
    res.json(
      await service.updateType(requireCtx(req), idParam(req.params.id, 'Resource type'), req.body),
    );
  });

  router.get('/admin/resources', catalogAdmin, async (req, res) => {
    res.json(await service.listResources(requireCtx(req), req.query));
  });
  router.post('/admin/resources', catalogAdmin, async (req, res) => {
    res.status(201).json(await service.createResource(requireCtx(req), req.body));
  });
  router.patch('/admin/resources/:id', catalogAdmin, async (req, res) => {
    res.json(
      await service.updateResource(requireCtx(req), idParam(req.params.id, 'Resource'), req.body),
    );
  });
  router.post('/admin/resources/:id/deactivate', catalogAdmin, async (req, res) => {
    res.json(await service.deactivateResource(requireCtx(req), idParam(req.params.id, 'Resource')));
  });

  // ---- employee: only bookable resources (D19, D21) ----
  router.get('/locations', async (req, res) => {
    res.json(await service.catalogLocations(requireCtx(req)));
  });
  router.get('/resource-types', async (req, res) => {
    res.json(await service.catalogTypes(requireCtx(req)));
  });
  router.get('/resources', async (req, res) => {
    res.json(await service.catalogResources(requireCtx(req), req.query as Record<string, unknown>));
  });
  router.get('/resources/:id', async (req, res) => {
    res.json(await service.catalogResource(requireCtx(req), idParam(req.params.id, 'Resource')));
  });

  return router;
}
