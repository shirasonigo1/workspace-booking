import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { isBookingOverlap } from '../src/platform/db';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

const at = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 1, h, m));

async function world() {
  const org = await createOrg();
  const user = await createUser(org.id);
  const type = await db.resourceType.create({
    data: { orgId: org.id, key: 'room', name: 'Room', bookingMode: 'exclusive' },
  });
  const res = await db.resource.create({
    data: { orgId: org.id, resourceTypeId: type.id, name: 'A' },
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
        bookingMode: 'exclusive',
        status: 'confirmed',
        startsAt: from,
        endsAt: to,
        ...extra,
      },
    });
  return { org, user, type, res, req, item };
}

describe('slot_key: a pending change may overlap its own original (ADR-0017)', () => {
  it('a change sharing the slot key may overlap the original', async () => {
    const w = await world();
    const orig = await w.item(at(10), at(11));
    await expect(
      w.item(at(10, 30), at(11, 30), {
        status: 'pending_approval',
        holdExpiresAt: at(9),
        replacesItemId: orig.id,
        slotKey: orig.slotKey,
      }),
    ).resolves.toBeTruthy();
  });

  it('…but not another booking, and nothing else may overlap either of them', async () => {
    const w = await world();
    const orig = await w.item(at(10), at(11));
    const other = await w.item(at(12), at(13));
    const intoOther = await w
      .item(at(12, 30), at(13, 30), {
        status: 'pending_approval',
        holdExpiresAt: at(9),
        replacesItemId: orig.id,
        slotKey: orig.slotKey,
      })
      .catch((e: unknown) => e);
    expect(isBookingOverlap(intoOther)).toBe(true);
    await w.item(at(10, 30), at(11, 30), {
      status: 'pending_approval',
      holdExpiresAt: at(9),
      replacesItemId: orig.id,
      slotKey: orig.slotKey,
    });
    expect(isBookingOverlap(await w.item(at(11), at(11, 15)).catch((e: unknown) => e))).toBe(true);
    expect(other).toBeTruthy();
  });

  it('new items get distinct keys by default', async () => {
    const w = await world();
    const a = await w.item(at(10), at(11));
    const b = await w.item(at(11), at(12));
    expect(a.slotKey).not.toBe(b.slotKey);
  });

  it('an item cannot replace itself', async () => {
    const w = await world();
    const a = await w.item(at(10), at(11));
    await expect(
      db.bookingItem.update({ where: { id: a.id }, data: { replacesItemId: a.id } }),
    ).rejects.toThrow(/booking_items_not_self_replacing/);
  });
});

describe('approval_rules checks', () => {
  it.each([
    [
      'cost_over without threshold',
      { trigger: 'cost_over' },
      'approval_rules_threshold_matches_trigger',
    ],
    [
      'always with threshold',
      { trigger: 'always', thresholdMinor: 100n },
      'approval_rules_threshold_matches_trigger',
    ],
    [
      'negative threshold',
      { trigger: 'cost_over', thresholdMinor: -1n },
      'approval_rules_threshold_non_negative',
    ],
    ['blank name', { trigger: 'always', name: '  ' }, 'approval_rules_name_not_blank'],
  ] as const)('rejects %s', async (_n, data, constraint) => {
    const w = await world();
    await expect(
      db.approvalRule.create({ data: { orgId: w.org.id, name: 'r', ...data } }),
    ).rejects.toThrow(constraint);
  });

  it('rejects two scopes, and a scope from another organisation', async () => {
    const w = await world();
    await expect(
      db.approvalRule.create({
        data: {
          orgId: w.org.id,
          name: 'r',
          trigger: 'always',
          resourceTypeId: w.type.id,
          resourceId: w.res.id,
        },
      }),
    ).rejects.toThrow('approval_rules_one_scope');
    const other = await createOrg();
    await expect(
      db.approvalRule.create({
        data: { orgId: other.id, name: 'r', trigger: 'always', resourceId: w.res.id },
      }),
    ).rejects.toThrow();
  });
});

describe('approval_tasks checks', () => {
  async function task(extra: Record<string, unknown>) {
    const w = await world();
    const it = await w.item(at(10), at(11), { status: 'pending_approval', holdExpiresAt: at(9) });
    return {
      w,
      it,
      create: () =>
        db.approvalTask.create({
          data: { orgId: w.org.id, bookingItemId: it.id, reasons: [], ...extra },
        }),
    };
  }

  it('one task per item', async () => {
    const t = await task({});
    await t.create();
    await expect(t.create()).rejects.toThrow();
  });

  it.each([
    [
      'pending with a decision time',
      { decidedAt: at(8) },
      'approval_tasks_decided_iff_not_pending',
    ],
    ['decided without a time', { status: 'expired' }, 'approval_tasks_decided_iff_not_pending'],
    [
      'approved without a decider',
      { status: 'approved', decidedAt: at(8) },
      'approval_tasks_decider_for_decisions',
    ],
    ['reasons not an array', { reasons: {} }, 'approval_tasks_reasons_is_array'],
  ] as const)('rejects %s', async (_n, extra, constraint) => {
    await expect((await task(extra)).create()).rejects.toThrow(constraint);
  });

  it('a rejection needs a comment; expiry by the system needs no decider', async () => {
    const t = await task({});
    await expect(
      db.approvalTask.create({
        data: {
          orgId: t.w.org.id,
          bookingItemId: t.it.id,
          reasons: [],
          status: 'rejected',
          decidedAt: at(8),
          decidedById: t.w.user.id,
          comment: ' ',
        },
      }),
    ).rejects.toThrow('approval_tasks_reject_has_comment');
    await expect(
      db.approvalTask.create({
        data: {
          orgId: t.w.org.id,
          bookingItemId: t.it.id,
          reasons: [],
          status: 'expired',
          decidedAt: at(8),
        },
      }),
    ).resolves.toBeTruthy();
  });

  it('a decider from another organisation is rejected', async () => {
    const t = await task({});
    const otherOrg = await createOrg();
    const stranger = await createUser(otherOrg.id);
    await expect(
      db.approvalTask.create({
        data: {
          orgId: t.w.org.id,
          bookingItemId: t.it.id,
          reasons: [],
          status: 'approved',
          decidedAt: at(8),
          decidedById: stranger.id,
        },
      }),
    ).rejects.toThrow();
  });
});
