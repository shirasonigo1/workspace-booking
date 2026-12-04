import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminUser, AdminUserList, ErrorEnvelope } from '@wb/shared';
import type { EmailMessage, EmailSender } from '../src/platform/email';
import { createApp } from '../src/http/app';
import { createLogger } from '../src/platform/logger';
import { signToken, testVerifier } from './helpers/auth';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';
import { as } from './helpers/http';
import request from 'supertest';

beforeEach(resetData);
afterAll(closeDb);

const sent: EmailMessage[] = [];
const email: EmailSender = { send: async (m) => void sent.push(m) };
const app = createApp({ db, verifier: testVerifier, logger: createLogger('silent'), email });
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;

async function setup() {
  const org = await createOrg();
  const admin = await createUser(org.id, { roles: ['employee', 'org_admin'] });
  const team = await db.group.create({ data: { orgId: org.id, name: 'Team' } });
  return { org, admin, team, api: as(app, admin) };
}

describe('invite user', () => {
  it('creates an invited user with roles and groups, audits it and sends the mock email', async () => {
    const { org, team, api } = await setup();
    sent.length = 0;
    const res = await api.post('/admin/users', {
      email: 'New.Person@example.com',
      displayName: 'New Person',
      roles: ['employee'],
      groupIds: [team.id],
      primaryGroupId: team.id,
    });
    expect(res.status).toBe(201);
    const user = AdminUser.parse(res.body);
    expect(user).toMatchObject({
      status: 'invited',
      roles: ['employee'],
      groupIds: [team.id],
      primaryGroupId: team.id,
    });
    expect(sent.map((m) => m.to)).toEqual(['New.Person@example.com']);
    const audit = await db.auditLog.findMany({ where: { orgId: org.id, action: 'user.invited' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.entityId).toBe(user.id);

    // The invite can then sign in by email (case-insensitive) and is linked.
    const me = await request(app)
      .get('/api/v1/me')
      .set(
        'authorization',
        `Bearer ${await signToken({ sub: randomUUID(), email: 'new.person@example.com' })}`,
      );
    expect(me.status).toBe(200);
  });

  it('refuses a duplicate email (case-insensitive) with 409 ALREADY_EXISTS', async () => {
    const { org, api } = await setup();
    await createUser(org.id, { email: 'dup@example.com' });
    const res = await api.post('/admin/users', {
      email: 'DUP@example.com',
      displayName: 'X',
      roles: ['employee'],
    });
    expect(res.status).toBe(409);
    expect(code(res.body)).toBe('ALREADY_EXISTS');
  });

  it.each([
    ['no roles', { roles: [] }],
    ['unknown role', { roles: ['approver'] }],
    ['bad email', { email: 'not-an-email' }],
    ['blank name', { displayName: '   ' }],
  ])('400 on %s', async (_n, override) => {
    const { api } = await setup();
    const res = await api.post('/admin/users', {
      email: 'a@example.com',
      displayName: 'A',
      roles: ['employee'],
      ...override,
    });
    expect(res.status).toBe(400);
  });

  it('400 when a group is unknown or belongs to another organisation', async () => {
    const { api } = await setup();
    const other = await createOrg();
    const foreign = await db.group.create({ data: { orgId: other.id, name: 'Foreign' } });
    for (const groupIds of [[randomUUID()], [foreign.id]]) {
      const res = await api.post('/admin/users', {
        email: `${randomUUID()}@example.com`,
        displayName: 'A',
        roles: ['employee'],
        groupIds,
      });
      expect(res.status).toBe(400);
    }
    expect(await db.user.count({ where: { orgId: other.id } })).toBe(0);
  });

  it('400 when the primary group is not one of the groups', async () => {
    const { team, api } = await setup();
    const res = await api.post('/admin/users', {
      email: 'p@example.com',
      displayName: 'P',
      roles: ['employee'],
      groupIds: [],
      primaryGroupId: team.id,
    });
    expect(res.status).toBe(400);
  });
});

describe('update user', () => {
  it('changes roles and groups; leaving the primary group clears it', async () => {
    const { org, team, api } = await setup();
    const other = await db.group.create({ data: { orgId: org.id, name: 'Other' } });
    const u = await createUser(org.id);
    await db.groupMember.create({ data: { orgId: org.id, groupId: team.id, userId: u.id } });
    await db.user.update({ where: { id: u.id }, data: { primaryGroupId: team.id } });

    const res = await api.patch(`/admin/users/${u.id}`, {
      roles: ['employee', 'resource_admin'],
      groupIds: [other.id],
    });
    expect(res.status).toBe(200);
    expect(AdminUser.parse(res.body)).toMatchObject({
      roles: ['employee', 'resource_admin'],
      groupIds: [other.id],
      primaryGroupId: null,
    });
  });

  it('the last active org admin cannot be demoted or deactivated', async () => {
    const { admin, api } = await setup();
    for (const body of [{ roles: ['employee'] }, { status: 'deactivated' }]) {
      const res = await api.patch(`/admin/users/${admin.id}`, body);
      expect(res.status).toBe(409);
      expect(code(res.body)).toBe('INVALID_STATE');
    }
  });

  it('two admins demoting each other at the same time: exactly one succeeds', async () => {
    const { org, admin } = await setup();
    const admin2 = await createUser(org.id, { roles: ['employee', 'org_admin'] });
    const [a, b] = await Promise.all([
      as(app, admin).patch(`/admin/users/${admin2.id}`, { roles: ['employee'] }),
      as(app, admin2).patch(`/admin/users/${admin.id}`, { roles: ['employee'] }),
    ]);
    const statuses = [a.status, b.status].sort();
    // The loser either hits the last-admin rule (409) or is no longer an admin when it runs (403).
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const admins = await db.userRole.count({ where: { orgId: org.id, role: 'org_admin' } });
    expect(admins).toBe(1);
  });

  it('deactivating blocks sign-in; reactivating a never-signed-in user returns them to invited', async () => {
    const { org, api } = await setup();
    const linked = await createUser(org.id);
    await api.patch(`/admin/users/${linked.id}`, { status: 'deactivated' });
    const blocked = await as(app, linked).get('/me');
    expect(blocked.status).toBe(403);
    const back = await api.patch(`/admin/users/${linked.id}`, { status: 'active' });
    expect(AdminUser.parse(back.body).status).toBe('active');

    const invited = await createUser(org.id, { status: 'invited' });
    await api.patch(`/admin/users/${invited.id}`, { status: 'deactivated' });
    const re = await api.patch(`/admin/users/${invited.id}`, { status: 'active' });
    expect(AdminUser.parse(re.body).status).toBe('invited');
  });

  it("another organisation's user → 404, and nothing changes", async () => {
    const { api } = await setup();
    const other = await createOrg();
    const foreign = await createUser(other.id, { roles: ['employee', 'org_admin'] });
    const res = await api.patch(`/admin/users/${foreign.id}`, { displayName: 'Hacked' });
    expect(res.status).toBe(404);
    expect((await db.user.findUniqueOrThrow({ where: { id: foreign.id } })).displayName).toBe(
      'Test User',
    );
  });

  it('malformed id → 404; empty body → 400', async () => {
    const { admin, api } = await setup();
    expect((await api.patch('/admin/users/not-a-uuid', { displayName: 'x' })).status).toBe(404);
    expect((await api.patch(`/admin/users/${admin.id}`, {})).status).toBe(400);
  });
});

describe('roles', () => {
  it.each([['employee'], ['resource_admin']] as const)(
    '%s cannot list, invite or update users',
    async (role) => {
      const org = await createOrg();
      const user = await createUser(org.id, { roles: [role] });
      const api = as(app, user);
      expect((await api.get('/admin/users')).status).toBe(403);
      expect(
        (
          await api.post('/admin/users', {
            email: 'x@example.com',
            displayName: 'X',
            roles: ['employee'],
          })
        ).status,
      ).toBe(403);
      expect((await api.patch(`/admin/users/${user.id}`, { roles: ['org_admin'] })).status).toBe(
        403,
      );
    },
  );

  it('list returns only own organisation', async () => {
    const { org, admin, api } = await setup();
    await createUser((await createOrg()).id);
    const u = await createUser(org.id);
    const ids = AdminUserList.parse((await api.get('/admin/users')).body)
      .items.map((x) => x.id)
      .sort();
    expect(ids).toEqual([admin.id, u.id].sort());
  });
});
