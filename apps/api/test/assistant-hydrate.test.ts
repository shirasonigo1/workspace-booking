import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type AssistantBlock, RenderedBlock } from '@wb/shared';
import { type Hydrator, NOTHING_TO_SHOW, zonedMidnight } from '../src/modules/assistant/hydrate';
import type { ConversationsService } from '../src/modules/conversations';
import type { RequestContext } from '../src/platform/context';
import { buildTestApp, fakeClock } from './helpers/app';
import { addToGroup } from './helpers/catalog';
import { allocate, at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app, logs } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const services = app.locals.services as { conversations: ConversationsService; hydrator: Hydrator };

async function world() {
  const w = await bookingWorld();
  const ctx: RequestContext = {
    orgId: w.org.id,
    userId: w.user.id,
    roles: ['employee'],
    groupIds: [w.group.id],
    requestId: randomUUID(),
    actor: 'user',
  };
  const hydrate = async (blocks: AssistantBlock[], tz = 'Europe/London') =>
    RenderedBlock.array().parse(await services.hydrator.hydrate(ctx, blocks, tz));
  return { ...w, ctx, hydrate };
}

describe('zonedMidnight', () => {
  it.each([
    ['Europe/London', '2030-03-04', '2030-03-04T00:00:00.000Z'],
    ['Europe/London', '2030-04-01', '2030-03-31T23:00:00.000Z'], // BST
    ['Europe/London', '2030-03-31', '2030-03-31T00:00:00.000Z'], // the clocks go forward at 01:00
    ['America/New_York', '2030-03-10', '2030-03-10T05:00:00.000Z'], // DST starts 02:00 that day
    ['Asia/Kolkata', '2030-01-15', '2030-01-14T18:30:00.000Z'],
    ['Pacific/Auckland', '2030-07-01', '2030-06-30T12:00:00.000Z'],
  ])('%s %s → %s', (tz, date, iso) => {
    expect(zonedMidnight(date, tz).toISOString()).toBe(iso);
  });
});

describe('hydration (T5.5)', () => {
  it('passes text and clarifications through unchanged', async () => {
    const w = await world();
    const blocks: AssistantBlock[] = [
      { type: 'text', markdown: 'Hello' },
      { type: 'clarification', question: 'When?', options: null, field: 'date' },
    ];
    expect(await w.hydrate(blocks)).toEqual(blocks);
  });

  it("resource cards show fresh catalog data and drop what the user can't book", async () => {
    const w = await world();
    const other = await bookingWorld();
    const [b] = await w.hydrate([
      {
        type: 'resource_cards',
        resourceIds: [w.roomA.id, w.car.id, other.roomA.id, randomUUID(), w.roomA.id],
        startsAt: at(5, 10),
        endsAt: at(5, 11),
      },
    ]);
    expect(b).toMatchObject({ type: 'resource_cards', startsAt: at(5, 10) });
    const cards = (b as { resources: { id: string; name: string; capacity: number }[] }).resources;
    expect(cards.map((r) => [r.id, r.name, r.capacity])).toEqual([[w.roomA.id, 'Room A', 6]]);
    expect(logs()).toContain('assistant reply referred to ids the user cannot see');
    expect(logs()).toContain('"dropped":3');
  });

  it('a block with nothing visible left is dropped; if nothing is left at all, a plain apology', async () => {
    const w = await world();
    const out = await w.hydrate([
      { type: 'text', markdown: 'Here:' },
      { type: 'resource_cards', resourceIds: [w.car.id], startsAt: null, endsAt: null },
    ]);
    expect(out).toEqual([{ type: 'text', markdown: 'Here:' }]);
    expect(await w.hydrate([{ type: 'booking_proposal', proposalId: randomUUID() }])).toEqual([
      { type: 'text', markdown: NOTHING_TO_SHOW },
    ]);
  });

  it('a proposal is shown from the database, and only to its owner', async () => {
    const w = await world();
    const conv = await services.conversations.startConversation(w.ctx);
    const p = await services.conversations.createProposal(w.ctx, {
      conversationId: conv.id,
      kind: 'create',
      draft: { title: 'Sync', items: [item(w.roomA.id, at(5, 10), at(5, 11))] },
    });
    const [b] = await w.hydrate([{ type: 'booking_proposal', proposalId: p.id }]);
    expect(b).toMatchObject({ type: 'booking_proposal', proposal: { id: p.id, status: 'open' } });

    const otherCtx = { ...w.ctx, userId: w.other.id };
    expect(
      await services.hydrator.hydrate(
        otherCtx,
        [{ type: 'booking_proposal', proposalId: p.id }],
        'UTC',
      ),
    ).toEqual([{ type: 'text', markdown: NOTHING_TO_SHOW }]);
  });

  it("booking lists and budgets show only the user's own", async () => {
    const w = await world();
    const mine = (
      await client(app, w.user).book({
        title: 'Mine',
        items: [item(w.roomA.id, at(5, 10), at(5, 11))],
      })
    ).body;
    const theirs = (
      await client(app, w.other).book({
        title: 'Theirs',
        items: [item(w.roomB.id, at(5, 10), at(5, 11))],
      })
    ).body;
    const [list] = await w.hydrate([
      { type: 'booking_list', itemIds: [mine.items[0].id, theirs.items[0].id] },
    ]);
    expect((list as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
      mine.items[0].id,
    ]);

    const elsewhere = await addToGroup(w.org.id, w.other.id, 'Other team');
    const foreign = await allocate(w.org.id, elsewhere.id, '2030-03-01', '2030-04-01', 500n);
    const [budgets] = await w.hydrate([
      { type: 'budget_summary', budgetIds: [w.budgets[0]!.id, foreign.id] },
    ]);
    expect((budgets as { budgets: { id: string }[] }).budgets.map((b) => b.id)).toEqual([
      w.budgets[0]!.id,
    ]);
  });

  it("an availability grid covers the user's local day, with busy times from the booking service", async () => {
    const w = await world();
    await client(app, w.other).book({
      title: 'x',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    const [g] = await w.hydrate(
      [{ type: 'availability_grid', resourceIds: [w.roomA.id], date: '2030-03-05' }],
      'Asia/Kolkata',
    );
    const grid = g as Extract<RenderedBlock, { type: 'availability_grid' }>;
    expect(grid.timezone).toBe('Asia/Kolkata');
    expect(grid.resources[0]!.availability.from).toBe('2030-03-04T18:30:00.000Z');
    expect(grid.resources[0]!.availability.to).toBe('2030-03-05T18:30:00.000Z');
    expect(grid.resources[0]!.availability.busy).toHaveLength(1);
  });

  it('a policy explanation carries the rules the policy service resolves', async () => {
    const w = await world();
    await db.bookingRule.create({
      data: { orgId: w.org.id, name: 'Short', resourceTypeId: w.roomT.id, maxDurationMin: 120 },
    });
    const [b] = await w.hydrate([
      { type: 'policy_explanation', proposalId: null, resourceId: w.roomA.id },
    ]);
    expect(b).toMatchObject({
      type: 'policy_explanation',
      resource: { id: w.roomA.id },
      rules: { hard: { maxDurationMin: { value: 120, rule: 'Short' } } },
    });
    expect(
      await w.hydrate([{ type: 'policy_explanation', proposalId: null, resourceId: w.car.id }]),
    ).toEqual([{ type: 'text', markdown: NOTHING_TO_SHOW }]);
  });
});
