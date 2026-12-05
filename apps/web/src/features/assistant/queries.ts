import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AssistantProposal,
  BookingRequest,
  ConversationDetail,
  ConversationSummary,
  SendMessageResponse,
  type AssistantMessageView,
  type SendMessageRequest,
} from '@wb/shared';
import { apiGet, apiPost } from '@/lib/api';

const convKey = (id: string) => ['assistant', 'conversation', id] as const;

export const useConversation = (id: string | null) =>
  useQuery({
    queryKey: convKey(id ?? 'none'),
    queryFn: () => apiGet(`/assistant/conversations/${id}`, ConversationDetail),
    enabled: id !== null,
    // Replies are hydrated on read; refetching would re-check every card for no reason.
    staleTime: Infinity,
    retry: false,
  });

/**
 * Starts a conversation and caches it as empty, so the first reply is appended to it rather
 * than racing a history fetch that would come back empty.
 */
export function useStartConversation() {
  const qc = useQueryClient();
  return async () => {
    const c = await apiPost('/assistant/conversations', ConversationSummary, {});
    qc.setQueryData<ConversationDetail>(convKey(c.id), { ...c, messages: [] });
    return c;
  };
}

/**
 * Sends one message. On success the user's text and the reply are appended to the cached
 * conversation, so the whole history is not fetched (and re-hydrated) again.
 */
export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, body }: { conversationId: string; body: SendMessageRequest }) =>
      apiPost(`/assistant/conversations/${conversationId}/messages`, SendMessageResponse, body),
    onSuccess: (res, { conversationId, body }) => {
      const now = new Date().toISOString();
      const added: AssistantMessageView[] = [
        { id: crypto.randomUUID(), role: 'user', createdAt: now, text: body.text, blocks: null },
        {
          id: res.message.id,
          role: 'assistant',
          createdAt: now,
          text: null,
          blocks: res.message.blocks,
        },
      ];
      const key = convKey(conversationId);
      // History not loaded yet: fetch it (it includes this turn) instead of dropping the reply.
      if (!qc.getQueryData(key)) return qc.invalidateQueries({ queryKey: key });
      qc.setQueryData<ConversationDetail>(key, (old) =>
        old ? { ...old, messages: [...old.messages, ...added] } : old,
      );
    },
  });
}

/** Replaces one proposal everywhere it appears in the cached conversation. */
function useUpdateProposal() {
  const qc = useQueryClient();
  return (conversationId: string, p: AssistantProposal) =>
    qc.setQueryData<ConversationDetail>(convKey(conversationId), (old) =>
      old
        ? {
            ...old,
            messages: old.messages.map((m) => ({
              ...m,
              blocks:
                m.blocks?.map((b) =>
                  b.type === 'booking_proposal' && b.proposal.id === p.id
                    ? { ...b, proposal: p }
                    : b.type === 'policy_explanation' && b.proposal?.id === p.id
                      ? { ...b, proposal: p }
                      : b,
                ) ?? null,
            })),
          }
        : old,
    );
}

/** Confirm books for real (ADR-0010: only the user's click does this). */
export function useConfirmProposal(proposal: AssistantProposal) {
  const qc = useQueryClient();
  const update = useUpdateProposal();
  return useMutation({
    mutationFn: ({ key, edits }: { key: string; edits?: Record<string, unknown> }) =>
      apiPost(
        `/assistant/proposals/${proposal.id}/confirm`,
        BookingRequest,
        edits ? { edits } : {},
        { 'idempotency-key': key },
      ),
    onSuccess: (req) =>
      update(proposal.conversationId, {
        ...proposal,
        status: 'confirmed',
        resultRequestId: req.id,
      }),
    onSettled: () =>
      Promise.all(
        ['catalog', 'bookings', 'notifications', 'budgets'].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      ),
  });
}

export function useDiscardProposal(proposal: AssistantProposal) {
  const update = useUpdateProposal();
  return useMutation({
    mutationFn: () => apiPost(`/assistant/proposals/${proposal.id}/discard`, AssistantProposal, {}),
    onSuccess: (p) => update(proposal.conversationId, p),
  });
}
