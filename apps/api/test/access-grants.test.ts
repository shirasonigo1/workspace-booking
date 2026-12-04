import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AccessGrant, AccessGrantList } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { createLocation, createResource, createType } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';
import { as } from './helpers/http';

beforeEach(resetData);
afterAll(closeDb);
const { app } = buildTestApp();

async function setup() {
  const org = await createOrg();
  const ra = await createUser(org.id, { roles: ['employee', 'resource_admin'] });
  const group = await db.group.create({ data: { orgId: org.id, name: 'G' } });
  const type = await createType(org.id);
  const loc = await createLocation(org.id);
  const res = await createResource(org.id, type.id);
  return { org, group, type, loc, res, api: as(app, ra) };
}

describe('access grants', () => {
  it('creates one grant per scope kind, lists and deletes them', async () => {
    const s = await setup();
    for (const scope of [
      { kind: 'resource_type', id: s.type.id },
      { kind: 'location', id: s.loc.id },
      { kind: 'resource', id: s.res.id },
    ]) {
      const r = await s.api.post('/admin/access-grants', { groupId: s.group.id, scope });
      expect(r.status).toBe(201);
      expect(AccessGrant.parse(r.body).scope).toEqual(scope);
    }
    const list = AccessGrantList.parse((await s.api.get('/admin/access-grants')).body).items;
    expect(list).toHaveLength(3);
    expect((await s.api.del(`/admin/access-grants/${list[0]!.id}`)).status).toBe(204);
    expect((await s.api.del(`/admin/access-grants/${list[0]!.id}`)).status).toBe(404);
  });

  it('the same grant twice → 409', async () => {
    const s = await setup();
    const body = { groupId: s.group.id, scope: { kind: 'resource_type', id: s.type.id } };
    expect((await s.api.post('/admin/access-grants', body)).status).toBe(201);
    expect((await s.api.post('/admin/access-grants', body)).status).toBe(409);
  });

  it('a scope kind pointing at the wrong kind of id, an unknown id, or another org → 400', async () => {
    const s = await setup();
    const other = await createOrg();
    const foreignType = await createType(other.id);
    const foreignGroup = await db.group.create({ data: { orgId: other.id, name: 'F' } });
    for (const body of [
      { groupId: s.group.id, scope: { kind: 'location', id: s.type.id } },
      { groupId: s.group.id, scope: { kind: 'resource', id: randomUUID() } },
      { groupId: s.group.id, scope: { kind: 'resource_type', id: foreignType.id } },
      { groupId: foreignGroup.id, scope: { kind: 'resource_type', id: s.type.id } },
    ]) {
      expect((await s.api.post('/admin/access-grants', body)).status).toBe(400);
    }
    expect(await db.accessGrant.count()).toBe(0);
  });

  it('employees cannot manage grants', async () => {
    const s = await setup();
    const emp = as(app, await createUser(s.org.id));
    expect((await emp.get('/admin/access-grants')).status).toBe(403);
    expect(
      (
        await emp.post('/admin/access-grants', {
          groupId: s.group.id,
          scope: { kind: 'resource_type', id: s.type.id },
        })
      ).status,
    ).toBe(403);
  });
});
