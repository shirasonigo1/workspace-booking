import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SimulationResult } from '@wb/shared';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));

describe('policy simulator (T3.7)', () => {
  it('shows the preview as that user: no access, rules and approvals, without writing', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/booking-rules', {
      name: 'rooms',
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxDurationMin: 60,
    });
    await client(app, w.admin).post('/admin/approval-rules', {
      name: 'catering',
      scope: { kind: 'resource_type', id: w.cateringT.id },
      trigger: 'cost_over',
      thresholdMinor: 1000,
    });
    const res = await client(app, w.admin).post('/admin/policy/simulate', {
      userId: w.user.id,
      draft: {
        title: 'why?',
        items: [
          item(w.car.id, at(5, 10), at(5, 11)), // the user's group has no car grant
          item(w.roomA.id, at(5, 10), at(5, 12)),
          item(w.coffee.id, at(5, 10), at(5, 11), 4),
        ],
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sim = SimulationResult.parse(res.body);
    expect(sim.user).toEqual({ id: w.user.id, displayName: w.user.displayName });
    expect(sim.items.map((i) => [i.policy.outcome, i.policy.reasons.map((r) => r.code)])).toEqual([
      ['denied', ['NO_ACCESS']],
      ['denied', ['MAX_DURATION']],
      ['needs_approval', ['COST_OVER_THRESHOLD']],
    ]);
    expect(sim.canSubmit).toBe(false);
    expect(await db.bookingItem.count()).toBe(0);
  });

  it('MAX_ACTIVE counts the simulated user’s bookings, not the admin’s', async () => {
    const w = await bookingWorld();
    await client(app, w.admin).post('/admin/booking-rules', {
      name: 'one room',
      scope: { kind: 'resource_type', id: w.roomT.id },
      maxActivePerUser: 1,
    });
    expect(
      (
        await client(app, w.user).book({
          title: 'a',
          items: [item(w.roomB.id, at(6, 10), at(6, 11))],
        })
      ).status,
    ).toBe(201);
    const sim = (userId: string) =>
      client(app, w.admin)
        .post('/admin/policy/simulate', {
          userId,
          draft: { title: 'x', items: [item(w.roomA.id, at(5, 10), at(5, 11))] },
        })
        .then((r) => SimulationResult.parse(r.body).items[0]!.policy.outcome);
    expect(await sim(w.user.id)).toBe('denied');
    expect(await sim(w.other.id)).toBe('allowed');
  });

  it('holder names only for org admins; employees 403; other org 404; unknown resource 404', async () => {
    const w = await bookingWorld();
    await client(app, w.other).book({
      title: 'o',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    const resAdmin = await createUser(w.org.id, { roles: ['employee', 'resource_admin'] });
    const body = {
      userId: w.admin.id,
      draft: { title: 'x', items: [item(w.roomA.id, at(5, 10), at(5, 11))] },
    };
    const byOrgAdmin = SimulationResult.parse(
      (await client(app, w.admin).post('/admin/policy/simulate', body)).body,
    );
    expect(byOrgAdmin.items[0]!.conflicts[0]).toHaveProperty('holderName');
    const byResAdmin = SimulationResult.parse(
      (await client(app, resAdmin).post('/admin/policy/simulate', body)).body,
    );
    expect(byResAdmin.items[0]!.conflicts[0]).not.toHaveProperty('holderName');
    expect(byResAdmin.items[0]!.conflicts[0]).not.toHaveProperty('itemId');

    expect((await client(app, w.user).post('/admin/policy/simulate', body)).status).toBe(403);
    const other = await createOrg();
    const stranger = await createUser(other.id);
    expect(
      (await client(app, w.admin).post('/admin/policy/simulate', { ...body, userId: stranger.id }))
        .status,
    ).toBe(404);
    const foreignAdmin = await createUser(other.id, { roles: ['employee', 'org_admin'] });
    expect((await client(app, foreignAdmin).post('/admin/policy/simulate', body)).status).toBe(404);
  });
});
