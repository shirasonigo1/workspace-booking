import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BookingItem,
  BookingRequest,
  BookingRequestList,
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

async function booked(
  w: Awaited<ReturnType<typeof bookingWorld>>,
  user = w.user,
  items = [item(w.roomA.id, at(5, 10), at(5, 11))],
  title = 't',
) {
  const res = await client(app, user).book({ title, items });
  expect(res.status).toBe(201);
  return CreateBookingResponse.parse(res.body);
}

describe('list and get (T2.7)', () => {
  it('upcoming / past scopes, own bookings only, cursor pagination', async () => {
    const w = await bookingWorld();
    const a = await booked(w, w.user, [item(w.roomA.id, at(5, 10), at(5, 11))], 'a');
    const b = await booked(w, w.user, [item(w.roomA.id, at(6, 10), at(6, 11))], 'b');
    await booked(w, w.other, [item(w.roomB.id, at(5, 10), at(5, 11))], 'not mine');
    const api = client(app, w.user);
    const up = BookingRequestList.parse((await api.get('/booking-requests?scope=upcoming')).body);
    expect(up.items.map((r) => r.title)).toEqual(['b', 'a']);
    const page1 = BookingRequestList.parse(
      (await api.get('/booking-requests?scope=upcoming&limit=1')).body,
    );
    expect(page1.items.map((r) => r.id)).toEqual([b.id]);
    const page2 = BookingRequestList.parse(
      (await api.get(`/booking-requests?scope=upcoming&limit=1&cursor=${page1.nextCursor}`)).body,
    );
    expect(page2.items.map((r) => r.id)).toEqual([a.id]);
    expect(page2.nextCursor).toBeNull();

    clock.set(at(5, 12)); // a is over, b is still ahead
    expect(
      BookingRequestList.parse((await api.get('/booking-requests?scope=past')).body).items.map(
        (r) => r.title,
      ),
    ).toEqual(['a']);
    expect(
      BookingRequestList.parse((await api.get('/booking-requests?scope=upcoming')).body).items.map(
        (r) => r.title,
      ),
    ).toEqual(['b']);
    expect((await api.get('/booking-requests?cursor=nonsense')).status).toBe(400);
  });

  it("someone else's booking → 404; an org admin may read it", async () => {
    const w = await bookingWorld();
    const r = await booked(w, w.other);
    expect((await client(app, w.user).get(`/booking-requests/${r.id}`)).status).toBe(404);
    expect(
      BookingRequest.parse((await client(app, w.admin).get(`/booking-requests/${r.id}`)).body).id,
    ).toBe(r.id);
  });
});

