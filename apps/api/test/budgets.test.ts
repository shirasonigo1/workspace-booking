import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ApprovalQueue,
  ApprovalQueueItem,
  BookingItem,
  BookingPreview,
  BudgetList,
  BudgetSummary,
  CreateBookingResponse,
  ErrorEnvelope,
  LedgerPage,
} from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { grant } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app, settle } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
type World = Awaited<ReturnType<typeof bookingWorld>>;

/** Coffee is €9 a cup. */
const coffee = (w: World, cups: number, day = 5, hour = 10) =>
  item(w.coffee.id, at(day, hour), at(day, hour + 1), cups);

/**
 * A second group, "Lean", that `user` and `other` also belong to, allocated `amount` for March
 * 2030 through the admin API (or not at all for null).
 */
async function lean(w: World, amount: number | null) {
  const g = await db.group.create({ data: { orgId: w.org.id, name: 'Lean' } });
  for (const u of [w.user, w.other])
    await db.groupMember.create({ data: { orgId: w.org.id, groupId: g.id, userId: u.id } });
  if (amount !== null) {
    const res = await client(app, w.admin).post('/admin/budgets', {
      groupId: g.id,
      periodStart: '2030-03-01',
      amountMinor: amount,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  return g;
}

async function book(user: World['user'], body: object) {
  const res = await client(app, user).book({ title: 't', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return CreateBookingResponse.parse(res.body);
}

async function balance(user: World['user'], groupId: string, periodStart = '2030-03-01') {
  const res = await client(app, user).get(`/me/budgets?periodStart=${periodStart}`);
  expect(res.status).toBe(200);
  const b = BudgetList.parse(res.body).items.find((x) => x.group.id === groupId)!;
  return {
    id: b.id,
    allocated: b.allocated.amountMinor,
    reserved: b.reserved.amountMinor,
    committed: b.committed.amountMinor,
    available: b.available.amountMinor,
    hasAllocation: b.hasAllocation,
  };
}

/** The ledger as [kind, amount], oldest first. */
async function entries(budgetId: string) {
  const rows = await db.budgetLedgerEntry.findMany({
    where: { budgetId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((r) => [r.kind, Number(r.amountMinor)]);
}

const approve = async (w: World, it: BookingItem) => {
  const res = await client(app, w.admin).decide(it.approval!.id, 'approve');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ApprovalQueueItem.parse(res.body);
};

describe('charging bookings (T4.3, ADR-0018)', () => {
  it('a priced item that fits confirms and commits to the paying group; members see it', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 5000);
    const r = await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 2)] });
    expect(r.items[0]!.status).toBe('confirmed');
    expect(r.fundingGroup).toEqual({ id: g.id, name: 'Lean' });
    const b = await balance(w.user, g.id);
    expect(b).toMatchObject({ allocated: 5000, reserved: 0, committed: 1800, available: 3200 });
    expect(await entries(b.id!)).toEqual([
      ['allocation', 5000],
      ['commit', 1800],
    ]);
  });

  it('free items never touch a budget, and need no paying group', async () => {
    const w = await bookingWorld();
    await lean(w, null); // two groups and no primary: nobody pays by default
    const r = await book(w.user, { items: [item(w.roomA.id, at(5, 10), at(5, 11))] });
    expect(r.items[0]!.status).toBe('confirmed');
    expect(r.fundingGroup).toBeNull();
    expect(await db.budgetLedgerEntry.count({ where: { kind: { not: 'allocation' } } })).toBe(0);
  });

  it('over budget: preview says by how much; booking waits; approval tops up exactly the shortfall', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const draft = { title: 't', budgetGroupId: g.id, items: [coffee(w, 2)] };
    const pv = BookingPreview.parse(
      (await client(app, w.user).post('/booking-requests/preview', draft)).body,
    );
    expect(pv.canSubmit).toBe(true);
    expect(pv.items[0]!.policy.outcome).toBe('needs_approval');
    expect(pv.items[0]!.policy.reasons).toContainEqual(
      expect.objectContaining({
        code: 'OVER_BUDGET',
        effect: 'needs_approval',
        message: 'Exceeds the Lean budget for Mar 2030 by €8.00',
        params: expect.objectContaining({ shortfallMinor: 800 }),
      }),
    );
    expect(pv.budget!.group).toEqual({ id: g.id, name: 'Lean' });
    expect(pv.budget!.lines).toEqual([
      expect.objectContaining({
        availableBefore: { amountMinor: 1000, currency: 'EUR' },
        charge: { amountMinor: 1800, currency: 'EUR' },
        availableAfter: { amountMinor: -800, currency: 'EUR' },
      }),
    ]);

    const r = await book(w.user, draft);
    const it = r.items[0]!;
    expect(it.status).toBe('pending_approval');
    const before = await balance(w.user, g.id);
    expect(before).toMatchObject({ reserved: 1800, committed: 0, available: -800 });

    const q = ApprovalQueue.parse((await client(app, w.admin).get('/approvals')).body).items;
    expect(q[0]!.budget).toMatchObject({
      group: { id: g.id, name: 'Lean' },
      available: { amountMinor: -800 },
      topUp: { amountMinor: 800 },
    });

    const decided = await approve(w, it);
    expect(decided.item.status).toBe('confirmed');
    expect(decided.budget).toMatchObject({
      available: { amountMinor: 0 },
      topUp: { amountMinor: 0 },
    });
    expect(await entries(before.id!)).toEqual([
      ['allocation', 1000],
      ['reserve', 1800],
      ['release_reservation', 1800],
      ['top_up', 800],
      ['commit', 1800],
    ]);
    expect(await balance(w.user, g.id)).toMatchObject({
      allocated: 1800,
      committed: 1800,
      available: 0,
    });
    const audit = await db.auditLog.findFirst({ where: { action: 'approval.approved' } });
    expect(audit!.data).toMatchObject({ topUpMinor: 800 });
  });

  it('items in one request are counted in order', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const r = await book(w.user, {
      budgetGroupId: g.id,
      items: [coffee(w, 1, 5, 10), coffee(w, 1, 5, 12)],
    });
    expect(r.items.map((i) => i.status)).toEqual(['confirmed', 'pending_approval']);
    expect(r.items[1]!.approval!.reasons[0]!.params).toMatchObject({ shortfallMinor: 800 });
  });

  it('no budget for the period counts as €0; the budget is created on first charge', async () => {
    const w = await bookingWorld();
    const g = await lean(w, null);
    expect((await balance(w.user, g.id)).id).toBeNull();
    const r = await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 1)] });
    expect(r.items[0]!.status).toBe('pending_approval');
    expect(r.items[0]!.approval!.reasons.map((x) => x.code)).toEqual(['OVER_BUDGET']);
    const b = await balance(w.user, g.id);
    expect(b).toMatchObject({ allocated: 0, reserved: 900, available: -900, hasAllocation: false });
    expect(b.id).not.toBeNull();
    // An admin can still allocate it once.
    const res = await client(app, w.admin).post('/admin/budgets', {
      groupId: g.id,
      periodStart: '2030-03-01',
      amountMinor: 2000,
    });
    expect(res.status).toBe(201);
    expect(BudgetSummary.parse(res.body)).toMatchObject({
      id: b.id,
      available: { amountMinor: 1100 },
    });
  });

  it('a priced booking with nobody to pay is denied (NO_BUDGET_GROUP); naming a group fixes it', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 5000); // two groups, no primary
    const res = await client(app, w.user).book({ title: 't', items: [coffee(w, 1)] });
    expect(res.status).toBe(422);
    expect(JSON.stringify(err(res.body).details)).toContain('NO_BUDGET_GROUP');
    await db.user.update({
      where: { orgId_id: { orgId: w.org.id, id: w.user.id } },
      data: { primaryGroupId: g.id },
    });
    const r = await book(w.user, { items: [coffee(w, 1)] });
    expect(r.fundingGroup!.id).toBe(g.id);
  });

  it('you can only charge a group you belong to', async () => {
    const w = await bookingWorld();
    const notMine = await db.group.create({ data: { orgId: w.org.id, name: 'Board' } });
    const res = await client(app, w.user).book({
      title: 't',
      budgetGroupId: notMine.id,
      items: [coffee(w, 1)],
    });
    expect(res.status).toBe(400);
    expect(err(res.body).code).toBe('VALIDATION_FAILED');
  });

  it('reject, cancel and expiry release the reservation; cancelling a confirmed item refunds it', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const pending = (await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 2, 5, 10)] }))
      .items[0]!;
    expect((await balance(w.user, g.id)).reserved).toBe(1800);
    expect(
      (await client(app, w.admin).decide(pending.approval!.id, 'reject', { comment: 'no' })).status,
    ).toBe(200);
    expect(await balance(w.user, g.id)).toMatchObject({ reserved: 0, available: 1000 });

    const p2 = (await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 2, 6, 10)] }))
      .items[0]!;
    expect((await client(app, w.user).post(`/booking-items/${p2.id}/cancel`)).status).toBe(200);
    expect(await balance(w.user, g.id)).toMatchObject({ reserved: 0, available: 1000 });

    const ok = (await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 1, 7, 10)] }))
      .items[0]!;
    expect(ok.status).toBe('confirmed');
    expect((await client(app, w.user).post(`/booking-items/${ok.id}/cancel`)).status).toBe(200);
    expect(await balance(w.user, g.id)).toMatchObject({ committed: 0, available: 1000 });

    await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 2, 8, 10)] });
    clock.set(new Date(Date.parse(NOW) + 49 * 3600_000)); // past the 48 h hold
    // Lazy expiry: the next booking on that resource expires it, releasing the reservation.
    await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 1, 9, 10)] });
    const b = await balance(w.user, g.id);
    expect(b).toMatchObject({ reserved: 0, committed: 900, available: 100 });
    const kinds = (await entries(b.id!)).map(([k]) => k);
    expect(kinds.filter((k) => k === 'release_reservation')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'refund')).toHaveLength(1);
  });

  it('two parallel bookings that each fit alone: one confirms, the other waits (budget lock)', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const [a, b] = await Promise.all(
      [w.user, w.other].map((u) =>
        client(app, u).book({ title: 't', budgetGroupId: g.id, items: [coffee(w, 1)] }),
      ),
    );
    const statuses = [a!, b!]
      .map((r) => CreateBookingResponse.parse(r.body).items[0]!.status)
      .sort();
    expect(statuses).toEqual(['confirmed', 'pending_approval']);
    expect(await balance(w.user, g.id)).toMatchObject({ committed: 900, reserved: 900 });
  });
});

