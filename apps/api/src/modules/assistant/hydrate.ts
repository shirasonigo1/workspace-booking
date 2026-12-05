import type {
  AssistantBlock,
  AssistantProposal,
  BookingItem,
  CatalogResource,
  RenderedBlock,
} from '@wb/shared';
import type { Logger } from 'pino';
import type { RequestContext } from '../../platform/context';
import { AppError } from '../../platform/errors';
import type { BookingService } from '../booking';
import type { BudgetService } from '../budget';
import type { CatalogService } from '../catalog';
import type { ConversationsService } from '../conversations';
import type { PolicyService } from '../policy';

export interface HydrateDeps {
  catalog: CatalogService;
  booking: BookingService;
  budget: BudgetService;
  policy: PolicyService;
  conversations: ConversationsService;
  logger: Logger;
}

export const NOTHING_TO_SHOW =
  "Sorry, I couldn't show that. Please ask again, or [book manually](/book).";

/**
 * Hydration (AI_DESIGN §5, T5.5): the model's blocks carry ids; this replaces them with fresh data
 * from the services, called with the user's own context. An id the user can't see (another
 * user's, another organisation's, made up, or not bookable) is dropped and logged as an anomaly;
 * a block left with nothing to show is dropped. So names, prices, times, outcomes and balances
 * shown to the user never come from the model.
 */
export function hydrator(deps: HydrateDeps) {
  const { catalog, booking, budget, policy, conversations, logger } = deps;

  async function hydrate(
    ctx: RequestContext,
    blocks: AssistantBlock[],
    timezone: string,
  ): Promise<RenderedBlock[]> {
    let dropped = 0;
    const anomalies: { type: string; dropped: number }[] = [];
    /** Runs a read; a 404 (or any "not for you") becomes null and counts as a dropped id. */
    const visible = async <T>(read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch (err) {
        if (err instanceof AppError && err.code === 'NOT_FOUND') {
          dropped += 1;
          return null;
        }
        throw err;
      }
    };
    const all = <T>(xs: (T | null)[]) => xs.filter((x): x is T => x !== null);
    const resource = (id: string) => visible(() => catalog.catalogResource(ctx, id));
    const proposal = (id: string) => visible(() => conversations.getProposal(ctx, id));

    const out: RenderedBlock[] = [];
    for (const b of blocks) {
      const before = dropped;
      const rendered = await one(b);
      if (dropped > before) anomalies.push({ type: b.type, dropped: dropped - before });
      if (rendered) out.push(rendered);
    }

    async function one(b: AssistantBlock): Promise<RenderedBlock | null> {
      switch (b.type) {
        case 'text':
        case 'clarification':
          return b;
        case 'resource_cards': {
          const resources = all(await Promise.all(unique(b.resourceIds).map(resource)));
          return resources.length > 0
            ? { type: b.type, resources, startsAt: b.startsAt, endsAt: b.endsAt }
            : null;
        }
        case 'availability_grid': {
          const from = zonedMidnight(b.date, timezone);
          const to = zonedMidnight(nextDate(b.date), timezone);
          const rows = all(
            await Promise.all(
              unique(b.resourceIds).map(async (id) => {
                const r = await resource(id);
                if (!r) return null;
                const availability = await booking.availability(ctx, id, {
                  from: from.toISOString(),
                  to: to.toISOString(),
                });
                return { resource: r, availability };
              }),
            ),
          );
          return rows.length > 0 ? { type: b.type, date: b.date, timezone, resources: rows } : null;
        }
        case 'booking_proposal': {
          const p = await proposal(b.proposalId);
          return p ? { type: b.type, proposal: p } : null;
        }
        case 'policy_explanation': {
          const p: AssistantProposal | null = b.proposalId ? await proposal(b.proposalId) : null;
          const r: CatalogResource | null = b.resourceId ? await resource(b.resourceId) : null;
          if (!p && !r) return null;
          const rules = r
            ? await policy.explainForResource(
                ctx,
                { id: r.id, resourceTypeId: r.type.id, locationId: r.location?.id ?? null },
                (await budget.getOrg(ctx.orgId)).currency,
              )
            : null;
          return { type: b.type, proposal: p, resource: r, rules };
        }
        case 'budget_summary': {
          const mine = (await budget.mine(ctx, {})).items;
          const wanted = unique(b.budgetIds);
          const budgets = mine.filter((x) => x.id !== null && wanted.includes(x.id));
          dropped += wanted.length - budgets.length;
          return budgets.length > 0 ? { type: b.type, budgets } : null;
        }
        case 'booking_list': {
          const items = all<BookingItem>(
            await Promise.all(
              unique(b.itemIds).map((id) => visible(() => booking.getItem(ctx, id))),
            ),
          );
          return items.length > 0 ? { type: b.type, items } : null;
        }
      }
    }

    if (anomalies.length > 0) {
      // Counts only: which kind of block, how many ids. A model referring to things the user can't
      // see is worth watching (a confused model, or an injection attempt), never worth showing.
      logger.warn(
        { requestId: ctx.requestId, anomalies },
        'assistant reply referred to ids the user cannot see',
      );
    }
    return out.length > 0 ? out : [{ type: 'text', markdown: NOTHING_TO_SHOW }];
  }

  return { hydrate };
}

export type Hydrator = ReturnType<typeof hydrator>;

const unique = (ids: string[]) => [...new Set(ids)];

/** The day after a YYYY-MM-DD date. */
function nextDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The instant of local midnight starting `date` in `tz`. Intl does the zone maths, so DST days
 * (23 or 25 hours) come out right; two passes settle a midnight next to an offset change.
 */
export function zonedMidnight(date: string, tz: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`);
  let guess = wall;
  for (let i = 0; i < 2; i++) guess = wall - offsetMs(new Date(guess), tz);
  return new Date(guess);
}

function offsetMs(instant: Date, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}
