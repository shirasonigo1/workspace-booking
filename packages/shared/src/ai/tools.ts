import { z } from 'zod';
import { toStrictJsonSchema } from './strict';

/**
 * Arguments of the assistant's tools (AI_DESIGN §4). orgId and userId are never arguments: they
 * come from the session (hard rule 4). Every field is required; "not given" is null (strict mode).
 * None of these tools commits anything (ADR-0010).
 */
const Id = z.uuid();
const Instant = z.iso.datetime({ offset: true });
const Qty = z.int().min(1).max(10_000);

const Item = z.strictObject({
  resourceId: Id,
  startsAt: Instant,
  endsAt: Instant,
  /** pooled and order resources; null = 1 */
  quantity: Qty.nullable(),
});

const Search = z.strictObject({
  /** from list_resource_types */
  typeId: Id,
  locationId: Id.nullable(),
  startsAt: Instant,
  endsAt: Instant,
  quantity: Qty.nullable(),
  minCapacity: z.int().min(1).max(100_000).nullable(),
});

const Draft = z.strictObject({
  title: z.string().min(1).max(200),
  items: z.array(Item).min(1).max(10),
  /** which of the user's groups pays; null = their default */
  budgetGroupId: Id.nullable(),
});

export const ToolArgs = {
  list_resource_types: z.strictObject({}),
  search_available_resources: Search,
  get_resource_availability: z.strictObject({ resourceId: Id, from: Instant, to: Instant }),
  suggest_alternatives: Search,
  preview_booking: Draft,
  prepare_booking_proposal: Draft,
  list_my_bookings: z.strictObject({ scope: z.enum(['upcoming', 'pending']) }),
  prepare_change_proposal: z.strictObject({
    kind: z.enum(['modify', 'cancel']),
    itemId: Id,
    /** modify only; null = unchanged */
    startsAt: Instant.nullable(),
    endsAt: Instant.nullable(),
    quantity: Qty.nullable(),
  }),
  get_my_budgets: z.strictObject({}),
  explain_policy: z.strictObject({ resourceId: Id }),
} as const;
export type ToolName = keyof typeof ToolArgs;
export type ToolArgsOf<N extends ToolName> = z.infer<(typeof ToolArgs)[N]>;

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  list_resource_types:
    'List the kinds of resources the user can book, with their ids and booking mode.',
  search_available_resources:
    'Find resources of one type that are free for the whole time range and that the user may book. Returns at most 8.',
  get_resource_availability: 'Busy times of one resource between two instants (at most 31 days).',
  suggest_alternatives:
    'When nothing fits: the same search shifted to nearby times. Use after search_available_resources found nothing.',
  preview_booking:
    'Check a draft booking without creating anything: availability, policy outcome and reasons, price and budget impact per item.',
  prepare_booking_proposal:
    'Prepare a booking for the user to confirm. Creates a proposal card only; nothing is booked until the user presses Confirm.',
  list_my_bookings: "The user's own upcoming or pending bookings.",
  prepare_change_proposal:
    "Prepare a change to, or cancellation of, one of the user's own booking items for them to confirm. Nothing changes until they press Confirm.",
  get_my_budgets: "Budgets of the user's groups for the current period.",
  explain_policy:
    'Why the user may or may not book a resource: their access and the rules and approvals that apply.',
};

/** Function tools for the Responses API, `strict: true`, generated from the Zod schemas. */
export function toolDefinitions() {
  return (Object.keys(ToolArgs) as ToolName[]).map((name) => ({
    type: 'function' as const,
    name,
    description: TOOL_DESCRIPTIONS[name],
    strict: true,
    parameters: toStrictJsonSchema(ToolArgs[name]),
  }));
}
