import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { isBookingOverlap } from '../src/platform/db';
import { appPool, closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

const at = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 1, h, m));

async function world(mode: 'exclusive' | 'pooled' = 'exclusive') {
  const org = await createOrg();
  const user = await createUser(org.id);
  const type = await db.resourceType.create({
    data: { orgId: org.id, key: 'res', name: 'R', bookingMode: mode },
  });
  const res = await db.resource.create({
    data: {
      orgId: org.id,
      resourceTypeId: type.id,
      name: 'A',
      quantity: mode === 'pooled' ? 5 : 1,
    },
  });
  const req = await db.bookingRequest.create({
    data: { orgId: org.id, requesterId: user.id, title: 'x' },
  });
  const item = (from: Date, to: Date, extra: Record<string, unknown> = {}) =>
    db.bookingItem.create({
      data: {
        orgId: org.id,
        requestId: req.id,
        resourceId: res.id,
        bookingMode: mode,
        status: 'confirmed',
        startsAt: from,
        endsAt: to,
        ...extra,
      },
    });
  return { org, user, type, res, req, item };
}

describe('exclusion constraint (ADR-0007)', () => {
  it('two overlapping confirmed items on one exclusive resource → 23P01', async () => {
    const w = await world();
    await w.item(at(10), at(11));
    const err = await w.item(at(10, 30), at(11, 30)).catch((e: unknown) => e);
    expect(isBookingOverlap(err)).toBe(true);
  });

  it('a pending hold also blocks the slot (D1)', async () => {
    const w = await world();
    await w.item(at(10), at(11), { status: 'pending_approval', holdExpiresAt: at(9) });
    expect(isBookingOverlap(await w.item(at(10), at(11)).catch((e: unknown) => e))).toBe(true);
  });

  it('back-to-back bookings are allowed (D3, no buffers)', async () => {
    const w = await world();
    await w.item(at(10), at(11));
    await expect(w.item(at(11), at(12))).resolves.toBeTruthy();
    await expect(w.item(at(9), at(10))).resolves.toBeTruthy();
  });

  it.each(['cancelled', 'expired', 'rejected'] as const)(
    'overlap with a %s item is allowed',
    async (status) => {
      const w = await world();
      await w.item(at(10), at(11), {
        status,
        ...(status === 'cancelled' && { cancelledAt: at(8) }),
      });
      await expect(w.item(at(10), at(11))).resolves.toBeTruthy();
    },
  );

  it('pooled items may overlap (capacity is checked by the service under a lock)', async () => {
    const w = await world('pooled');
    await w.item(at(10), at(11), { quantity: 2 });
    await expect(w.item(at(10), at(11), { quantity: 2 })).resolves.toBeTruthy();
  });

  it('the same times on two different resources are fine', async () => {
    const w = await world();
    const other = await db.resource.create({
      data: { orgId: w.org.id, resourceTypeId: w.type.id, name: 'B' },
    });
    await w.item(at(10), at(11));
    await expect(w.item(at(10), at(11), { resourceId: other.id })).resolves.toBeTruthy();
  });

  it('cancelling frees the slot; re-confirming the cancelled one then clashes', async () => {
    const w = await world();
    const a = await w.item(at(10), at(11));
    await db.bookingItem.update({
      where: { id: a.id },
      data: { status: 'cancelled', cancelledAt: at(9) },
    });
    await w.item(at(10), at(11));
    const err = await db.bookingItem
      .update({ where: { id: a.id }, data: { status: 'confirmed', cancelledAt: null } })
      .catch((e: unknown) => e);
    expect(isBookingOverlap(err)).toBe(true);
  });
});

