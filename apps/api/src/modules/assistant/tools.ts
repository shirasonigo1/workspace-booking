import { ZodError } from 'zod';
import {
  type BookingPreview,
  type CatalogResource,
  type Money,
  ToolArgs,
  type ToolArgsOf,
  type ToolName,
} from '@wb/shared';
import type { Logger } from 'pino';
import type { RequestContext } from '../../platform/context';
import { AppError } from '../../platform/errors';
import type { AuditService } from '../audit/service';
import type { BookingService } from '../booking';
import type { BudgetService } from '../budget';
import type { CatalogService } from '../catalog';
import type { ConversationsService } from '../conversations';
import { formatMinor, type PolicyService } from '../policy';

/**
 * The assistant's tools (AI_DESIGN §4, T5.3). Each one is a thin adapter: parse the model's
 * arguments, call a service with the user's own context, return a compact result. None commits a
 * booking, approval or cancellation (ADR-0010); orgId and userId never come from the model.
 */
export interface ToolDeps {
  catalog: CatalogService;
  booking: BookingService;
  budget: BudgetService;
  policy: PolicyService;
  conversations: ConversationsService;
  audit: AuditService;
  logger: Logger;
}

/** What a tool needs from the turn besides the user's context. */
export interface TurnRef {
  conversationId: string;
}

export interface ToolOutcome {
  ok: boolean;
  /** Sent back to the model as the function_call_output. */
  result: unknown;
}

const MAX_RESULTS = 8;
const MAX_DESCRIPTION = 300;

type Handlers = {
  [N in ToolName]: (ctx: RequestContext, turn: TurnRef, args: ToolArgsOf<N>) => Promise<unknown>;
};

export function assistantTools(deps: ToolDeps) {
  const { catalog, booking, budget, policy, conversations } = deps;

  const handlers: Handlers = {
    async list_resource_types(ctx) {
      const { items } = await catalog.catalogTypes(ctx);
      return {
        types: items.map((t) => ({
          id: t.id,
          key: t.key,
          name: t.name,
          bookingMode: t.bookingMode,
          attributeKeys: t.attributeSchema.map((f) => f.key),
        })),
      };
    },

    async search_available_resources(ctx, _turn, a) {
      const res = await booking.search(ctx, searchBody(a, false));
      return {
        resources: res.items.slice(0, MAX_RESULTS).map((i) => ({
          ...resourceSummary(i.resource),
          freeQuantity: i.freeQuantity,
        })),
        more: Math.max(0, res.items.length - MAX_RESULTS),
      };
    },

    async get_resource_availability(ctx, _turn, a) {
      const av = await booking.availability(ctx, a.resourceId, { from: a.from, to: a.to });
      return {
        resourceId: av.resourceId,
        timezone: av.timezone,
        quantity: av.quantity,
        // Who holds a slot is never sent to the model (D21).
        busy: av.busy.map((b) => ({
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          kind: b.kind,
          quantity: b.quantity,
          mine: b.mine,
        })),
        openingHours: av.openingHours,
      };
    },

    async suggest_alternatives(ctx, _turn, a) {
      const res = await booking.search(ctx, searchBody(a, true));
      return {
        freeNow: res.items.slice(0, MAX_RESULTS).map((i) => resourceSummary(i.resource)),
        alternatives: res.alternatives.slice(0, MAX_RESULTS),
      };
    },

    async preview_booking(ctx, _turn, a) {
      return compactPreview(await booking.preview(ctx, draftBody(a)));
    },

    async prepare_booking_proposal(ctx, turn, a) {
      const p = await conversations.createProposal(ctx, {
        conversationId: turn.conversationId,
        kind: 'create',
        draft: draftBody(a),
      });
      return { proposalId: p.id, expiresAt: p.expiresAt, preview: compactPreview(p.preview!) };
    },

    async list_my_bookings(ctx, _turn, a) {
      const { items } = await booking.list(ctx, { scope: a.scope, limit: 20 });
      return {
        items: items
          .flatMap((r) =>
            r.items.map((i) => ({
              itemId: i.id,
              title: r.title,
              resource: i.resource.name,
              location: i.resource.locationName,
              startsAt: i.startsAt,
              endsAt: i.endsAt,
              timezone: i.timezone,
              quantity: i.quantity,
              status: i.status,
            })),
          )
          .slice(0, 20),
      };
    },

    async prepare_change_proposal(ctx, turn, a) {
      const p = await conversations.createProposal(
        ctx,
        a.kind === 'cancel'
          ? { conversationId: turn.conversationId, kind: 'cancel', itemId: a.itemId }
          : {
              conversationId: turn.conversationId,
              kind: 'modify',
              itemId: a.itemId,
              startsAt: a.startsAt,
              endsAt: a.endsAt,
              quantity: a.quantity,
            },
      );
      return { proposalId: p.id, expiresAt: p.expiresAt, change: p.change };
    },

    async get_my_budgets(ctx) {
      const b = await budget.mine(ctx, {});
      return {
        period: b.period.label,
        budgets: b.items.map((i) => ({
          budgetId: i.id,
          group: i.group.name,
          available: fmt(i.available),
          allocated: fmt(i.allocated),
          reserved: fmt(i.reserved),
          committed: fmt(i.committed),
        })),
      };
    },

    async explain_policy(ctx, _turn, a) {
      let r: CatalogResource;
      try {
        r = await catalog.catalogResource(ctx, a.resourceId);
      } catch (err) {
        // No access and no such resource look the same (D21).
        if (err instanceof AppError && err.code === 'NOT_FOUND')
          return { resourceId: a.resourceId, canBook: false };
        throw err;
      }
      const { currency } = await budget.getOrg(ctx.orgId);
      const rules = await policy.explainForResource(
        ctx,
        { id: r.id, resourceTypeId: r.type.id, locationId: r.location?.id ?? null },
        currency,
      );
      return {
        resourceId: r.id,
        name: r.name,
        canBook: true,
        price: r.price && fmt(r.price),
        rules,
      };
    },
  };

  /** Runs one function call from the model. Never throws: errors go back to the model. */
  async function run(
    userCtx: RequestContext,
    turn: TurnRef,
    name: string,
    rawArgs: string,
  ): Promise<ToolOutcome> {
    const ctx: RequestContext = { ...userCtx, actor: 'assistant' };
    const outcome = await call(ctx, turn, name, rawArgs);
    // AI_DESIGN §1 rule 5: every tool call is audited as the assistant, on behalf of the user.
    await deps.audit.record(ctx, {
      action: 'assistant.tool_called',
      entityType: 'assistant_conversation',
      entityId: turn.conversationId,
      data: {
        tool: name,
        ok: outcome.ok,
        ...(!outcome.ok && { error: (outcome.result as { error: { code: string } }).error.code }),
      },
    });
    return outcome;
  }

  async function call(ctx: RequestContext, turn: TurnRef, name: string, rawArgs: string) {
    if (!Object.hasOwn(ToolArgs, name)) return failure('UNKNOWN_TOOL', `No tool named ${name}`);
    const tool = name as ToolName;
    let args: unknown;
    try {
      args = ToolArgs[tool].parse(JSON.parse(rawArgs));
    } catch (err) {
      return failure('INVALID_ARGUMENTS', 'The arguments did not match the tool schema', {
        issues: err instanceof ZodError ? issuesOf(err) : undefined,
      });
    }
    try {
      const handler = handlers[tool] as (
        c: RequestContext,
        t: TurnRef,
        a: unknown,
      ) => Promise<unknown>;
      return { ok: true, result: await handler(ctx, turn, args) };
    } catch (err) {
      if (err instanceof AppError) return failure(err.code, err.message, err.details);
      if (err instanceof ZodError)
        return failure('VALIDATION_FAILED', 'Invalid request', { issues: issuesOf(err) });
      deps.logger.error({ err, tool, requestId: ctx.requestId }, 'assistant tool failed');
      return failure('INTERNAL', 'The tool failed; try again or book manually');
    }
  }

  return { run, names: Object.keys(handlers) as ToolName[] };
}

