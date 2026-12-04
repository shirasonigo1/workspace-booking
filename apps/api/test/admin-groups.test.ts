import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminGroup, AdminGroupList, ErrorEnvelope } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { createType, grant } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';
import { as } from './helpers/http';

beforeEach(resetData);
afterAll(closeDb);
const { app } = buildTestApp();

async function setup() {
  const org = await createOrg();
  const admin = await createUser(org.id, { roles: ['employee', 'org_admin'] });
  return { org, admin, api: as(app, admin) };
}

describe('groups', () => {
  it('create, rename, list; duplicate name → 409', async () => {
    const { api } = await setup();
    const created = AdminGroup.parse((await api.post('/admin/groups', { name: 'Sales' })).body);
    expect((await api.post('/admin/groups', { name: 'Sales' })).status).toBe(409);
    const renamed = await api.patch(`/admin/groups/${created.id}`, {
      name: 'Sales EMEA',
      description: 'x',
    });
    expect(AdminGroup.parse(renamed.body)).toMatchObject({ name: 'Sales EMEA', description: 'x' });
    expect(
      AdminGroupList.parse((await api.get('/admin/groups')).body).items.map((g) => g.name),
    ).toEqual(['Sales EMEA']);
  });

  it('set members replaces the set and clears primary group for people removed', async () => {
    const { org, api } = await setup();
    const g = AdminGroup.parse((await api.post('/admin/groups', { name: 'G' })).body);
    const a = await createUser(org.id);
    const b = await createUser(org.id);
    await api.put(`/admin/groups/${g.id}/members`, { userIds: [a.id, b.id] });
    await db.user.update({ where: { id: a.id }, data: { primaryGroupId: g.id } });

    const res = await api.put(`/admin/groups/${g.id}/members`, { userIds: [b.id] });
    expect(AdminGroup.parse(res.body).memberIds).toEqual([b.id]);
    expect((await db.user.findUniqueOrThrow({ where: { id: a.id } })).primaryGroupId).toBeNull();
  });

  it('set members refuses users from another organisation and unknown ids (400), changing nothing', async () => {
    const { org, api } = await setup();
    const g = AdminGroup.parse((await api.post('/admin/groups', { name: 'G' })).body);
    const mine = await createUser(org.id);
    const foreign = await createUser((await createOrg()).id);
    for (const ids of [[mine.id, foreign.id], [randomUUID()]]) {
      expect((await api.put(`/admin/groups/${g.id}/members`, { userIds: ids })).status).toBe(400);
    }
    expect(await db.groupMember.count({ where: { groupId: g.id } })).toBe(0);
  });

  it('delete removes memberships and grants and clears primary group', async () => {
    const { org, api } = await setup();
    const g = AdminGroup.parse((await api.post('/admin/groups', { name: 'G' })).body);
    const u = await createUser(org.id);
    await api.put(`/admin/groups/${g.id}/members`, { userIds: [u.id] });
    await db.user.update({ where: { id: u.id }, data: { primaryGroupId: g.id } });
    const type = await createType(org.id);
    await grant(org.id, g.id, { resourceTypeId: type.id });

    expect((await api.del(`/admin/groups/${g.id}`)).status).toBe(204);
    expect(await db.groupMember.count({ where: { groupId: g.id } })).toBe(0);
    expect(await db.accessGrant.count({ where: { groupId: g.id } })).toBe(0);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).primaryGroupId).toBeNull();
    expect((await api.del(`/admin/groups/${g.id}`)).status).toBe(404);
  });

  it("another organisation's group → 404 on every write", async () => {
    const { api } = await setup();
    const other = await createOrg();
    const foreign = await db.group.create({ data: { orgId: other.id, name: 'F' } });
    expect((await api.patch(`/admin/groups/${foreign.id}`, { name: 'x' })).status).toBe(404);
    expect((await api.put(`/admin/groups/${foreign.id}/members`, { userIds: [] })).status).toBe(
      404,
    );
    expect((await api.del(`/admin/groups/${foreign.id}`)).status).toBe(404);
    expect(await db.group.count({ where: { id: foreign.id, name: 'F' } })).toBe(1);
  });

  it('resource admins can read groups (to grant access) but not change them', async () => {
    const org = await createOrg();
    const ra = await createUser(org.id, { roles: ['employee', 'resource_admin'] });
    const api = as(app, ra);
    expect((await api.get('/admin/groups')).status).toBe(200);
    const res = await api.post('/admin/groups', { name: 'X' });
    expect(res.status).toBe(403);
    expect(ErrorEnvelope.parse(res.body).error.code).toBe('FORBIDDEN');
  });
});