describe('booking_items checks', () => {
  it.each([
    ['end before start', 'ends_at = starts_at', 'booking_items_time_order'],
    ['quantity 0', 'quantity = 0', 'booking_items_quantity_positive'],
    ['exclusive quantity 2', 'quantity = 2', 'booking_items_exclusive_quantity_one'],
    ['negative price', 'price_minor = -1', 'booking_items_price_non_negative'],
    ['version 0', 'version = 0', 'booking_items_version_positive'],
    ['pending without hold', "status = 'pending_approval'", 'booking_items_pending_has_hold'],
    ['cancelled without time', "status = 'cancelled'", 'booking_items_cancelled_has_time'],
    [
      'cancelled time on a confirmed item',
      'cancelled_at = now()',
      'booking_items_cancelled_has_time',
    ],
  ])('%s', async (_n, set, constraint) => {
    const w = await world(set === 'quantity = 0' ? 'pooled' : 'exclusive');
    const i = await w.item(at(10), at(11));
    await expect(
      appPool.query(`UPDATE booking_items SET ${set} WHERE id = $1`, [i.id]),
    ).rejects.toThrow(constraint);
  });

  it("an item can't point at another organisation's resource or request", async () => {
    const a = await world();
    const b = await world();
    await expect(
      db.bookingItem.create({
        data: {
          orgId: a.org.id,
          requestId: a.req.id,
          resourceId: b.res.id,
          bookingMode: 'exclusive',
          status: 'confirmed',
          startsAt: at(10),
          endsAt: at(11),
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.bookingItem.create({
        data: {
          orgId: a.org.id,
          requestId: b.req.id,
          resourceId: a.res.id,
          bookingMode: 'exclusive',
          status: 'confirmed',
          startsAt: at(10),
          endsAt: at(11),
        },
      }),
    ).rejects.toThrow();
  });
});

describe('other M2 tables', () => {
  it('booking rules: at most one scope, ordered durations, non-negative numbers', async () => {
    const w = await world();
    const loc = await db.location.create({ data: { orgId: w.org.id, name: 'L', timezone: 'UTC' } });
    await expect(
      db.bookingRule.create({ data: { orgId: w.org.id, name: 'org-wide' } }),
    ).resolves.toBeTruthy();
    for (const [sql, args, constraint] of [
      [
        'INSERT INTO booking_rules (id, org_id, name, resource_type_id, location_id, updated_at) VALUES ($1,$2,$3,$4,$5, now())',
        [randomUUID(), w.org.id, 'two', w.type.id, loc.id],
        'booking_rules_one_scope',
      ],
      [
        'INSERT INTO booking_rules (id, org_id, name, min_duration_min, max_duration_min, updated_at) VALUES ($1,$2,$3,60,30, now())',
        [randomUUID(), w.org.id, 'order'],
        'booking_rules_duration_order',
      ],
      [
        'INSERT INTO booking_rules (id, org_id, name, min_lead_minutes, updated_at) VALUES ($1,$2,$3,-5, now())',
        [randomUUID(), w.org.id, 'neg'],
        'booking_rules_numbers_non_negative',
      ],
      [
        "INSERT INTO booking_rules (id, org_id, name, opening_hours, updated_at) VALUES ($1,$2,$3,'[]', now())",
        [randomUUID(), w.org.id, 'oh'],
        'booking_rules_opening_hours_is_object',
      ],
    ] as const) {
      await expect(appPool.query(sql, [...args])).rejects.toThrow(constraint);
    }
  });

  it('external busy blocks need end after start; requests need a title', async () => {
    const w = await world();
    await expect(
      appPool.query(
        'INSERT INTO external_busy_blocks (id, org_id, resource_id, starts_at, ends_at, source, external_id) VALUES ($1,$2,$3,$4,$4,$5,$6)',
        [randomUUID(), w.org.id, w.res.id, at(10), 'mock', 'e1'],
      ),
    ).rejects.toThrow('external_busy_blocks_time_order');
    await expect(
      appPool.query("UPDATE booking_requests SET title = ' ' WHERE id = $1", [w.req.id]),
    ).rejects.toThrow('booking_requests_title_not_blank');
  });
});
