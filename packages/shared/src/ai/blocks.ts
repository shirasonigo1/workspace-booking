import { z } from 'zod';

/**
 * What the assistant's model may answer with (AI_DESIGN §5, ADR-0011). Blocks carry references
 * (ids), never facts: the server hydrates names, prices, outcomes and balances from services
 * before anything reaches the user. Every field is required; "absent" is null (strict mode).
 */
const Id = z.uuid();
const Ids = (max: number) => z.array(Id).max(max);
/** An instant with an offset, e.g. 2026-12-05T10:00:00+02:00. */
const Instant = z.iso.datetime({ offset: true });

export const ClarificationField = z.enum([
  'resource_type',
  'date',
  'time',
  'duration',
  'headcount',
  'location',
  'other',
]);

export const AssistantBlock = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), markdown: z.string().max(4000) }),
  z.strictObject({
    type: z.literal('clarification'),
    question: z.string().max(500),
    options: z
      .array(z.strictObject({ label: z.string().max(80), value: z.string().max(200) }))
      .max(6)
      .nullable(),
    field: ClarificationField,
  }),
  z.strictObject({
    type: z.literal('resource_cards'),
    resourceIds: Ids(8),
    startsAt: Instant.nullable(),
    endsAt: Instant.nullable(),
  }),
  z.strictObject({ type: z.literal('availability_grid'), resourceIds: Ids(4), date: z.iso.date() }),
  z.strictObject({ type: z.literal('booking_proposal'), proposalId: Id }),
  z.strictObject({
    type: z.literal('policy_explanation'),
    proposalId: Id.nullable(),
    resourceId: Id.nullable(),
  }),
  z.strictObject({ type: z.literal('budget_summary'), budgetIds: Ids(8) }),
  z.strictObject({ type: z.literal('booking_list'), itemIds: Ids(20) }),
]);
export type AssistantBlock = z.infer<typeof AssistantBlock>;

/** The model's final output for a turn: 1–6 blocks. */
export const AssistantReply = z.strictObject({ blocks: z.array(AssistantBlock).min(1).max(6) });
export type AssistantReply = z.infer<typeof AssistantReply>;