describe('changes and bumps move the money (ADR-0018 §5)', () => {
  it('a change in place refunds the old amount and commits the new one', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 5000);
    const it = (await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 1)] })).items[0]!;
    const res = await client(app, w.user).patch(`/booking-items/${it.id}`, {
      ifVersion: it.version,
      quantity: 3,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const b = await balance(w.user, g.id);
    expect(b).toMatchObject({ committed: 2700, available: 2300 });
    expect((await entries(b.id!)).slice(1)).toEqual([
      ['commit', 900],
      ['refund', 900],
      ['commit', 2700],
    ]);
  });

  it('a change over budget waits beside its original; approving it refunds the original first', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 5000);
    const it = (await book(w.user, { budgetGroupId: g.id, items: [coffee(w, 3)] })).items[0]!;
    // 10 cups = €90: the original's €27 comes back, so €50 + €27 credit… still €40 short.
    const res = await client(app, w.user).patch(`/booking-items/${it.id}`, {
      ifVersion: it.version,
      quantity: 10,
    });
    expect(res.status).toBe(200);
    const change = BookingItem.parse(res.body);
    expect(change.status).toBe('pending_approval');
    expect(change.replacesItemId).toBe(it.id);
    expect(change.approval!.reasons[0]).toMatchObject({
      code: 'OVER_BUDGET',
      params: expect.objectContaining({ shortfallMinor: 4000 }),
    });
    expect(await balance(w.user, g.id)).toMatchObject({ committed: 2700, reserved: 9000 });

    await approve(w, change);
    const b = await balance(w.user, g.id);
    expect(b).toMatchObject({ allocated: 9000, committed: 9000, reserved: 0, available: 0 });
    expect((await entries(b.id!)).slice(2)).toEqual([
      ['reserve', 9000],
      ['refund', 2700],
      ['release_reservation', 9000],
      ['top_up', 4000],
      ['commit', 9000],
    ]);
  });

  it("an admin's bump refunds the bumped booking's budget", async () => {
    const w = await bookingWorld();
    const g = await lean(w, 5000);
    await grant(w.org.id, w.group.id, { resourceTypeId: w.carT.id });
    const mine = await book(w.user, {
      budgetGroupId: g.id,
      items: [item(w.car.id, at(5, 10), at(5, 11))],
    });
    expect(await balance(w.user, g.id)).toMatchObject({ committed: 1500 });
    const res = await client(app, w.admin).book({
      title: 'board',
      override: true,
      items: [item(w.car.id, at(5, 10), at(5, 11))],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(CreateBookingResponse.parse(res.body).bumpedItemIds).toEqual([mine.items[0]!.id]);
    expect(await balance(w.user, g.id)).toMatchObject({ committed: 0, available: 5000 });
  });
});

