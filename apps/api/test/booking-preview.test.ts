import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Availability,
  AvailabilitySearchResponse,
  BookingPreview,
  BookingRule,
  BookingRuleList,
} from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app } = buildTestApp({ clock });

async function counts(orgId: string) {
  return Promise.all([
    db.bookingRequest.count({ where: { orgId } }),
    db.bookingItem.count({ where: { orgId } }),
    db.outboxEvent.count({ where: { orgId } }),
    db.idempotencyKey.count({ where: { orgId } }),
    db.auditLog.count({ where: { orgId } }),
  ]);
}

describe('preview (T2.5)', () => {
  it('per item: availability, outcome, reasons, price; and it writes nothing', async () => {
    const w = await bookingWorld();
    await db.bookingRule.create({
      data: { orgId: w.org.id, name: 'rooms', resourceTypeId: w.roomT.id, maxDurationMin: 60 },
    });
    await client(app, w.other).book({
      title: 'x',
      items: [item(w.roomB.id, at(5, 10), at(5, 11))],
    });
    const before = await counts(w.org.id);
    const res = await client(app, w.user).post('/booking-requests/preview', {
      title: 'Plan',
      items: [
        item(w.roomA.id, at(5, 10), at(5, 12)),
        item(w.roomB.id, at(5, 10), at(5, 11)),
        item(w.coffee.id, at(5, 10), at(5, 10, 30), 4),
      ],
    });
    expect(res.status).toBe(200);
    const p = BookingPreview.parse(res.body);
    expect(p.items.map((i) => [i.available, i.policy.outcome])).toEqual([
      [true, 'denied'],
      [false, 'allowed'],
      [true, 'allowed'],
    ]);
    expect(p.items[0]!.policy.reasons[0]!.code).toBe('MAX_DURATION');
    expect(p.items[1]!.alternatives.length).toBeGreaterThan(0);
    expect(p.items[2]!.price).toEqual({ amountMinor: 3600, currency: 'EUR' });
    expect(p.total.amountMinor).toBe(3600);
    expect(p.canSubmit).toBe(false);
    expect(await counts(w.org.id)).toEqual(before);
  });

  it("admins see the holder's name and how many items an override would bump", async () => {
    const w = await bookingWorld();
    await client(app, w.user).book({ title: 'x', items: [item(w.roomA.id, at(5, 10), at(5, 11))] });
    const p = BookingPreview.parse(
      (
        await client(app, w.admin).post('/booking-requests/preview', {
          title: 'y',
          override: true,
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).body,
    );
    expect(p.items[0]).toMatchObject({ available: true, wouldBump: 1 });
    expect(p.items[0]!.conflicts[0]).toMatchObject({ kind: 'booking', holderName: 'Test User' });
    expect(p.canSubmit).toBe(true);
  });
});

describe('availability (T2.4)', () => {
  it('shows busy slots without names for employees, mine flagged, and opening hours', async () => {
    const w = await bookingWorld();
    await db.bookingRule.create({
      data: {
        orgId: w.org.id,
        name: 'hours',
        openingHours: {
          mon: { open: '08:00', close: '18:00' },
          tue: { open: '08:00', close: '18:00' },
        },
      },
    });
    await client(app, w.other).book({
      title: 'a',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    await client(app, w.user).book({ title: 'b', items: [item(w.roomA.id, at(5, 12), at(5, 13))] });
    await db.externalBusyBlock.create({
      data: {
        orgId: w.org.id,
        resourceId: w.roomA.id,
        startsAt: new Date(at(5, 15)),
        endsAt: new Date(at(5, 16)),
        source: 'mock',
        externalId: 'e1',
      },
    });

    const a = Availability.parse(
      (
        await client(app, w.user).get(
          `/resources/${w.roomA.id}/availability?from=${at(5, 0)}&to=${at(6, 0)}`,
        )
      ).body,
    );
    expect(a.busy.map((b) => [b.kind, b.mine, b.holderName])).toEqual([
      ['booking', false, undefined],
      ['booking', true, undefined],
      ['external', false, undefined],
    ]);
    expect(a.openingHours?.mon).toEqual({ open: '08:00', close: '18:00' });
    expect(a.timezone).toBe('Europe/London');

    const asAdmin = Availability.parse(
      (
        await client(app, w.admin).get(
          `/resources/${w.roomA.id}/availability?from=${at(5, 0)}&to=${at(6, 0)}`,
        )
      ).body,
    );
    expect(asAdmin.busy[0]!.holderName).toBe('Test User');
  });

  it('cancelled bookings and overdue holds are not busy', async () => {
    const w = await bookingWorld();
    const req = await db.bookingRequest.create({
      data: { orgId: w.org.id, requesterId: w.other.id, title: 'h' },
    });
    await db.bookingItem.create({
      data: {
        orgId: w.org.id,
        requestId: req.id,
        resourceId: w.roomA.id,
        bookingMode: 'exclusive',
        status: 'pending_approval',
        holdExpiresAt: new Date('2030-03-04T08:00:00Z'),
        startsAt: new Date(at(5, 10)),
        endsAt: new Date(at(5, 11)),
      },
    });
    await db.bookingItem.create({
      data: {
        orgId: w.org.id,
        requestId: req.id,
        resourceId: w.roomA.id,
        bookingMode: 'exclusive',
        status: 'cancelled',
        cancelledAt: new Date(NOW),
        startsAt: new Date(at(5, 12)),
        endsAt: new Date(at(5, 13)),
      },
    });
    const a = Availability.parse(
      (
        await client(app, w.user).get(
          `/resources/${w.roomA.id}/availability?from=${at(5, 0)}&to=${at(6, 0)}`,
        )
      ).body,
    );
    expect(a.busy).toEqual([]);
  });

  it.each([
    [
      'window over 31 days',
      (id: string) => `/resources/${id}/availability?from=${at(1, 0)}&to=2030-04-15T00:00:00Z`,
      400,
    ],
    [
      'to before from',
      (id: string) => `/resources/${id}/availability?from=${at(6, 0)}&to=${at(5, 0)}`,
      400,
    ],
    ['bad time', (id: string) => `/resources/${id}/availability?from=soon&to=${at(5, 0)}`, 400],
  ])('%s → %s', async (_n, path, status) => {
    const w = await bookingWorld();
    expect((await client(app, w.user).get(path(w.roomA.id))).status).toBe(status);
  });

  it("a resource the user can't book → 404", async () => {
    const w = await bookingWorld();
    expect(
      (
        await client(app, w.user).get(
          `/resources/${w.car.id}/availability?from=${at(5, 0)}&to=${at(6, 0)}`,
        )
      ).status,
    ).toBe(404);
  });
});

describe('search (T2.4)', () => {
  it('returns only resources free for the whole interval, smallest fitting room first', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'a',
      items: [item(w.roomB.id, at(5, 10, 30), at(5, 11))],
    });
    const r = AvailabilitySearchResponse.parse(
      (
        await client(app, w.user).post('/availability/search', {
          typeId: w.roomT.id,
          startsAt: at(5, 10),
          endsAt: at(5, 11),
        })
      ).body,
    );
    expect(r.items.map((i) => i.resource.name)).toEqual(['Room C', 'Room A']);
    const big = AvailabilitySearchResponse.parse(
      (
        await client(app, w.user).post('/availability/search', {
          typeId: w.roomT.id,
          startsAt: at(5, 10),
          endsAt: at(5, 11),
          minCapacity: 4,
        })
      ).body,
    );
    expect(big.items.map((i) => i.resource.name)).toEqual(['Room A']);
  });

  it('pooled: reports free quantity and hides the pool when too few are left', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'a',
      items: [item(w.laptops.id, at(5, 10), at(5, 11), 7)],
    });
    const ok = AvailabilitySearchResponse.parse(
      (
        await client(app, w.user).post('/availability/search', {
          typeId: w.laptopT.id,
          startsAt: at(5, 10),
          endsAt: at(5, 11),
          quantity: 3,
        })
      ).body,
    );
    expect(ok.items[0]!.freeQuantity).toBe(3);
    const no = AvailabilitySearchResponse.parse(
      (
        await client(app, w.user).post('/availability/search', {
          typeId: w.laptopT.id,
          startsAt: at(5, 10),
          endsAt: at(5, 11),
          quantity: 4,
          alternatives: true,
        })
      ).body,
    );
    expect(no.items).toEqual([]);
    expect(no.alternatives[0]).toMatchObject({
      kind: 'other_time',
      resourceName: 'Laptops',
      startsAt: at(5, 11),
    });
  });
});

