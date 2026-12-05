import { z } from 'zod';
import { BookingDraft, BookingPreview } from './booking';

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