describe('budget admin API (T4.5)', () => {
  it('allocates once; then top-ups (idempotent) and signed adjustments; all audited; ledger newest first', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const api = client(app, w.admin);
    const again = await api.post('/admin/budgets', {
      groupId: g.id,
      periodStart: '2030-03-01',
      amountMinor: 1,
    });
    expect(again.status).toBe(409);
    expect(err(again.body).code).toBe('ALREADY_EXISTS');
    const id = (await balance(w.user, g.id)).id!;

    // A top-up needs a key, a memo; a replay gives the first answer and writes nothing.
    expect(
      (await api.post(`/admin/budgets/${id}/top-ups`, { amountMinor: 500, memo: 'x' })).status,
    ).toBe(400);
    const key = { 'idempotency-key': 'top-up-key-1' };
    expect((await api.post(`/admin/budgets/${id}/top-ups`, { amountMinor: 500 }, key)).status).toBe(
      400,
    );
    const first = await api.post(
      `/admin/budgets/${id}/top-ups`,
      { amountMinor: 500, memo: 'event' },
      key,
    );
    expect(first.status).toBe(200);
    expect(BudgetSummary.parse(first.body).allocated.amountMinor).toBe(1500);
    const replay = await api.post(
      `/admin/budgets/${id}/top-ups`,
      { amountMinor: 500, memo: 'event' },
      key,
    );
    expect(replay.body).toEqual(first.body);
    const other = await api.post(
      `/admin/budgets/${id}/top-ups`,
      { amountMinor: 501, memo: 'event' },
      key,
    );
    expect(err(other.body).code).toBe('IDEMPOTENCY_MISMATCH');
    expect(await db.budgetLedgerEntry.count({ where: { budgetId: id, kind: 'top_up' } })).toBe(1);

    expect((await api.post(`/admin/budgets/${id}/adjustments`, { amountMinor: -200 })).status).toBe(
      400,
    );
    expect(
      (await api.post(`/admin/budgets/${id}/adjustments`, { amountMinor: 0, memo: 'x' })).status,
    ).toBe(400);
    const adj = await api.post(`/admin/budgets/${id}/adjustments`, {
      amountMinor: -200,
      memo: 'typo',
    });
    expect(BudgetSummary.parse(adj.body).allocated.amountMinor).toBe(1300);

    const ledger = LedgerPage.parse((await api.get(`/budgets/${id}/ledger?limit=2`)).body);
    expect(ledger.items.map((e) => [e.kind, e.amount.amountMinor, e.memo])).toEqual([
      ['adjustment', -200, 'typo'],
      ['top_up', 500, 'event'],
    ]);
    expect(ledger.items[0]!.createdBy!.id).toBe(w.admin.id);
    const rest = LedgerPage.parse(
      (await api.get(`/budgets/${id}/ledger?cursor=${ledger.nextCursor}`)).body,
    );
    expect(rest.items.map((e) => e.kind)).toEqual(['allocation']);

    const actions = (await db.auditLog.findMany({ where: { entityType: 'budget' } })).map(
      (a) => a.action,
    );
    expect(actions.sort()).toEqual(['budget.adjusted', 'budget.allocated', 'budget.topped_up']);
  });

  it('periods must be real starts; amounts positive', async () => {
    const w = await bookingWorld();
    const api = client(app, w.admin);
    for (const body of [
      { groupId: w.group.id, periodStart: '2030-03-15', amountMinor: 1 },
      { groupId: w.group.id, periodStart: '2030-05-01', amountMinor: 0 },
      { groupId: w.group.id, periodStart: '2030-05-01', amountMinor: -5 },
    ]) {
      expect((await api.post('/admin/budgets', body)).status, JSON.stringify(body)).toBe(400);
    }
    await db.organization.update({ where: { id: w.org.id }, data: { budgetPeriod: 'quarterly' } });
    expect(
      (
        await api.post('/admin/budgets', {
          groupId: w.group.id,
          periodStart: '2030-05-01',
          amountMinor: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.post('/admin/budgets', {
          groupId: w.group.id,
          periodStart: '2030-07-01',
          amountMinor: 1,
        })
      ).status,
    ).toBe(201);
  });

  it('the admin list shows every group, with no id where nothing was allocated or charged', async () => {
    const w = await bookingWorld();
    const g = await lean(w, null);
    const list = BudgetList.parse(
      (await client(app, w.admin).get('/admin/budgets?periodStart=2030-03-01')).body,
    );
    expect(list.period).toEqual({ start: '2030-03-01', end: '2030-04-01', label: 'Mar 2030' });
    expect(list.items.map((b) => [b.group.name, b.id === null, b.allocated.amountMinor])).toEqual([
      ['Lean', true, 0],
      ['Staff', false, 1_000_000],
    ]);
    expect(g.id).toBeTruthy();
    // The default period is the current one.
    expect(
      BudgetList.parse((await client(app, w.admin).get('/admin/budgets')).body).period.start,
    ).toBe('2030-03-01');
  });

  it('who may see what: members read their budget, others get 404; only org admins manage', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const id = (await balance(w.user, g.id)).id!;
    const outsider = await createUser(w.org.id);
    expect((await client(app, w.user).get(`/budgets/${id}`)).status).toBe(200);
    expect((await client(app, outsider).get(`/budgets/${id}`)).status).toBe(404);
    expect((await client(app, w.admin).get(`/budgets/${id}`)).status).toBe(200);
    for (const [method, path] of [
      ['get', `/budgets/${id}/ledger`],
      ['get', '/admin/budgets'],
      ['post', '/admin/budgets'],
      ['post', `/admin/budgets/${id}/adjustments`],
    ] as const) {
      expect((await client(app, w.user)[method](path, {})).status, path).toBe(403);
    }
    // /me/budgets lists only the user's own groups.
    const mine = BudgetList.parse((await client(app, outsider).get('/me/budgets')).body);
    expect(mine.items).toEqual([]);
  });

  it("another organisation's budget is 404 everywhere, and its group can't be allocated", async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const id = (await balance(w.user, g.id)).id!;
    const org2 = await createOrg();
    const admin2 = await createUser(org2.id, { roles: ['employee', 'org_admin'] });
    const api = client(app, admin2);
    expect((await api.get(`/budgets/${id}`)).status).toBe(404);
    expect((await api.get(`/budgets/${id}/ledger`)).status).toBe(404);
    expect(
      (
        await api.post(
          `/admin/budgets/${id}/top-ups`,
          { amountMinor: 1, memo: 'x' },
          { 'idempotency-key': 'k-cross-1' },
        )
      ).status,
    ).toBe(404);
    expect(
      (await api.post(`/admin/budgets/${id}/adjustments`, { amountMinor: 1, memo: 'x' })).status,
    ).toBe(404);
    expect(
      (
        await api.post('/admin/budgets', {
          groupId: g.id,
          periodStart: '2030-04-01',
          amountMinor: 1,
        })
      ).status,
    ).toBe(404);
    const list = BudgetList.parse((await api.get('/admin/budgets?periodStart=2030-03-01')).body);
    expect(list.items).toEqual([]);
  });

  it('a group with a budget cannot be deleted (T1.2)', async () => {
    const w = await bookingWorld();
    const g = await lean(w, 1000);
    const res = await client(app, w.admin).del(`/admin/groups/${g.id}`);
    expect(res.status).toBe(409);
    expect(err(res.body).message).toMatch(/budgets or bookings/);
    expect(await db.group.count({ where: { id: g.id } })).toBe(1);
    await settle();
  });
});