describe('booking rules admin API', () => {
  it('create, list, update, delete; validation; roles; cross-tenant', async () => {
    const w = await bookingWorld();
    const ra = await createUser(w.org.id, { roles: ['employee', 'resource_admin'] });
    const api = client(app, ra);
    const created = await api.post('/admin/booking-rules', {
      name: 'Rooms',
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxDurationMin: 240,
      openingHours: { mon: { open: '08:00', close: '18:00' } },
    });
    expect(created.status).toBe(201);
    const rule = BookingRule.parse(created.body);
    expect(rule).toMatchObject({
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxDurationMin: 240,
      minLeadMinutes: null,
    });
    expect(
      (
        await api.post('/admin/booking-rules', {
          name: 'Rooms',
          scope: { kind: 'organization', id: null },
        })
      ).status,
    ).toBe(409);
    for (const bad of [
      { name: 'a', scope: { kind: 'organization', id: w.roomT.id } },
      { name: 'b', scope: { kind: 'location', id: w.roomT.id } },
      {
        name: 'c',
        scope: { kind: 'organization', id: null },
        minDurationMin: 60,
        maxDurationMin: 30,
      },
      {
        name: 'd',
        scope: { kind: 'organization', id: null },
        openingHours: { mon: { open: '18:00', close: '08:00' } },
      },
      {
        name: 'e',
        scope: { kind: 'organization', id: null },
        openingHours: { funday: { open: '08:00', close: '18:00' } },
      },
    ]) {
      expect((await api.post('/admin/booking-rules', bad)).status).toBe(400);
    }
    expect(
      (await api.patch(`/admin/booking-rules/${rule.id}`, { minDurationMin: 300 })).status,
    ).toBe(400);
    const upd = BookingRule.parse(
      (
        await api.patch(`/admin/booking-rules/${rule.id}`, {
          openingHours: null,
          minLeadMinutes: 30,
        })
      ).body,
    );
    expect(upd).toMatchObject({ openingHours: null, minLeadMinutes: 30 });
    expect(BookingRuleList.parse((await api.get('/admin/booking-rules')).body).items).toHaveLength(
      1,
    );

    const foreignOrg = await createOrg();
    const foreign = await db.bookingRule.create({ data: { orgId: foreignOrg.id, name: 'theirs' } });
    expect((await api.patch(`/admin/booking-rules/${foreign.id}`, { name: 'x' })).status).toBe(404);
    expect((await api.del(`/admin/booking-rules/${foreign.id}`)).status).toBe(404);
    expect((await client(app, w.user).get('/admin/booking-rules')).status).toBe(403);
    expect((await api.del(`/admin/booking-rules/${rule.id}`)).status).toBe(204);
  });
});
