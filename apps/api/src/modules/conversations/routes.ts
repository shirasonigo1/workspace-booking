import { Router } from 'express';
import { requireCtx } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { ConversationsService } from './service';

export function conversationsRoutes(service: ConversationsService): Router {
  const router = Router();
  router.post('/assistant/conversations', async (req, res) => {
    res.status(201).json(await service.createConversation(requireCtx(req), req.body));
  });
  router.get('/assistant/conversations', async (req, res) => {
    res.json(await service.listConversations(requireCtx(req)));
  });
  router.post('/assistant/proposals/:id/confirm', async (req, res) => {
    const out = await service.confirm(
      requireCtx(req),
      idParam(req.params.id, 'Proposal'),
      req.body,
      req.get('Idempotency-Key'),
    );
    res.status(out.status).json(out.body);
  });
  router.post('/assistant/proposals/:id/discard', async (req, res) => {
    res.json(await service.discard(requireCtx(req), idParam(req.params.id, 'Proposal')));
  });
  return router;
}
