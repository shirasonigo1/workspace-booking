import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ApprovalQueue,
  ApprovalQueueItem,
  ApprovalRule,
  ApprovalRuleList,
  BookingItem,
  BookingPreview,
  BookingRequest,
  CreateBookingResponse,
  ErrorEnvelope,
  NotificationList,
} from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app, settle } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
type World = Awaited<ReturnType<typeof bookingWorld>>;

/** Catering over €30 needs approval; rooms stay instant (D1). */
async function costRule(w: World, thresholdMinor = 3000) {
  const res = await client(app, w.admin).post('/admin/approval-rules', {
    name: 'Catering over €30',
    scope: { kind: 'resource_type', id: w.cateringT.id },
    trigger: 'cost_over',
    thresholdMinor,
  });
  expect(res.status).toBe(201);
  return ApprovalRule.parse(res.body);
}

async function book(w: World, user: World['user'], items: ReturnType<typeof item>[], title = 't') {
  const res = await client(app, user).book({ title, items });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return CreateBookingResponse.parse(res.body);
}

async function queue(user: World['admin'], status = 'pending') {
  const res = await client(app, user).get(`/approvals?status=${status}`);
  expect(res.status).toBe(200);
  return ApprovalQueue.parse(res.body).items;
}

async function kinds(user: World['user']) {
  await settle();
  const n = NotificationList.parse((await client(app, user).get('/notifications')).body);
  return n.items.map((x) => x.kind);
}

describe('approval rules admin (T3.2)', () => {
  it('create, list, update the threshold, delete; audited', async () => {
    const w = await bookingWorld();
    const r = await costRule(w);
    expect(r).toMatchObject({ trigger: 'cost_over', thresholdMinor: 3000 });
    const api = client(app, w.admin);
    const always = await api.post('/admin/approval-rules', {
      name: 'Cars always',
      scope: { kind: 'resource', id: w.car.id },
      trigger: 'always',
    });
    expect(always.status).toBe(201);
    const list = ApprovalRuleList.parse((await api.get('/admin/approval-rules')).body).items;
    expect(list.map((x) => x.name)).toEqual(['Cars always', 'Catering over €30']);

    const upd = await api.patch(`/admin/approval-rules/${r.id}`, { thresholdMinor: 5000 });
    expect(ApprovalRule.parse(upd.body).thresholdMinor).toBe(5000);
    expect(
      (
        await api.patch(`/admin/approval-rules/${ApprovalRule.parse(always.body).id}`, {
          thresholdMinor: 1,
        })
      ).status,
    ).toBe(400);
    expect((await api.del(`/admin/approval-rules/${r.id}`)).status).toBe(204);
    expect((await api.del(`/admin/approval-rules/${r.id}`)).status).toBe(404);
    const actions = (await db.auditLog.findMany({ where: { orgId: w.org.id } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'approval_rule.created',
        'approval_rule.updated',
        'approval_rule.deleted',
      ]),
    );
  });

  it.each([
    ['cost rule without threshold', { trigger: 'cost_over' }],
    ['"always" with a threshold', { trigger: 'always', thresholdMinor: 10 }],
    ['negative threshold', { trigger: 'cost_over', thresholdMinor: -1 }],
    ['unknown trigger', { trigger: 'sometimes' }],
  ])('400 on %s', async (_n, extra) => {
    const w = await bookingWorld();
    const res = await client(app, w.admin).post('/admin/approval-rules', {
      name: 'x',
      scope: { kind: 'organization', id: null },
      ...extra,
    });
    expect(res.status).toBe(400);
  });

  it("employees can't manage rules; another org's rule and target are invisible", async () => {
    const w = await bookingWorld();
    const r = await costRule(w);
    expect((await client(app, w.user).get('/admin/approval-rules')).status).toBe(403);
    const other = await createOrg();
    const foreignAdmin = await createUser(other.id, { roles: ['employee', 'org_admin'] });
    const f = client(app, foreignAdmin);
    expect(ApprovalRuleList.parse((await f.get('/admin/approval-rules')).body).items).toEqual([]);
    expect((await f.patch(`/admin/approval-rules/${r.id}`, { name: 'y' })).status).toBe(404);
    expect((await f.del(`/admin/approval-rules/${r.id}`)).status).toBe(404);
    const res = await f.post('/admin/approval-rules', {
      name: 'x',
      scope: { kind: 'resource_type', id: w.cateringT.id },
      trigger: 'always',
    });
    expect(res.status).toBe(400); // unknown target in this organisation
  });

  it('booking rules carry hard/soft enforcement (default hard)', async () => {
    const w = await bookingWorld();
    const api = client(app, w.admin);
    const hard = await api.post('/admin/booking-rules', {
      name: 'h',
      scope: { kind: 'organization', id: null },
      maxDurationMin: 480,
    });
    expect(hard.body.enforcement).toBe('hard');
    const soft = await api.post('/admin/booking-rules', {
      name: 's',
      scope: { kind: 'organization', id: null },
      maxDurationMin: 120,
      enforcement: 'soft',
    });
    expect(soft.body.enforcement).toBe('soft');
    const flip = await api.patch(`/admin/booking-rules/${soft.body.id}`, { enforcement: 'hard' });
    expect(flip.body.enforcement).toBe('hard');
  });
});

