import { Router } from 'express';
import { requireCtx } from '../../platform/authz';
import { idParam } from '../../platform/params';
import type { AssistantService } from './service';

export function assistantRoutes(service: AssistantService): Router {
  const router = Router();
  router.get('/assistant/conversations/:id', async (req, res) => {
    res.json(
      await service.getConversation(requireCtx(req), idParam(req.params.id, 'Conversation')),
    );
  });
  router.post('/assistant/conversations/:id/messages', async (req, res) => {
    res.json(
      await service.sendMessage(requireCtx(req), idParam(req.params.id, 'Conversation'), req.body),
    );
  });
  return router;
}
