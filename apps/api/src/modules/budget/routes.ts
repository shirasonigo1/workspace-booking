import { Router } from 'express';
import { requireCtx, requireRole } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { BudgetService } from './service';

/** API.md §6 and §8 (budgets). Org admins manage money; members read their own groups'. */
export function budgetRoutes(budget: BudgetService): Router {
  const router = Router();
  const orgAdmin = requireRole('org_admin');
  const id = (raw: unknown) => idParam(raw, 'Budget');

  router.get('/me/budgets', async (req, res) => {
    res.json(await budget.mine(requireCtx(req), req.query));
  });
  router.get('/budgets/:id', async (req, res) => {
    res.json(await budget.get(requireCtx(req), id(req.params.id)));
  });
  router.get('/budgets/:id/ledger', orgAdmin, async (req, res) => {
    res.json(await budget.ledger(requireCtx(req), id(req.params.id), req.query));
  });

  router.get('/admin/budgets', orgAdmin, async (req, res) => {
    res.json(await budget.adminList(requireCtx(req), req.query));
  });
  router.post('/admin/budgets', orgAdmin, async (req, res) => {
    res.status(201).json(await budget.allocate(requireCtx(req), req.body));
  });
  router.post('/admin/budgets/:id/top-ups', orgAdmin, async (req, res) => {
    res.json(
      await budget.topUp(requireCtx(req), id(req.params.id), req.body, req.get('idempotency-key')),
    );
  });
  router.post('/admin/budgets/:id/adjustments', orgAdmin, async (req, res) => {
    res.json(await budget.adjust(requireCtx(req), id(req.params.id), req.body));
  });
  return router;
}