describe('creating with approvals (T3.3, D1)', () => {
  it('room confirms, expensive catering waits; one task with the reasons; both told', async () => {
    const w = await bookingWorld();
    await costRule(w);
    const prev = BookingPreview.parse(
      (
        await client(app, w.user).post('/booking-requests/preview', {
          title: 't',
          items: [
            item(w.roomA.id, at(5, 10), at(5, 11)),
            item(w.coffee.id, at(5, 10), at(5, 11), 4),
          ],
        })
      ).body,
    );
    expect(prev.items.map((i) => i.policy.outcome)).toEqual(['allowed', 'needs_approval']);
    expect(prev.canSubmit).toBe(true);

    const r = await book(w, w.user, [
      item(w.roomA.id, at(5, 10), at(5, 11)),
      item(w.coffee.id, at(5, 10), at(5, 11), 4),
    ]);
    const [room, coffee] = r.items;
    expect(room).toMatchObject({ status: 'confirmed', approval: null, holdExpiresAt: null });
    expect(coffee).toMatchObject({
      status: 'pending_approval',
      holdExpiresAt: at(5, 10), // the start is sooner than +48 h
      approval: { status: 'pending', decidedBy: null },
    });
    expect(coffee!.approval!.reasons).toEqual([
      expect.objectContaining({ code: 'COST_OVER_THRESHOLD', effect: 'needs_approval' }),
    ]);
    expect(r.total.amountMinor).toBe(3600);
    expect(await kinds(w.user)).toEqual(['booking.pending']);
    expect(await kinds(w.admin)).toEqual(['approval.requested']);
    expect(await kinds(w.other)).toEqual([]);
  });

  it('the hold is 48 h when the start is further away', async () => {
    const w = await bookingWorld();
    await costRule(w);
    const r = await book(w, w.user, [item(w.coffee.id, at(12, 10), at(12, 11), 4)]);
    expect(r.items[0]!.holdExpiresAt).toBe(new Date(Date.parse(NOW) + 48 * 3600_000).toISOString());
  });

  it('a soft rule needs approval; a hard rule still denies (422 lists only the denials)', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/booking-rules', {
      name: 'long rooms',
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxDurationMin: 120,
      enforcement: 'soft',
    });
    await client(app, w.admin).post('/admin/booking-rules', {
      name: 'day max',
      scope: { kind: 'organization', id: null },
      maxDurationMin: 480,
    });
    const r = await book(w, w.user, [item(w.roomA.id, at(5, 9), at(5, 13))]);
    expect(r.items[0]!.status).toBe('pending_approval');
    const res = await client(app, w.user).book({
      title: 't',
      items: [item(w.roomB.id, at(5, 8), at(5, 18))],
    });
    expect(res.status).toBe(422);
    const reasons = (
      err(res.body).details as { items: { reasons: { code: string; effect: string }[] }[] }
    ).items[0]!.reasons;
    expect(reasons.map((x) => `${x.code}:${x.effect}`)).toEqual(['MAX_DURATION:deny']);
  });

  it('a pending item holds its slot', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/approval-rules', {
      name: 'rooms',
      scope: { kind: 'resource', id: w.roomA.id },
      trigger: 'always',
    });
    await book(w, w.user, [item(w.roomA.id, at(5, 10), at(5, 11))]);
    const res = await client(app, w.other).book({
      title: 'x',
      items: [item(w.roomA.id, at(5, 10, 30), at(5, 11, 30))],
    });
    expect(res.status).toBe(409);
  });
});

