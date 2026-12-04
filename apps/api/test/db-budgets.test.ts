import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

/** Each hand-written budget rule (migration 20261206090000_budgets) rejects its bad case. */
async function world() {
  const org = await createOrg();
  const user = await createUser(org.id);
  const group = await db.group.create({ data: { orgId: org.id, name: 'Staff' } });
  const budget = await db.budget.create({
    data: {
      orgId: org.id,
      groupId: group.id,
      periodStart: new Date('2030-03-01T00:00:00Z'),
      periodEnd: new Date('2030-04-01T00:00:00Z'),
    },
  });
  const type = await db.resourceType.create({
    data: { orgId: org.id, key: 'food', name: 'Food', bookingMode: 'order' },
  });
  const res = await db.resource.create({
    data: { orgId: org.id, resourceTypeId: type.id, name: 'Coffee' },
  });
  const req = await db.bookingRequest.create({
    data: { orgId: org.id, requesterId: user.id, title: 'x' },
  });
  const item = await db.bookingItem.create({
    data: {
      orgId: org.id,
      requestId: req.id,
      resourceId: res.id,
      bookingMode: 'order',
      status: 'confirmed',
      startsAt: new Date('2030-03-04T10:00:00Z'),
      endsAt: new Date('2030-03-04T11:00:00Z'),
      priceMinor: 900n,
      budgetId: budget.id,
    },
  });
  const entry = (data: Record<string, unknown>) =>
    db.budgetLedgerEntry.create({
      data: {
        orgId: org.id,
        budgetId: budget.id,
        actorKind: 'system',
        kind: 'commit',
        amountMinor: 1n,
        bookingItemId: item.id,
        ...data,
      } as never,
    });
  return { org, user, group, budget, res, req, item, entry };
}

describe('budget_ledger rules', () => {
  it('amounts are positive; only an adjustment is signed, and never zero', async () => {
    const w = await world();
    await expect(w.entry({ amountMinor: 0n })).rejects.toThrow(/budget_ledger_amount_sign/);
    await expect(w.entry({ amountMinor: -5n })).rejects.toThrow(/budget_ledger_amount_sign/);
    const adj = { kind: 'adjustment', bookingItemId: null, memo: 'fix' };
    await expect(w.entry({ ...adj, amountMinor: -5n })).resolves.toBeTruthy();
    await expect(w.entry({ ...adj, amountMinor: 0n })).rejects.toThrow(/budget_ledger_amount_sign/);
  });

  it('booking movements name their item; allocations and adjustments never do', async () => {
    const w = await world();
    for (const kind of ['reserve', 'release_reservation', 'commit', 'refund']) {
      await expect(w.entry({ kind, bookingItemId: null }), kind).rejects.toThrow(
        /budget_ledger_item_matches_kind/,
      );
    }
    await expect(w.entry({ kind: 'allocation' })).rejects.toThrow(
      /budget_ledger_item_matches_kind/,
    );
    await expect(w.entry({ kind: 'adjustment', memo: 'x' })).rejects.toThrow(
      /budget_ledger_item_matches_kind/,
    );
    // An approval's top-up names the item it paid for; an admin's doesn't.
    await expect(w.entry({ kind: 'top_up', memo: 'x' })).resolves.toBeTruthy();
    await expect(w.entry({ kind: 'top_up', memo: 'x', bookingItemId: null })).resolves.toBeTruthy();
  });

  it('top-ups and adjustments need a memo', async () => {
    const w = await world();
    await expect(w.entry({ kind: 'top_up', memo: '  ' })).rejects.toThrow(
      /budget_ledger_memo_required/,
    );
    await expect(
      w.entry({ kind: 'adjustment', bookingItemId: null, amountMinor: 3n }),
    ).rejects.toThrow(/budget_ledger_memo_required/);
  });

  it('one allocation per budget', async () => {
    const w = await world();
    const alloc = { kind: 'allocation', bookingItemId: null, amountMinor: 100n };
    await w.entry(alloc);
    await expect(w.entry(alloc)).rejects.toThrow();
    expect(await db.budgetLedgerEntry.count({ where: { kind: 'allocation' } })).toBe(1);
  });

  it('is append-only for the app role: UPDATE and DELETE are refused', async () => {
    const w = await world();
    const row = await w.entry({});
    await expect(
      appPool.query('UPDATE budget_ledger SET amount_minor = 2 WHERE id = $1', [row.id]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      appPool.query('DELETE FROM budget_ledger WHERE id = $1', [row.id]),
    ).rejects.toThrow(/permission denied/);
    await expect(appPool.query('TRUNCATE budget_ledger')).rejects.toThrow(/permission denied/);
  });

  it("an entry can't point at another organisation's budget or item", async () => {
    const a = await world();
    const b = await world();
    await expect(a.entry({ budgetId: b.budget.id })).rejects.toThrow();
    await expect(a.entry({ bookingItemId: b.item.id })).rejects.toThrow();
  });
});

describe('budgets and items', () => {
  it('a period ends after it starts, and a group has one budget per period', async () => {
    const w = await world();
    const make = (start: string, end: string) =>
      db.budget.create({
        data: {
          orgId: w.org.id,
          groupId: w.group.id,
          periodStart: new Date(`${start}T00:00:00Z`),
          periodEnd: new Date(`${end}T00:00:00Z`),
        },
      });
    await expect(make('2030-05-01', '2030-05-01')).rejects.toThrow(/budgets_period_order/);
    await expect(make('2030-03-01', '2030-04-01')).rejects.toThrow();
  });

  it("a budget can't belong to another organisation's group", async () => {
    const a = await world();
    const b = await world();
    await expect(
      db.budget.create({
        data: {
          orgId: a.org.id,
          groupId: b.group.id,
          periodStart: new Date('2030-06-01T00:00:00Z'),
          periodEnd: new Date('2030-07-01T00:00:00Z'),
        },
      }),
    ).rejects.toThrow();
  });

  it('only a priced item is charged to a budget', async () => {
    const w = await world();
    await expect(
      db.bookingItem.update({
        where: { orgId_id: { orgId: w.org.id, id: w.item.id } },
        data: { priceMinor: 0n },
      }),
    ).rejects.toThrow(/booking_items_budget_only_if_priced/);
  });

  it('budget_balances sums the ledger', async () => {
    const w = await world();
    const none = { bookingItemId: null };
    await w.entry({ ...none, kind: 'allocation', amountMinor: 1000n });
    await w.entry({ ...none, kind: 'top_up', amountMinor: 200n, memo: 'more' });
    await w.entry({ ...none, kind: 'adjustment', amountMinor: -50n, memo: 'fix' });
    await w.entry({ kind: 'reserve', amountMinor: 300n });
    await w.entry({ kind: 'release_reservation', amountMinor: 100n });
    await w.entry({ kind: 'commit', amountMinor: 400n });
    await w.entry({ kind: 'refund', amountMinor: 150n });
    const [row] = await db.$queryRaw<
      { allocated_minor: bigint; reserved_minor: bigint; committed_minor: bigint }[]
    >`SELECT allocated_minor, reserved_minor, committed_minor FROM budget_balances WHERE budget_id = ${w.budget.id}::uuid`;
    expect(row).toEqual({ allocated_minor: 1150n, reserved_minor: 200n, committed_minor: 250n });
  });
});
