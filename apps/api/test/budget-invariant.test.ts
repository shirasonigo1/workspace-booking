import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { apply, EMPTY } from '../src/modules/budget/rules';
import { buildTestApp, fakeClock } from './helpers/app';
import { allocate, bookingWorld, client, NOW } from './helpers/booking';
import { grant } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const SECRET = 'x'.repeat(40);
const { app, settle } = buildTestApp({ clock, cronSecret: SECRET });
const daily = () =>
  request(app).get('/api/v1/internal/cron/daily').set('authorization', `Bearer ${SECRET}`);

/** Small deterministic PRNG, so a failing sequence can be replayed from its seed. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the ledger reconciles with the bookings (T4.3 AC)', () => {
  it('after 500 random operations, every budget matches its items to the cent', async () => {
    const seed = Number(process.env.BUDGET_SEED ?? 20261204);
    const rnd = mulberry32(seed);
    const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

    clock.set(NOW);
    const w = await bookingWorld();
    await grant(w.org.id, w.group.id, { resourceTypeId: w.carT.id });
    const lean = await db.group.create({ data: { orgId: w.org.id, name: 'Lean' } });
    for (const u of [w.user, w.other, w.admin])
      await db.groupMember.create({ data: { orgId: w.org.id, groupId: lean.id, userId: u.id } });
    // Small budgets so over-budget approvals happen often; May has none at all (€0).
    await allocate(w.org.id, lean.id, '2030-03-01', '2030-04-01', 6000n);
    await allocate(w.org.id, lean.id, '2030-04-01', '2030-05-01', 3000n);
    const people = [w.user, w.other, w.admin];
    const groups = [w.group.id, lean.id];
    const done: Record<string, number> = {};
    const count = (op: string, ok: boolean) => {
      const k = `${op}:${ok ? 'ok' : 'refused'}`;
      done[k] = (done[k] ?? 0) + 1;
    };

    const slot = () => {
      const start = new Date(clock.now().getTime() + int(2, 24 * 30) * 3600_000);
      start.setUTCMinutes(0, 0, 0);
      return { start, end: new Date(start.getTime() + int(1, 3) * 3600_000) };
    };
    const draftItem = () => {
      const { start, end } = slot();
      const kind = pick(['coffee', 'coffee', 'car', 'laptops', 'room']);
      const r = { coffee: w.coffee, car: w.car, laptops: w.laptops, room: w.roomA }[kind]!;
      return {
        resourceId: r.id,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        ...(kind === 'coffee' || kind === 'laptops' ? { quantity: int(1, 6) } : {}),
      };
    };
    const confirmed = () =>
      db.bookingItem.findMany({
        where: { orgId: w.org.id, status: 'confirmed', endsAt: { gt: clock.now() } },
        include: { request: true },
      });

    for (let step = 0; step < 500; step++) {
      const roll = rnd();
      if (roll < 0.4) {
        const who = pick(people);
        const res = await client(app, who).book({
          title: `op ${step}`,
          budgetGroupId: pick(groups),
          override: who === w.admin && rnd() < 0.2,
          items: Array.from({ length: int(1, 3) }, draftItem),
        });
        count('book', res.status === 201);
      } else if (roll < 0.6) {
        const tasks = await db.approvalTask.findMany({
          where: { orgId: w.org.id, status: 'pending' },
          include: { item: { include: { request: true } } },
        });
        const t = tasks.length > 0 ? pick(tasks) : null;
        if (t) {
          // Only the admin may decide, and not their own requests (D6).
          const decider = t.item.request.requesterId === w.admin.id ? null : w.admin;
          if (decider) {
            const yes = rnd() < 0.7;
            const res = await client(app, decider).decide(
              t.id,
              yes ? 'approve' : 'reject',
              yes ? {} : { comment: 'no' },
            );
            count(yes ? 'approve' : 'reject', res.status === 200);
          }
        }
      } else if (roll < 0.75) {
        const items = await db.bookingItem.findMany({
          where: {
            orgId: w.org.id,
            status: { in: ['confirmed', 'pending_approval'] },
            endsAt: { gt: clock.now() },
          },
          include: { request: true },
        });
        const it = items.length > 0 ? pick(items) : null;
        if (it) {
          const owner = people.find((p) => p.id === it.request.requesterId)!;
          const res = await client(app, owner).post(`/booking-items/${it.id}/cancel`);
          count('cancel', res.status === 200);
        }
      } else if (roll < 0.9) {
        const items = await confirmed();
        const it = items.length > 0 ? pick(items) : null;
        if (it) {
          const owner = people.find((p) => p.id === it.request.requesterId)!;
          const { start, end } = slot();
          const body =
            it.bookingMode === 'exclusive'
              ? { ifVersion: it.version, startsAt: start.toISOString(), endsAt: end.toISOString() }
              : { ifVersion: it.version, quantity: int(1, 8) };
          const res = await client(app, owner).patch(`/booking-items/${it.id}`, body);
          count('modify', res.status === 200);
        }
      } else if (roll < 0.97) {
        clock.set(new Date(clock.now().getTime() + int(6, 40) * 3600_000)); // holds run out
        count('time', true);
      } else {
        count('cron', (await daily()).status === 200);
      }
    }
    await settle();
    // Tidy every remaining overdue hold, so pending means "still holding".
    expect((await daily()).status).toBe(200);
    await settle();

    // The run did real work of every kind (a vacuous pass would prove nothing).
    for (const k of ['book:ok', 'approve:ok', 'reject:ok', 'cancel:ok', 'modify:ok', 'time:ok']) {
      expect(done[k] ?? 0, `${k} in ${JSON.stringify(done)} (seed ${seed})`).toBeGreaterThan(5);
    }
    const tops = await db.budgetLedgerEntry.count({ where: { kind: 'top_up' } });
    expect(tops, 'over-budget approvals happened').toBeGreaterThan(0);

    const budgets = await db.budget.findMany({ where: { orgId: w.org.id } });
    const items = await db.bookingItem.findMany({ where: { orgId: w.org.id } });
    const ledger = await db.budgetLedgerEntry.findMany({ where: { orgId: w.org.id } });
    const view = await db.$queryRaw<
      {
        budget_id: string;
        allocated_minor: bigint;
        reserved_minor: bigint;
        committed_minor: bigint;
      }[]
    >`SELECT budget_id, allocated_minor, reserved_minor, committed_minor FROM budget_balances WHERE org_id = ${w.org.id}::uuid`;
    const viewById = new Map(view.map((v) => [v.budget_id, v]));

    // A priced item that holds is always charged somewhere; a free one never is.
    for (const i of items) {
      if (i.priceMinor > 0n) expect(i.budgetId, `item ${i.id} (${i.status})`).not.toBeNull();
      if (i.priceMinor === 0n) expect(i.budgetId).toBeNull();
      expect(i.status === 'pending_approval' && i.holdExpiresAt! <= clock.now()).toBe(false);
    }

    for (const b of budgets) {
      const mine = items.filter((i) => i.budgetId === b.id);
      const sum = (status: string) =>
        mine.filter((i) => i.status === status).reduce((s, i) => s + i.priceMinor, 0n);
      const replayed = ledger
        .filter((e) => e.budgetId === b.id)
        .reduce((acc, e) => apply(acc, e.kind, e.amountMinor), EMPTY);
      const ctx = `budget ${b.periodStart.toISOString().slice(0, 10)} (seed ${seed})`;
      // DATABASE.md §3.6: commits − refunds = confirmed items; reserves − releases = pending items.
      expect(replayed.committed, ctx).toBe(sum('confirmed'));
      expect(replayed.reserved, ctx).toBe(sum('pending_approval'));
      // Every approval topped up its own overspend, so nothing committed is unfunded.
      expect(replayed.committed <= replayed.allocated, ctx).toBe(true);
      // The view agrees with replaying the ledger.
      const v = viewById.get(b.id)!;
      expect([v.allocated_minor, v.reserved_minor, v.committed_minor], ctx).toEqual([
        replayed.allocated,
        replayed.reserved,
        replayed.committed,
      ]);
    }
    // Each item's entries alternate sensibly: never more refunded than committed.
    for (const i of items) {
      const own = ledger.filter((e) => e.bookingItemId === i.id);
      const net = (k1: string, k2: string) =>
        own.filter((e) => e.kind === k1).reduce((s, e) => s + e.amountMinor, 0n) -
        own.filter((e) => e.kind === k2).reduce((s, e) => s + e.amountMinor, 0n);
      expect(net('commit', 'refund') >= 0n && net('reserve', 'release_reservation') >= 0n).toBe(
        true,
      );
    }
  }, 300_000);
});