describe('deciding (T3.4, D6)', () => {
  async function pending(w: World, user = w.user) {
    await costRule(w);
    const r = await book(w, user, [item(w.coffee.id, at(5, 10), at(5, 11), 4)]);
    const [task] = await queue(w.admin);
    return { r, task: task! };
  }

  it('the queue lists pending tasks for org admins only', async () => {
    const w = await bookingWorld();
    const { r, task } = await pending(w);
    expect(task).toMatchObject({
      status: 'pending',
      requester: { id: w.user.id },
      request: { id: r.id },
      item: { id: r.items[0]!.id, price: { amountMinor: 3600 } },
    });
    expect((await client(app, w.user).get('/approvals')).status).toBe(403);
    expect((await client(app, w.admin).get('/approvals?status=nope')).status).toBe(400);
  });

  it('approve confirms the item, records who and tells the requester; twice → 409', async () => {
    const w = await bookingWorld();
    const { r, task } = await pending(w);
    const res = await client(app, w.admin).decide(task.id, 'approve', {
      comment: 'Enjoy',
    });
    expect(res.status).toBe(200);
    const done = ApprovalQueueItem.parse(res.body);
    expect(done).toMatchObject({
      status: 'approved',
      comment: 'Enjoy',
      decidedBy: { id: w.admin.id },
      item: { status: 'confirmed', holdExpiresAt: null },
    });
    expect(await kinds(w.user)).toEqual(['approval.approved', 'booking.pending']);
    const again = await client(app, w.admin).decide(task.id, 'approve');
    expect(again.status).toBe(409);
    expect(await queue(w.admin)).toEqual([]);
    expect((await queue(w.admin, 'decided')).map((t) => t.status)).toEqual(['approved']);
    const get = BookingRequest.parse(
      (await client(app, w.user).get(`/booking-requests/${r.id}`)).body,
    );
    expect(get.items[0]!.approval?.status).toBe('approved');
    const audit = await db.auditLog.findFirst({ where: { action: 'approval.approved' } });
    expect(audit?.actorUserId).toBe(w.admin.id);
  });

  it('reject needs a comment, then frees the slot', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/approval-rules', {
      name: 'rooms',
      scope: { kind: 'resource', id: w.roomA.id },
      trigger: 'always',
    });
    await book(w, w.user, [item(w.roomA.id, at(5, 10), at(5, 11))]);
    const [task] = await queue(w.admin);
    expect((await client(app, w.admin).decide(task!.id, 'reject', {})).status).toBe(400);
    expect((await client(app, w.admin).decide(task!.id, 'reject', { comment: '  ' })).status).toBe(
      400,
    );
    const res = await client(app, w.admin).decide(task!.id, 'reject', {
      comment: 'Board meeting',
    });
    expect(ApprovalQueueItem.parse(res.body)).toMatchObject({
      status: 'rejected',
      comment: 'Board meeting',
      item: { status: 'rejected' },
    });
    expect(await kinds(w.user)).toContain('approval.rejected');
    // The slot is free again (the other user would also need approval, so 201 pending).
    const again = await book(w, w.other, [item(w.roomA.id, at(5, 10), at(5, 11))]);
    expect(again.items[0]!.status).toBe('pending_approval');
  });

  it("an admin can't decide their own request; another admin can, and the requester isn't asked", async () => {
    const w = await bookingWorld();
    const { task } = await pending(w, w.admin);
    expect(await kinds(w.admin)).toEqual(['booking.pending']); // no approval.requested to self
    const self = await client(app, w.admin).decide(task.id, 'approve');
    expect(self.status).toBe(403);
    const second = await createUser(w.org.id, { roles: ['employee', 'org_admin'] });
    expect((await client(app, second).decide(task.id, 'approve')).status).toBe(200);
  });

  it('an overdue hold expires instead of being approved (409), and the slot is free', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/approval-rules', {
      name: 'rooms',
      scope: { kind: 'resource', id: w.roomA.id },
      trigger: 'always',
    });
    const r = await book(w, w.user, [item(w.roomA.id, at(12, 10), at(12, 11))]);
    const [task] = await queue(w.admin);
    clock.advance(48 * 3600_000);
    expect(await queue(w.admin)).toEqual([]); // reads treat it as expired already
    const res = await client(app, w.admin).decide(task!.id, 'approve');
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('INVALID_STATE');
    const row = await db.bookingItem.findUniqueOrThrow({ where: { id: r.items[0]!.id } });
    expect(row.status).toBe('expired');
    const t = await db.approvalTask.findUniqueOrThrow({ where: { id: task!.id } });
    expect(t.status).toBe('expired');
    expect(await kinds(w.user)).toContain('booking.expired');
    expect((await queue(w.admin, 'decided')).map((x) => x.status)).toEqual(['expired']);
  });

  it('parallel approve and reject: exactly one wins', async () => {
    const w = await bookingWorld();
    const { task } = await pending(w);
    const second = await createUser(w.org.id, { roles: ['employee', 'org_admin'] });
    const results = await Promise.all([
      client(app, w.admin).decide(task.id, 'approve'),
      client(app, second).decide(task.id, 'reject', { comment: 'no' }),
      client(app, w.admin).decide(task.id, 'approve'),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    const t = await db.approvalTask.findUniqueOrThrow({ where: { id: task.id } });
    const it0 = await db.bookingItem.findUniqueOrThrow({ where: { id: t.bookingItemId } });
    expect({ approved: 'confirmed', rejected: 'rejected' }[t.status as 'approved']).toBe(
      it0.status,
    );
  });

  it('Idempotency-Key: required; a replay returns the first answer; reuse for another decision → 409', async () => {
    const w = await bookingWorld();
    const { task } = await pending(w);
    const raw = await client(app, w.admin).post(`/approvals/${task.id}/approve`);
    expect(raw.status).toBe(400);
    const key = 'decision-key-1';
    const first = await client(app, w.admin).decide(task.id, 'approve', { comment: 'ok' }, key);
    expect(first.status).toBe(200);
    const again = await client(app, w.admin).decide(task.id, 'approve', { comment: 'ok' }, key);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    const other = await client(app, w.admin).decide(task.id, 'reject', { comment: 'no' }, key);
    expect(other.status).toBe(409);
    expect(err(other.body).code).toBe('IDEMPOTENCY_MISMATCH');
    // A different key for an already-decided task is a plain 409.
    expect((await client(app, w.admin).decide(task.id, 'approve')).status).toBe(409);
    expect(await kinds(w.user)).toEqual(['approval.approved', 'booking.pending']); // told once
  });

  it('the same decision sent twice at once (same key) succeeds once and both get its answer', async () => {
    const w = await bookingWorld();
    const { task } = await pending(w);
    const [a, b] = await Promise.all([
      client(app, w.admin).decide(task.id, 'approve', {}, 'same-key-123'),
      client(app, w.admin).decide(task.id, 'approve', {}, 'same-key-123'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body).toEqual(b.body);
    expect(await db.auditLog.count({ where: { action: 'approval.approved' } })).toBe(1);
  });

  it("another organisation's admin gets 404", async () => {
    const w = await bookingWorld();
    const { task } = await pending(w);
    const other = await createOrg();
    const foreign = await createUser(other.id, { roles: ['employee', 'org_admin'] });
    expect((await client(app, foreign).decide(task.id, 'approve')).status).toBe(404);
    expect(await queue(foreign)).toEqual([]);
  });
});

describe('changes that need approval (T3.6, D9)', () => {
  async function confirmedRoom(w: World) {
    const r = await book(w, w.user, [item(w.roomA.id, at(5, 10), at(5, 11))]);
    await client(app, w.admin).post('/admin/booking-rules', {
      name: 'long rooms',
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxDurationMin: 120,
      enforcement: 'soft',
    });
    return r.items[0]!;
  }
  const longer = (orig: BookingItem) => ({
    ifVersion: orig.version,
    startsAt: at(5, 10),
    endsAt: at(5, 13),
  });

  it('a change waits beside the original; approval swaps them', async () => {
    const w = await bookingWorld();
    const orig = await confirmedRoom(w);
    const res = await client(app, w.user).patch(`/booking-items/${orig.id}`, longer(orig));
    expect(res.status).toBe(200);
    const change = BookingItem.parse(res.body);
    expect(change).toMatchObject({
      status: 'pending_approval',
      replacesItemId: orig.id,
      endsAt: at(5, 13),
    });
    // The original is untouched; the request total counts it once.
    const req = BookingRequest.parse(
      (await client(app, w.user).get(`/booking-requests/${orig.requestId}`)).body,
    );
    expect(req.items.find((i) => i.id === orig.id)?.status).toBe('confirmed');
    // One pending change per item.
    const twice = await client(app, w.user).patch(`/booking-items/${orig.id}`, {
      ...longer(orig),
      endsAt: at(5, 14),
    });
    expect(twice.status).toBe(409);
    // Nobody else can take the extended slot.
    const blocked = await client(app, w.other).book({
      title: 'x',
      items: [item(w.roomA.id, at(5, 12), at(5, 13))],
    });
    expect(blocked.status).toBe(409);

    const [task] = await queue(w.admin);
    expect(task!.item.replacesItemId).toBe(orig.id);
    expect((await client(app, w.admin).decide(task!.id, 'approve')).status).toBe(200);
    const after = await db.bookingItem.findMany({
      where: { requestId: orig.requestId },
      orderBy: { createdAt: 'asc' },
    });
    expect(after.map((i) => i.status)).toEqual(['cancelled', 'confirmed']);
    expect(after[0]!.cancelReason).toBe('replaced by an approved change');
    expect(await kinds(w.user)).toContain('booking.change_pending');
  });

  it('a rejected change leaves the booking as it was', async () => {
    const w = await bookingWorld();
    const orig = await confirmedRoom(w);
    await client(app, w.user).patch(`/booking-items/${orig.id}`, longer(orig));
    const [task] = await queue(w.admin);
    await client(app, w.admin).decide(task!.id, 'reject', { comment: 'no' });
    const row = await db.bookingItem.findUniqueOrThrow({ where: { id: orig.id } });
    expect(row.status).toBe('confirmed');
    expect(row.endsAt.toISOString()).toBe(at(5, 11));
  });

  it('cancelling the original cancels its pending change and closes the task', async () => {
    const w = await bookingWorld();
    const orig = await confirmedRoom(w);
    const change = BookingItem.parse(
      (await client(app, w.user).patch(`/booking-items/${orig.id}`, longer(orig))).body,
    );
    expect((await client(app, w.user).post(`/booking-items/${orig.id}/cancel`)).status).toBe(200);
    const c = await db.bookingItem.findUniqueOrThrow({ where: { id: change.id } });
    expect(c.status).toBe('cancelled');
    const t = await db.approvalTask.findFirstOrThrow({ where: { bookingItemId: change.id } });
    expect(t.status).toBe('cancelled');
    expect(await queue(w.admin)).toEqual([]);
  });
});
