import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminUserList, MeResponse } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { signToken } from './helpers/auth';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

const { app } = buildTestApp();
const asUser = async (user: { authSubject: string | null }) =>
  `Bearer ${await signToken({ sub: user.authSubject! })}`;

describe('role checks', () => {
  it.each([['employee'], ['resource_admin']] as const)(
    'GET /admin/users as %s → 403',
    async (role) => {
      const org = await createOrg();
      const user = await createUser(org.id, { roles: [role] });
      const res = await request(app)
        .get('/api/v1/admin/users')
        .set('authorization', await asUser(user));
      expect(res.status).toBe(403);
    },
  );

  it('GET /admin/users as org_admin → 200', async () => {
    const org = await createOrg();
    const admin = await createUser(org.id, { roles: ['employee', 'org_admin'] });
    const res = await request(app)
      .get('/api/v1/admin/users')
      .set('authorization', await asUser(admin));
    expect(res.status).toBe(200);
    expect(AdminUserList.parse(res.body).items.map((u) => u.id)).toEqual([admin.id]);
  });
});

describe('tenant isolation', () => {
  it("an admin sees only their own organisation's users", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const adminA = await createUser(a.id, { roles: ['org_admin'] });
    const userA = await createUser(a.id);
    await createUser(b.id, { roles: ['org_admin'] });
    await createUser(b.id);

    const res = await request(app)
      .get('/api/v1/admin/users')
      .set('authorization', await asUser(adminA));
    const ids = AdminUserList.parse(res.body)
      .items.map((u) => u.id)
      .sort();
    expect(ids).toEqual([adminA.id, userA.id].sort());
  });

  it("/me returns only the caller's own organisation and groups", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const user = await createUser(a.id);
    const groupA = await db.group.create({ data: { orgId: a.id, name: 'Team A' } });
    await db.group.create({ data: { orgId: b.id, name: 'Team B' } });
    await db.groupMember.create({ data: { orgId: a.id, groupId: groupA.id, userId: user.id } });

    const res = await request(app)
      .get('/api/v1/me')
      .set('authorization', await asUser(user));
    const body = MeResponse.parse(res.body);
    expect(body.organization.id).toBe(a.id);
    expect(body.groups).toEqual([{ id: groupA.id, name: 'Team A' }]);
  });
});
