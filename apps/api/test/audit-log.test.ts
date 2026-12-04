import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogPage } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { bookingWorld, client } from './helpers/booking';
import { closeDb, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const { app } = buildTestApp();

describe('audit log (T3.9)', () => {
  it('org admins page through their own organisation, with filters', async () => {
    const w = await bookingWorld();
    const api = client(app, w.admin);
    for (const name of ['a', 'b', 'c'])
      await api.post('/admin/approval-rules', {
        name,
        scope: { kind: 'organization', id: null },
        trigger: 'always',
      });
    const p1 = AuditLogPage.parse(
      (await api.get('/admin/audit-log?limit=2&action=approval_rule.created')).body,
    );
    expect(p1.items).toHaveLength(2);
    expect(p1.items[0]!.actor).toEqual({ id: w.admin.id, displayName: w.admin.displayName });
    const p2 = AuditLogPage.parse(
      (
        await api.get(
          `/admin/audit-log?limit=2&action=approval_rule.created&cursor=${p1.nextCursor}`,
        )
      ).body,
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    const byEntity = AuditLogPage.parse(
      (await api.get(`/admin/audit-log?entityId=${p2.items[0]!.entityId}`)).body,
    );
    expect(byEntity.items).toHaveLength(1);
    expect(
      (await api.get('/admin/audit-log?from=2030-01-02T00:00:00Z&to=2030-01-01T00:00:00Z')).status,
    ).toBe(400);
    expect((await client(app, w.user).get('/admin/audit-log')).status).toBe(403);
    const other = await createOrg();
    const foreign = await createUser(other.id, { roles: ['employee', 'org_admin'] });
    expect(
      AuditLogPage.parse((await client(app, foreign).get('/admin/audit-log')).body).items,
    ).toEqual([]);
  });
});