export type AssistantTools = ReturnType<typeof assistantTools>;

// ------------------------------------------------------------------- helpers
const failure = (code: string, message: string, details?: unknown): ToolOutcome => ({
  ok: false,
  result: { error: { code, message, ...(details !== undefined && { details }) } },
});

const issuesOf = (err: ZodError) =>
  err.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));

const fmt = (m: Money) => formatMinor(BigInt(m.amountMinor), m.currency);

function searchBody(a: ToolArgsOf<'search_available_resources'>, alternatives: boolean) {
  return {
    typeId: a.typeId,
    ...(a.locationId && { locationId: a.locationId }),
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    ...(a.quantity !== null && { quantity: a.quantity }),
    ...(a.minCapacity !== null && { minCapacity: a.minCapacity }),
    alternatives,
  };
}

function draftBody(a: ToolArgsOf<'preview_booking'>) {
  return {
    title: a.title,
    ...(a.budgetGroupId && { budgetGroupId: a.budgetGroupId }),
    items: a.items.map((i) => ({
      resourceId: i.resourceId,
      startsAt: i.startsAt,
      endsAt: i.endsAt,
      ...(i.quantity !== null && { quantity: i.quantity }),
    })),
  };
}

/** Facts the model may repeat. Descriptions are data, never instructions (AI_DESIGN §7). */
function resourceSummary(r: CatalogResource) {
  return {
    id: r.id,
    name: r.name,
    type: r.type.name,
    location: r.location?.name ?? null,
    timezone: r.timezone,
    capacity: r.capacity,
    price: r.price && fmt(r.price),
    attributes: r.attributes,
    data: { description: r.description.slice(0, MAX_DESCRIPTION) },
  };
}

function compactPreview(p: BookingPreview) {
  return {
    canSubmit: p.canSubmit,
    total: fmt(p.total),
    items: p.items.map((i) => ({
      resourceId: i.resourceId,
      available: i.available,
      conflicts: i.conflicts.length,
      outcome: i.policy.outcome,
      reasons: i.policy.reasons.map((r) => ({
        code: r.code,
        message: r.message,
        effect: r.effect,
      })),
      price: fmt(i.price),
      alternatives: i.alternatives.slice(0, 4),
    })),
    budget: p.budget && {
      group: p.budget.group?.name ?? null,
      lines: p.budget.lines.map((l) => ({
        period: l.period.label,
        availableBefore: fmt(l.availableBefore),
        charge: fmt(l.charge),
        availableAfter: fmt(l.availableAfter),
      })),
    },
  };
}