describe('modify (T2.7, D9)', () => {
  it('moves a booking, re-prices it and bumps the version', async () => {
    const w = await bookingWorld();
    const r = await booked(w, w.user, [item(w.coffee.id, at(5, 10), at(5, 11), 4)]);
    const it0 = r.items[0]!;
    const res = await client(app, w.user).patch(`/booking-items/${it0.id}`, {
      ifVersion: it0.version,
      startsAt: at(5, 14),
      endsAt: at(5, 15),
      quantity: 6,
    });
    expect(res.status).toBe(200);
    const m = BookingItem.parse(res.body);
    expect(m).toMatchObject({
      startsAt: new Date(at(5, 14)).toISOString(),
      quantity: 6,
      version: 2,
      price: { amountMinor: 5400 },
    });
    await settle();
    const n = NotificationList.parse((await client(app, w.user).get('/notifications')).body);
    expect(n.items.map((x) => x.kind)).toContain('booking.modified');
  });

  it('a stale version → 409 VERSION_CONFLICT', async () => {
    const w = await bookingWorld();
    const it0 = (await booked(w)).items[0]!;
    await client(app, w.user).patch(`/booking-items/${it0.id}`, {
      ifVersion: 1,
      startsAt: at(5, 12),
      endsAt: at(5, 13),
    });
    const res = await client(app, w.user).patch(`/booking-items/${it0.id}`, {
      ifVersion: 1,
      startsAt: at(5, 14),
      endsAt: at(5, 15),
    });
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('VERSION_CONFLICT');
  });

  it('moving onto a taken slot → 409 and the original is unchanged', async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    await booked(w, w.other, [item(w.roomA.id, at(5, 14), at(5, 15))]);
    const res = await client(app, w.user).patch(`/booking-items/${mine.id}`, {
      ifVersion: 1,
      startsAt: at(5, 14, 30),
      endsAt: at(5, 15, 30),
    });
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('BOOKING_CONFLICT');
    const row = await db.bookingItem.findUniqueOrThrow({ where: { id: mine.id } });
    expect(row).toMatchObject({ startsAt: new Date(at(5, 10)), version: 1, status: 'confirmed' });
  });

  it('a booking may be moved onto its own old slot (it does not conflict with itself)', async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    expect(
      (
        await client(app, w.user).patch(`/booking-items/${mine.id}`, {
          ifVersion: 1,
          endsAt: at(5, 11, 30),
        })
      ).status,
    ).toBe(200);
  });

  it("started bookings, cancelled ones and other people's can't be modified", async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    const theirs = (await booked(w, w.other, [item(w.roomB.id, at(5, 10), at(5, 11))])).items[0]!;
    expect(
      (
        await client(app, w.user).patch(`/booking-items/${theirs.id}`, {
          ifVersion: 1,
          endsAt: at(5, 12),
        })
      ).status,
    ).toBe(404);
    clock.set(at(5, 10, 15));
    expect(
      (
        await client(app, w.user).patch(`/booking-items/${mine.id}`, {
          ifVersion: 1,
          endsAt: at(5, 12),
        })
      ).status,
    ).toBe(409);
    clock.set(NOW);
    await client(app, w.user).post(`/booking-items/${mine.id}/cancel`);
    expect(
      (
        await client(app, w.user).patch(`/booking-items/${mine.id}`, {
          ifVersion: 2,
          endsAt: at(5, 12),
        })
      ).status,
    ).toBe(409);
  });

  it('rules are re-checked (D9)', async () => {
    const w = await bookingWorld();
    await db.bookingRule.create({
      data: { orgId: w.org.id, name: 'short', resourceTypeId: w.roomT.id, maxDurationMin: 120 },
    });
    const mine = (await booked(w)).items[0]!;
    const res = await client(app, w.user).patch(`/booking-items/${mine.id}`, {
      ifVersion: 1,
      endsAt: at(5, 14),
    });
    expect(res.status).toBe(422);
  });
});

describe('cancel (T2.7)', () => {
  it('frees the slot immediately for someone else', async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    const res = await client(app, w.user).post(`/booking-items/${mine.id}/cancel`, {
      reason: 'not needed',
    });
    expect(BookingItem.parse(res.body)).toMatchObject({
      status: 'cancelled',
      cancelReason: 'not needed',
      version: 2,
    });
    expect(
      (
        await client(app, w.other).book({
          title: 'mine now',
          items: [item(w.roomA.id, at(5, 10), at(5, 11))],
        })
      ).status,
    ).toBe(201);
  });

  it('twice → 409; after it ended → 409; someone else → 404', async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    const other = (await booked(w, w.user, [item(w.roomB.id, at(5, 10), at(5, 11))])).items[0]!;
    await client(app, w.user).post(`/booking-items/${mine.id}/cancel`);
    expect((await client(app, w.user).post(`/booking-items/${mine.id}/cancel`)).status).toBe(409);
    expect((await client(app, w.other).post(`/booking-items/${other.id}/cancel`)).status).toBe(404);
    clock.set(at(5, 12));
    expect((await client(app, w.user).post(`/booking-items/${other.id}/cancel`)).status).toBe(409);
  });

  it('cancelling a request cancels every live item', async () => {
    const w = await bookingWorld();
    const r = await booked(w, w.user, [
      item(w.roomA.id, at(5, 10), at(5, 11)),
      item(w.laptops.id, at(5, 10), at(5, 11), 2),
    ]);
    const res = await client(app, w.user).post(`/booking-requests/${r.id}/cancel`, {});
    expect(BookingRequest.parse(res.body).items.map((i) => i.status)).toEqual([
      'cancelled',
      'cancelled',
    ]);
    expect((await client(app, w.user).post(`/booking-requests/${r.id}/cancel`, {})).status).toBe(
      409,
    );
  });

  it('an admin can cancel anyone’s booking and the owner is told why', async () => {
    const w = await bookingWorld();
    const mine = (await booked(w)).items[0]!;
    const res = await client(app, w.admin).post(`/admin/booking-items/${mine.id}/cancel`, {
      reason: 'room closed for repairs',
    });
    expect(res.status).toBe(200);
    await settle();
    const n = NotificationList.parse((await client(app, w.user).get('/notifications')).body);
    expect(n.items.find((x) => x.kind === 'booking.cancelled')?.body).toContain(
      'room closed for repairs',
    );
    expect((await client(app, w.user).post(`/admin/booking-items/${mine.id}/cancel`)).status).toBe(
      403,
    );
  });
});

