import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CreateBookingResponse, ErrorEnvelope, NotificationList } from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app, settle } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const err = (body: unknown) => ErrorEnvelope.parse(body).error;

describe('create a booking (T2.6)', () => {
  it('books room + laptops + catering in one request, prices them, audits and notifies', async () => {
    const w = await bookingWorld();
    const api = client(app, w.user);
    const res = await api.book({
      title: 'Client meeting',
      items: [
        item(w.roomA.id, at(5, 10), at(5, 11)),
        item(w.laptops.id, at(5, 10), at(5, 11), 3),
        item(w.coffee.id, at(5, 10), at(5, 10, 30), 6),
      ],
    });
    expect(res.status).toBe(201);
    const body = CreateBookingResponse.parse(res.body);
    expect(body.items.map((i) => i.status)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    expect(body.items.map((i) => i.price.amountMinor)).toEqual([0, 0, 5400]);
    expect(body.total).toEqual({ amountMinor: 5400, currency: 'EUR' });
    expect(body.items[0]!.timezone).toBe('Europe/London');
    expect(
      await db.auditLog.count({
        where: { orgId: w.org.id, action: 'booking_request.created', entityId: body.id },
      }),
    ).toBe(1);

    await settle();
    const n = NotificationList.parse((await api.get('/notifications')).body);
    expect(n.unreadCount).toBe(1);
    expect(n.items[0]).toMatchObject({
      kind: 'booking.confirmed',
      title: 'Booking confirmed',
      link: `/bookings/${body.id}`,
    });
    expect(n.items[0]!.body).toContain('Room A Tue 5 Mar 10:00–11:00');
  });

  it('an Idempotency-Key is required', async () => {
    const w = await bookingWorld();
    const { default: request } = await import('supertest');
    const { signToken } = await import('./helpers/auth');
    const res = await request(app)
      .post('/api/v1/booking-requests')
      .set('authorization', `Bearer ${await signToken({ sub: w.user.authSubject! })}`)
      .send({ title: 't', items: [item(w.roomA.id, at(5, 10), at(5, 11))] });
    expect(res.status).toBe(400);
  });

  it('a replay with the same key returns the same response and books once; a different body → 409', async () => {
    const w = await bookingWorld();
    const api = client(app, w.user);
    const key = randomUUID();
    const draft = { title: 't', items: [item(w.roomA.id, at(5, 10), at(5, 11))] };
    const first = await api.book(draft, key);
    const again = await api.book(draft, key);
    expect(again.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(await db.bookingRequest.count({ where: { orgId: w.org.id } })).toBe(1);
    const other = await api.book({ ...draft, title: 'changed' }, key);
    expect(other.status).toBe(409);
    expect(err(other.body).code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('parallel replays of one key book once', async () => {
    const w = await bookingWorld();
    const api = client(app, w.user);
    const key = randomUUID();
    const draft = { title: 't', items: [item(w.roomA.id, at(5, 10), at(5, 11))] };
    const results = await Promise.all(Array.from({ length: 5 }, () => api.book(draft, key)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => (r.body as { id: string }).id)).size).toBe(1);
    expect(await db.bookingItem.count({ where: { orgId: w.org.id } })).toBe(1);
  });
});

describe('conflicts (ADR-0007, D5)', () => {
  it('an overlap → 409 naming the item, with alternatives, and nothing else from the request is booked', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'first',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    const res = await client(app, w.user).book({
      title: 'second',
      items: [
        item(w.laptops.id, at(5, 10), at(5, 11), 2),
        item(w.roomA.id, at(5, 10, 30), at(5, 11, 30)),
      ],
    });
    expect(res.status).toBe(409);
    const e = err(res.body);
    expect(e.code).toBe('BOOKING_CONFLICT');
    const details = e.details as {
      items: {
        index: number;
        conflicts: { kind: string; mine: boolean; holderName?: string }[];
        alternatives: { kind: string; resourceName: string }[];
      }[];
    };
    expect(details.items).toHaveLength(1);
    expect(details.items[0]!.index).toBe(1);
    expect(details.items[0]!.conflicts[0]).toEqual(
      expect.objectContaining({ kind: 'booking', mine: false }),
    );
    expect(details.items[0]!.conflicts[0]!.holderName).toBeUndefined(); // D21: no names for employees
    const alts = details.items[0]!.alternatives;
    expect(alts.some((a) => a.kind === 'other_time')).toBe(true);
    // Room B (8 people) fits a 6-person room's slot; Room C (2) is too small.
    expect(alts.filter((a) => a.kind === 'other_resource').map((a) => a.resourceName)).toEqual([
      'Room B',
    ]);
    expect(
      await db.bookingItem.count({ where: { orgId: w.org.id, resourceId: w.laptops.id } }),
    ).toBe(0);
  });

  it('back-to-back bookings are fine (D3)', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'a',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    expect(
      (
        await client(app, w.user).book({
          title: 'b',
          items: [item(w.roomA.id, at(5, 11), at(5, 12))],
        })
      ).status,
    ).toBe(201);
  });

  it('two overlapping items on one room in the same draft → 409 draft conflict', async () => {
    const w = await bookingWorld();
    const res = await client(app, w.user).book({
      title: 't',
      items: [item(w.roomA.id, at(5, 10), at(5, 11)), item(w.roomA.id, at(5, 10, 30), at(5, 12))],
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(err(res.body).details)).toContain('"kind":"draft"');
  });

  it('concurrency: 20 parallel requests for one slot → exactly 1 success and 19 × 409', async () => {
    const w = await bookingWorld();
    const users = [w.user, w.other, w.admin];
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        client(app, users[i % 3]!).book({
          title: `t${i}`,
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        }),
      ),
    );
    // Compare the whole tally so a failure shows what the other requests got (status, code, message).
    const tally: Record<string, number> = {};
    for (const r of results) {
      const e = (r.body as { error?: { code: string; message: string } }).error;
      const k = e ? `${r.status} ${e.code}: ${e.message}` : String(r.status);
      tally[k] = (tally[k] ?? 0) + 1;
    }
    expect(tally).toEqual({
      '201': 1,
      '409 BOOKING_CONFLICT: Some items are no longer available': 19,
    });
    expect(await db.bookingItem.count({ where: { orgId: w.org.id, status: 'confirmed' } })).toBe(1);
  }, 60_000);

  it('pooled: parallel requests never exceed the quantity (10 laptops, 15 × 1 → 10 succeed)', async () => {
    const w = await bookingWorld();
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        client(app, i % 2 ? w.user : w.other).book({
          title: `l${i}`,
          items: [item(w.laptops.id, at(5, 10), at(5, 11), 1)],
        }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    const used = await db.bookingItem.aggregate({
      where: { orgId: w.org.id, resourceId: w.laptops.id, status: 'confirmed' },
      _sum: { quantity: true },
    });
    expect(used._sum.quantity).toBe(10);
  }, 60_000);

  it('pooled: 9 booked leaves 1; 2 more → 409 capacity', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'nine',
      items: [item(w.laptops.id, at(5, 9), at(5, 12), 9)],
    });
    const two = await client(app, w.user).book({
      title: 'two',
      items: [item(w.laptops.id, at(5, 10), at(5, 11), 2)],
    });
    expect(two.status).toBe(409);
    expect(JSON.stringify(err(two.body).details)).toContain(
      '"kind":"capacity","requested":2,"available":1',
    );
    expect(
      (
        await client(app, w.user).book({
          title: 'one',
          items: [item(w.laptops.id, at(5, 10), at(5, 11), 1)],
        })
      ).status,
    ).toBe(201);
  });

  it('an overdue pending hold never blocks; it is expired by the booking (ADR-0015)', async () => {
    const w = await bookingWorld();
    const req = await db.bookingRequest.create({
      data: { orgId: w.org.id, requesterId: w.other.id, title: 'held' },
    });
    const held = await db.bookingItem.create({
      data: {
        orgId: w.org.id,
        requestId: req.id,
        resourceId: w.roomA.id,
        bookingMode: 'exclusive',
        status: 'pending_approval',
        holdExpiresAt: new Date('2030-03-04T08:59:00Z'),
        startsAt: new Date(at(5, 10)),
        endsAt: new Date(at(5, 11)),
      },
    });
    expect(
      (
        await client(app, w.user).book({
          title: 't',
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).status,
    ).toBe(201);
    expect((await db.bookingItem.findUniqueOrThrow({ where: { id: held.id } })).status).toBe(
      'expired',
    );
  });

  it('a pending hold that has not expired does block (D1)', async () => {
    const w = await bookingWorld();
    const req = await db.bookingRequest.create({
      data: { orgId: w.org.id, requesterId: w.other.id, title: 'held' },
    });
    await db.bookingItem.create({
      data: {
        orgId: w.org.id,
        requestId: req.id,
        resourceId: w.roomA.id,
        bookingMode: 'exclusive',
        status: 'pending_approval',
        holdExpiresAt: new Date('2030-03-05T09:00:00Z'),
        startsAt: new Date(at(5, 10)),
        endsAt: new Date(at(5, 11)),
      },
    });
    expect(
      (
        await client(app, w.user).book({
          title: 't',
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).status,
    ).toBe(409);
  });
});

describe('admin bump (D2)', () => {
  it("an org admin's override cancels the overlapping booking (reason bumped) and notifies its owner", async () => {
    const w = await bookingWorld();
    const first = CreateBookingResponse.parse(
      (
        await client(app, w.user).book({
          title: 'mine',
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).body,
    );
    await settle();
    const res = await client(app, w.admin).book({
      title: 'CEO',
      override: true,
      items: [item(w.roomA.id, at(5, 10, 30), at(5, 11, 30))],
    });
    expect(res.status).toBe(201);
    expect(CreateBookingResponse.parse(res.body).bumpedItemIds).toEqual([first.items[0]!.id]);
    const bumped = await db.bookingItem.findUniqueOrThrow({ where: { id: first.items[0]!.id } });
    expect(bumped).toMatchObject({
      status: 'cancelled',
      cancelReason: 'bumped',
      cancelledById: w.admin.id,
    });
    await settle();
    const n = NotificationList.parse((await client(app, w.user).get('/notifications')).body);
    expect(n.items.map((x) => x.kind)).toContain('booking.bumped');
    expect(
      await db.auditLog.count({
        where: { action: 'booking_item.bumped', entityId: first.items[0]!.id },
      }),
    ).toBe(1);
  });

  it('override by a non-admin → 403, nothing cancelled', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'a',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    const res = await client(app, w.user).book({
      title: 'b',
      override: true,
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    expect(res.status).toBe(403);
    expect(await db.bookingItem.count({ where: { status: 'cancelled' } })).toBe(0);
  });

  it('override without a conflict just books; override cannot exceed pooled capacity', async () => {
    const w = await bookingWorld();
    expect(
      (
        await client(app, w.admin).book({
          title: 'a',
          override: true,
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).status,
    ).toBe(201);
    await client(app, w.user).book({
      title: 'all',
      items: [item(w.laptops.id, at(5, 10), at(5, 11), 10)],
    });
    expect(
      (
        await client(app, w.admin).book({
          title: 'b',
          override: true,
          items: [item(w.laptops.id, at(5, 10), at(5, 11), 1)],
        })
      ).status,
    ).toBe(409);
  });
});

describe('policy and validation', () => {
  it('a hard rule denies with 422 and reasons; nothing is created', async () => {
    const w = await bookingWorld();
    await db.bookingRule.create({
      data: {
        orgId: w.org.id,
        name: 'rooms',
        resourceTypeId: w.roomT.id,
        maxDurationMin: 60,
        minLeadMinutes: 60,
      },
    });
    const res = await client(app, w.user).book({
      title: 't',
      items: [
        item(w.laptops.id, at(4, 9, 30), at(4, 12)),
        item(w.roomA.id, at(4, 9, 30), at(4, 12)),
      ],
    });
    expect(res.status).toBe(422);
    const e = err(res.body);
    expect(e.code).toBe('POLICY_DENIED');
    expect(e.details).toEqual({
      items: [
        {
          index: 1,
          reasons: [
            expect.objectContaining({ code: 'LEAD_TIME', message: 'Book at least 1 h in advance' }),
            expect.objectContaining({ code: 'MAX_DURATION' }),
          ],
        },
      ],
    });
    expect(await db.bookingItem.count({ where: { orgId: w.org.id } })).toBe(0);
  });

  it('max active per user counts earlier items in the same draft', async () => {
    const w = await bookingWorld();
    await db.bookingRule.create({
      data: { orgId: w.org.id, name: 'one room', resourceTypeId: w.roomT.id, maxActivePerUser: 1 },
    });
    const res = await client(app, w.user).book({
      title: 't',
      items: [item(w.roomA.id, at(5, 10), at(5, 11)), item(w.roomB.id, at(6, 10), at(6, 11))],
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(err(res.body).details)).toContain('"index":1');
  });

  it('booking in the past → 422 IN_PAST', async () => {
    const w = await bookingWorld();
    const res = await client(app, w.user).book({
      title: 't',
      items: [item(w.roomA.id, at(4, 8), at(4, 10))],
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(err(res.body).details)).toContain('IN_PAST');
  });

  it.each([
    [
      'quantity 2 on a room',
      (w: Awaited<ReturnType<typeof bookingWorld>>) => [item(w.roomA.id, at(5, 10), at(5, 11), 2)],
    ],
    [
      'end before start',
      (w: Awaited<ReturnType<typeof bookingWorld>>) => [item(w.roomA.id, at(5, 11), at(5, 10))],
    ],
    [
      'seconds in the time',
      (w: Awaited<ReturnType<typeof bookingWorld>>) => [
        item(w.roomA.id, '2030-03-05T10:00:30Z', at(5, 11)),
      ],
    ],
    [
      'no offset',
      (w: Awaited<ReturnType<typeof bookingWorld>>) => [
        item(w.roomA.id, '2030-03-05T10:00:00', at(5, 11)),
      ],
    ],
    ['no items', () => []],
  ])('400 on %s', async (_n, items) => {
    const w = await bookingWorld();
    expect((await client(app, w.user).book({ title: 't', items: items(w) })).status).toBe(400);
  });

  it("a resource the user can't book, or another organisation's, → 404 (D21)", async () => {
    const w = await bookingWorld();
    const res = await client(app, w.user).book({
      title: 't',
      items: [item(w.car.id, at(5, 10), at(5, 11))],
    });
    expect(res.status).toBe(404);
    const other = await createOrg();
    const t = await db.resourceType.create({
      data: { orgId: other.id, key: 'room', name: 'r', bookingMode: 'exclusive' },
    });
    const foreign = await db.resource.create({
      data: { orgId: other.id, resourceTypeId: t.id, name: 'X' },
    });
    expect(
      (
        await client(app, w.user).book({
          title: 't',
          items: [item(foreign.id, at(5, 10), at(5, 11))],
        })
      ).status,
    ).toBe(404);
    expect(await db.bookingItem.count()).toBe(0);
  });
});
