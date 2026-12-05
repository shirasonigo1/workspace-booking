import {
  type AssistantMessageView,
  type ConversationDetail,
  SendMessageRequest,
  type SendMessageResponse,
} from '@wb/shared';
import type { RequestContext } from '../../platform/context';
import { AppError } from '../../platform/errors';
import type { ConversationsService, StoredMessage } from '../conversations';
import type { IdentityService } from '../identity';
import type { Hydrator } from './hydrate';
import type { ModelItem } from './model';
import type { Orchestrator } from './orchestrator';

export interface AssistantServiceDeps {
  orchestrator: Orchestrator | null;
  conversations: ConversationsService;
  identity: IdentityService;
  hydrator: Hydrator;
}

/**
 * The assistant's HTTP-facing work (T5.6): one turn per message, stored and rate-limited by the
 * conversations module, answered by the orchestrator, shown through hydration (T5.5).
 */
export function assistantService(deps: AssistantServiceDeps) {
  const { orchestrator, conversations, identity, hydrator } = deps;

  async function sendMessage(
    ctx: RequestContext,
    conversationId: string,
    body: unknown,
  ): Promise<SendMessageResponse> {
    if (!orchestrator) {
      throw new AppError('UNAVAILABLE', 'The assistant is switched off. You can book manually.');
    }
    const input = SendMessageRequest.parse(body);
    const me = await identity.getMe(ctx);
    const timezone = input.clientContext?.timezone ?? me.organization.timezone;

    const { history } = await conversations.beginTurn(ctx, conversationId, input.text);
    const result = await orchestrator.runTurn({
      ctx,
      conversationId,
      text: input.text,
      profile: { orgName: me.organization.name, displayName: me.user.displayName, timezone },
      page: input.clientContext?.page ?? null,
      history: toHistory(history),
    });
    const saved = await conversations.finishTurn(ctx, conversationId, {
      blocks: result.blocks,
      model: result.model,
      promptVersion: result.promptVersion,
      outcome: result.outcome,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    });
    return {
      message: { id: saved.id, blocks: await hydrator.hydrate(ctx, result.blocks, timezone) },
    };
  }

  /** Messages with their blocks hydrated now, so names, prices and states are current. */
  async function getConversation(ctx: RequestContext, id: string): Promise<ConversationDetail> {
    const { summary, messages } = await conversations.getConversation(ctx, id);
    const timezone = (await identity.getMe(ctx)).organization.timezone;
    const views: AssistantMessageView[] = [];
    for (const m of messages) {
      views.push({
        id: m.id,
        role: m.role,
        createdAt: m.createdAt.toISOString(),
        text: m.text,
        blocks: m.blocks ? await hydrator.hydrate(ctx, m.blocks, timezone) : null,
      });
    }
    return { ...summary, messages: views };
  }

  return { sendMessage, getConversation };
}

export type AssistantService = ReturnType<typeof assistantService>;

/**
 * Earlier turns for the model: the user's words and the assistant's reply blocks (ids only).
 * Tool calls and their results stay out of the history: the ids in the reply are what later turns
 * refer to, and the tools can be asked again (AI_DESIGN §2, as built in T5.6).
 */
function toHistory(messages: StoredMessage[]): ModelItem[] {
  return messages.map((m) =>
    m.role === 'user'
      ? { role: 'user', content: m.text ?? '' }
      : { role: 'assistant', content: JSON.stringify({ blocks: m.blocks ?? [] }) },
  );
}
