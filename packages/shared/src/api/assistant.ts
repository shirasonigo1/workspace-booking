import { z } from 'zod';
import { TimeZone } from '../domain/time';
import { Availability, BookingDraft, BookingItem, BookingPreview } from './booking';
import { BudgetSummary } from './budget';
import { CatalogResource } from './catalog';

// Assistant proposals (AI_DESIGN §5, ADR-0010): what the assistant prepared for the user to
// confirm. A proposal holds no slot and no budget; Confirm goes through the booking service.

export const ProposalKind = z.enum(['create', 'modify', 'cancel']);
export type ProposalKind = z.infer<typeof ProposalKind>;

export const ProposalStatus = z.enum(['open', 'confirmed', 'discarded', 'expired']);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

const IsoInstant = z.iso.datetime({ offset: true });

/** A new booking as proposed, in wire form (ISO strings). */
export const ProposalDraft = z.object({
  title: z.string(),
  notes: z.string(),
  budgetGroupId: z.uuid().nullable(),
  items: z.array(
    z.object({
      resourceId: z.uuid(),
      startsAt: IsoInstant,
      endsAt: IsoInstant,
      quantity: z.int(),
    }),
  ),
});
export type ProposalDraft = z.infer<typeof ProposalDraft>;

/** A change to one of the user's own items. `null` = unchanged; a cancel has no times. */
export const ProposalChange = z.object({
  itemId: z.uuid(),
  startsAt: IsoInstant.nullable(),
  endsAt: IsoInstant.nullable(),
  quantity: z.int().nullable(),
});
export type ProposalChange = z.infer<typeof ProposalChange>;

export const AssistantProposal = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  kind: ProposalKind,
  /** Overdue open proposals read as `expired`. */
  status: ProposalStatus,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  /** create only */
  draft: ProposalDraft.nullable(),
  /** modify and cancel only */
  change: ProposalChange.nullable(),
  /** create only: the preview when the proposal was made. Confirm re-checks everything. */
  preview: BookingPreview.nullable(),
  /** The booking request that confirming produced or changed. */
  resultRequestId: z.uuid().nullable(),
});
export type AssistantProposal = z.infer<typeof AssistantProposal>;

/**
 * Body of `POST /assistant/proposals/:id/confirm`. Edits apply to a new booking only; `items`
 * replaces the whole list. There is no `override`: the assistant never bumps anyone (D2).
 */
export const ConfirmProposalRequest = z.strictObject({
  edits: BookingDraft.omit({ override: true }).partial().strict().optional(),
});
export type ConfirmProposalRequest = z.input<typeof ConfirmProposalRequest>;

// ------------------------------------------------------------------ conversations (T5.6)

export const ConversationSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: z.iso.datetime(),
  lastActivityAt: z.iso.datetime(),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;
export const ConversationList = z.object({ items: z.array(ConversationSummary) });
export type ConversationList = z.infer<typeof ConversationList>;

export const CreateConversationRequest = z.strictObject({
  title: z.string().trim().max(200).optional(),
});

export const SendMessageRequest = z.strictObject({
  text: z.string().trim().min(1).max(2000),
  /** "now" always comes from the server clock (API.md §7). */
  clientContext: z
    .strictObject({
      timezone: TimeZone.optional(),
      page: z.strictObject({ kind: z.enum(['resource', 'booking']), id: z.uuid() }).optional(),
    })
    .optional(),
});
export type SendMessageRequest = z.input<typeof SendMessageRequest>;

/** What the rules for one resource say (explain_policy and policy_explanation blocks). */
export const PolicyRules = z.object({
  hard: z.record(z.string(), z.object({ value: z.unknown(), rule: z.string() })),
  soft: z.record(z.string(), z.object({ value: z.unknown(), rule: z.string() })),
  approvals: z.array(
    z.object({
      rule: z.string(),
      when: z.enum(['always', 'cost_over']),
      threshold: z.string().optional(),
    }),
  ),
});
export type PolicyRules = z.infer<typeof PolicyRules>;

/**
 * A block as the user sees it (AI_DESIGN §5, T5.5): the model's ids replaced by fresh data from
 * the services. Ids the user may not see are dropped, so nothing here came from the model except
 * the text, the question and the choice of what to show.
 */
export const RenderedBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), markdown: z.string() }),
  z.object({
    type: z.literal('clarification'),
    question: z.string(),
    options: z.array(z.object({ label: z.string(), value: z.string() })).nullable(),
    field: z.enum(['resource_type', 'date', 'time', 'duration', 'headcount', 'location', 'other']),
  }),
  z.object({
    type: z.literal('resource_cards'),
    resources: z.array(CatalogResource),
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
  }),
  z.object({
    type: z.literal('availability_grid'),
    date: z.iso.date(),
    timezone: z.string(),
    resources: z.array(z.object({ resource: CatalogResource, availability: Availability })),
  }),
  z.object({ type: z.literal('booking_proposal'), proposal: AssistantProposal }),
  z.object({
    type: z.literal('policy_explanation'),
    proposal: AssistantProposal.nullable(),
    resource: CatalogResource.nullable(),
    rules: PolicyRules.nullable(),
  }),
  z.object({ type: z.literal('budget_summary'), budgets: z.array(BudgetSummary) }),
  z.object({ type: z.literal('booking_list'), items: z.array(BookingItem) }),
]);
export type RenderedBlock = z.infer<typeof RenderedBlock>;

export const AssistantMessageView = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  createdAt: z.iso.datetime(),
  /** user messages */
  text: z.string().nullable(),
  /** assistant messages, hydrated when read */
  blocks: z.array(RenderedBlock).nullable(),
});
export type AssistantMessageView = z.infer<typeof AssistantMessageView>;

export const ConversationDetail = ConversationSummary.extend({
  messages: z.array(AssistantMessageView),
});
export type ConversationDetail = z.infer<typeof ConversationDetail>;

export const SendMessageResponse = z.object({
  message: z.object({ id: z.uuid(), blocks: z.array(RenderedBlock) }),
});
export type SendMessageResponse = z.infer<typeof SendMessageResponse>;
