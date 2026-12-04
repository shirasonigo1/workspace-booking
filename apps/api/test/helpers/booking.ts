import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { signToken } from './auth';
import { addToGroup, createLocation, grant } from './catalog';
import { db } from './db';
import { createOrg, createUser } from './factory';

/** Monday 4 March 2030, 09:00 UTC (London = UTC in March). */
export const NOW = '2030-03-04T09:00:00Z';
export const at = (day: number, h: number, m = 0) =>
  new Date(Date.UTC(2030, 2, day, h, m)).toISOString();

/**
 * An organisation with rooms, a car, a pool of 10 laptops and catering. `user` and `admin` are in a
 * group that may book everything except the car.
 */
export async function bookingWorld() {
  const org = await createOrg();
  const user = await createUser(org.id);
  const other = await createUser(org.id);
  const admin = await createUser(org.id, { roles: ['employee', 'org_admin'] });
  const group = await addToGroup(org.id, user.id, 'Staff');
  for (const u of [other, admin])
    await db.groupMember.create({ data: { orgId: org.id, groupId: group.id, userId: u.id } });
  const hq = await createLocation(org.id, 'HQ', 'Europe/London');
  const type = (key: string, bookingMode: 'exclusive' | 'pooled' | 'order') =>
    db.resourceType.create({ data: { orgId: org.id, key, name: key, bookingMode } });
  const roomT = await type('room', 'exclusive');
  const carT = await type('car', 'exclusive');
  const laptopT = await type('laptop', 'pooled');
  const cateringT = await type('catering', 'order');
  const res = (typeId: string, name: string, extra: Record<string, unknown> = {}) =>
    db.resource.create({
      data: { orgId: org.id, resourceTypeId: typeId, locationId: hq.id, name, ...extra },
    });
  const roomA = await res(roomT.id, 'Room A', { capacity: 6 });
  const roomB = await res(roomT.id, 'Room B', { capacity: 8 });
  const roomC = await res(roomT.id, 'Room C', { capacity: 2 });
  const car = await res(carT.id, 'Car', { priceModel: 'per_hour', unitPriceMinor: 1500n });
  const laptops = await res(laptopT.id, 'Laptops', { quantity: 10 });
  const coffee = await res(cateringT.id, 'Coffee', {
    priceModel: 'per_unit',
    unitPriceMinor: 900n,
  });
  for (const t of [roomT, laptopT, cateringT])
    await grant(org.id, group.id, { resourceTypeId: t.id });
  // No budget means €0 (ADR-0018), so the group gets plenty for the months tests book in.
  const budgets = [];
  for (const [start, end] of [
    ['2030-03-01', '2030-04-01'],
    ['2030-04-01', '2030-05-01'],
  ] as const) {
    budgets.push(await allocate(org.id, group.id, start, end, 1_000_000n));
  }
  return {
    budgets,
    org,
    user,
    other,
    admin,
    group,
    hq,
    roomT,
    carT,
    laptopT,
    cateringT,
    roomA,
    roomB,
    roomC,
    car,
    laptops,
    coffee,
  };
}

/** A budget for a group and period with one allocation, written as the app would. */
export async function allocate(
  orgId: string,
  groupId: string,
  periodStart: string,
  periodEnd: string,
  amountMinor: bigint,
) {
  const b = await db.budget.create({
    data: {
      orgId,
      groupId,
      periodStart: new Date(`${periodStart}T00:00:00Z`),
      periodEnd: new Date(`${periodEnd}T00:00:00Z`),
    },
  });
  if (amountMinor > 0n) {
    await db.budgetLedgerEntry.create({
      data: { orgId, budgetId: b.id, kind: 'allocation', amountMinor, actorKind: 'system' },
    });
  }
  return b;
}

export function client(app: Express, user: { authSubject: string | null }) {
  const auth = async () => `Bearer ${await signToken({ sub: user.authSubject! })}`;
  return {
    get: async (path: string) =>
      request(app)
        .get(`/api/v1${path}`)
        .set('authorization', await auth()),
    post: async (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
      request(app)
        .post(`/api/v1${path}`)
        .set('authorization', await auth())
        .set(headers)
        .send(body as object),
    patch: async (path: string, body: unknown) =>
      request(app)
        .patch(`/api/v1${path}`)
        .set('authorization', await auth())
        .send(body as object),
    put: async (path: string, body: unknown) =>
      request(app)
        .put(`/api/v1${path}`)
        .set('authorization', await auth())
        .send(body as object),
    del: async (path: string) =>
      request(app)
        .delete(`/api/v1${path}`)
        .set('authorization', await auth()),
    /** POST /approvals/:id/approve|reject with a fresh Idempotency-Key unless one is given. */
    decide: async (
      id: string,
      decision: 'approve' | 'reject',
      body: unknown = {},
      key: string = randomUUID(),
    ) =>
      request(app)
        .post(`/api/v1/approvals/${id}/${decision}`)
        .set('authorization', await auth())
        .set('idempotency-key', key)
        .send(body as object),
    /** POST /booking-requests with a fresh Idempotency-Key unless one is given. */
    book: async (draft: unknown, key: string = randomUUID()) =>
      request(app)
        .post('/api/v1/booking-requests')
        .set('authorization', await auth())
        .set('idempotency-key', key)
        .send(draft as object),
  };
}

export const item = (resourceId: string, startsAt: string, endsAt: string, quantity?: number) => ({
  resourceId,
  startsAt,
  endsAt,
  ...(quantity !== undefined && { quantity }),
});

export { createOrg, createUser };
