import { conversationsRoutes } from './routes';
import { type ConversationsDeps, conversationsService } from './service';

/**
 * Stores the assistant's conversations and proposals (ADR-0019). The assistant module itself
 * never touches the database (ADR-0010) and calls this service instead.
 */
export function createConversationsModule(deps: ConversationsDeps) {
  const service = conversationsService(deps);
  return { service, routes: conversationsRoutes(service) };
}

export {
  HISTORY_TURNS,
  PROPOSAL_TTL_MS,
  RATE_LIMIT,
  type ConversationsService,
  type FinishedTurn,
  type NewProposal,
  type StoredMessage,
} from './service';
