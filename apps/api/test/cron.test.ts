import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationList } from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const SECRET = 'c'.repeat(40);
const clock = fakeClock(NOW);
const { app, settle } = buildTestApp({ clock, cronSecret: SECRET });
const { app: noCron } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const daily = (a = app, auth: string | null = `Bearer ${SECRET}`) => {
  const r = request(a).get('/api/v1/internal/cron/daily');
  return auth === null ? r : r.set('authorization', auth);
};

async function pendingRoom(w: Awaited<ReturnType<typeof bookingWorld>>, day: number) {
  await db.approvalRule.upsert({
    where: { orgId_name: { orgId: w.org.id, name: 'rooms' } },
    create: { orgId: w.org.id, name: 'rooms', resourceTypeId: w.roomT.id, trigger: 'always' },
    update: {},
  });
  const res = await client(app, w.user).book({
    title: 't',
    items: [item(w.roomA.id, at(day, 10), at(day, 11))],
  });
  expect(res.status).toBe(201);
  return res.body.items[0].id as string;
}

describe('daily job (T3.5, ADR-0015)', () => {
  it('expires overdue holds in every organisation, closes their tasks and tells requesters', async () => {
    const w1 = await bookingWorld();
    const w2 = await bookingWorld();
    const a = await pendingRoom(w1, 12);
    const b = await pendingRoom(w2, 12);
    clock.advance(24 * 3600_000);
    const fresh = await pendingRoom(w1, 13); // not overdue yet at the run
    clock.advance(25 * 3600_000);

    await settle(); // booking-time deliveries done, so the job's own count is exact
    const res = await daily();
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ expired: 2, delivered: 2 }); // one expiry notice each
    const rows = await db.bookingItem.findMany({ where: { id: { in: [a, b, fresh] } } });
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      [a]: 'expired',
      [b]: 'expired',
      [fresh]: 'pending_approval',
    });
    const tasks = await db.approvalTask.findMany({ where: { bookingItemId: { in: [a, b] } } });
    expect(tasks.map((t) => t.status)).toEqual(['expired', 'expired']);
    // Delivered by the job itself, before it replied: no settle() needed.
    for (const u of [w1.user, w2.user]) {
      const n = NotificationList.parse((await client(app, u).get('/notifications')).body);
      expect(n.items.map((x) => x.kind)).toContain('booking.expired');
    }
    // Running it again finds nothing.
    expect((await daily()).body.result).toEqual({ expired: 0, delivered: 0 });
  });

  it.each([
    ['no header', null],
    ['wrong secret', `Bearer ${'d'.repeat(40)}`],
    ['secret without Bearer', SECRET],
    ['a prefix of the secret', `Bearer ${SECRET.slice(0, 20)}`],
    ['lower-case scheme', `bearer ${SECRET}`],
  ])('401 on %s, and nothing changes', async (_n, auth) => {
    const w = await bookingWorld();
    const id = await pendingRoom(w, 12);
    clock.advance(49 * 3600_000);
    const res = await daily(app, auth);
    expect(res.status).toBe(401);
    expect((await db.bookingItem.findUniqueOrThrow({ where: { id } })).status).toBe(
      'pending_approval',
    );
  });

  it('without CRON_SECRET the endpoint does not exist; unknown jobs are 404', async () => {
    await createOrg();
    expect((await daily(noCron)).status).toBe(404);
    expect((await daily(noCron, 'Bearer ')).status).toBe(404);
    expect(
      (
        await request(app)
          .get('/api/v1/internal/cron/other')
          .set('authorization', `Bearer ${SECRET}`)
      ).status,
    ).toBe(404);
  });
});