describe('notifications (T2.8)', () => {
  it('read one, read all; another user’s → 404', async () => {
    const w = await bookingWorld();
    await booked(w);
    await booked(w, w.user, [item(w.roomB.id, at(5, 10), at(5, 11))]);
    await settle();
    const api = client(app, w.user);
    const list = NotificationList.parse((await api.get('/notifications')).body);
    expect(list.unreadCount).toBe(2);
    expect(
      (await client(app, w.other).post(`/notifications/${list.items[0]!.id}/read`)).status,
    ).toBe(404);
    expect((await api.post(`/notifications/${list.items[0]!.id}/read`)).status).toBe(204);
    expect(
      NotificationList.parse((await api.get('/notifications?unread=true')).body).items,
    ).toHaveLength(1);
    expect((await api.post('/notifications/read-all')).status).toBe(204);
    expect(NotificationList.parse((await api.get('/notifications')).body).unreadCount).toBe(0);
  });

  it('a redelivered outbox event does not create a second notification', async () => {
    const w = await bookingWorld();
    await booked(w);
    await settle();
    await db.outboxEvent.updateMany({ data: { status: 'pending' } });
    await booked(w, w.user, [item(w.roomB.id, at(5, 10), at(5, 11))]); // triggers another drain
    await settle();
    expect(await db.notification.count({ where: { userId: w.user.id } })).toBe(2);
  });
});

describe('cross-tenant (every M2 endpoint)', () => {
  it("another organisation's request, item and notification ids → 404", async () => {
    const w = await bookingWorld();
    const r = await booked(w);
    await settle();
    const n = await db.notification.findFirstOrThrow({ where: { userId: w.user.id } });
    const otherOrg = await createOrg();
    const stranger = await createUser(otherOrg.id, { roles: ['employee', 'org_admin'] });
    const api = client(app, stranger);
    const id = r.items[0]!.id;
    for (const res of [
      await api.get(`/booking-requests/${r.id}`),
      await api.post(`/booking-requests/${r.id}/cancel`, {}),
      await api.patch(`/booking-items/${id}`, { ifVersion: 1, endsAt: at(5, 12) }),
      await api.post(`/booking-items/${id}/cancel`),
      await api.post(`/admin/booking-items/${id}/cancel`),
      await api.post(`/notifications/${n.id}/read`),
      await api.get(`/resources/${w.roomA.id}/availability?from=${at(5, 0)}&to=${at(6, 0)}`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect(BookingRequestList.parse((await api.get('/booking-requests')).body).items).toEqual([]);
    expect((await db.bookingItem.findUniqueOrThrow({ where: { id } })).status).toBe('confirmed');
  });
});
