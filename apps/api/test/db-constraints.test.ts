import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { testDatabaseUrls } from './helpers/env';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { appPool, closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);

describe('tenant integrity (ADR-0005)', () => {
  it('a group membership cannot join a user and a group from different organisations', async () => {
    const a = await createOrg();
    const b = await createOrg();
    const userA = await createUser(a.id);
    const groupB = await db.group.create({ data: { orgId: b.id, name: 'B' } });

    await expect(
      db.groupMember.create({ data: { orgId: a.id, groupId: groupB.id, userId: userA.id } }),
    ).rejects.toThrow();
    await expect(
      db.groupMember.create({ data: { orgId: b.id, groupId: groupB.id, userId: userA.id } }),
    ).rejects.toThrow();
  });

  it("a user's primary group must be in the user's organisation", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const user = await createUser(a.id);
    const groupB = await db.group.create({ data: { orgId: b.id, name: 'B' } });
    await expect(
      appPool.query('UPDATE users SET primary_group_id = $1 WHERE id = $2', [groupB.id, user.id]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('tenant keys are immutable', () => {
  it("changing a group's organisation is refused instead of cascading users into another org", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const group = await db.group.create({ data: { orgId: a.id, name: 'G' } });
    const user = await createUser(a.id);
    await db.user.update({ where: { id: user.id }, data: { primaryGroupId: group.id } });
    await db.groupMember.create({ data: { orgId: a.id, groupId: group.id, userId: user.id } });

    await expect(
      appPool.query('UPDATE groups SET org_id = $1 WHERE id = $2', [b.id, group.id]),
    ).rejects.toThrow(/foreign key/);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.orgId).toBe(a.id);
  });
});

describe('hand-written CHECK constraints', () => {
  it.each([
    ['currency not ISO', { currency: 'eur' }, 'organizations_currency_iso'],
    ['hold hours zero', { hold_hours: 0 }, 'organizations_hold_hours_positive'],
    ['bad slug', { slug: 'Not A Slug' }, 'organizations_slug_format'],
  ])('organizations: %s', async (_name, override, constraint) => {
    const row = {
      slug: `s-${randomUUID().slice(0, 8)}`,
      currency: 'EUR',
      hold_hours: 48,
      ...override,
    };
    await expect(
      appPool.query(
        `INSERT INTO organizations (id, name, slug, timezone, currency, hold_hours, updated_at)
         VALUES ($1, 'x', $2, 'UTC', $3, $4, now())`,
        [randomUUID(), row.slug, row.currency, row.hold_hours],
      ),
    ).rejects.toThrow(constraint);
  });

  it('an active user must have an auth subject', async () => {
    const org = await createOrg();
    await expect(createUser(org.id, { status: 'active', authSubject: null })).rejects.toThrow(
      /users_active_has_subject/,
    );
  });

  it('blank display names and group names are refused', async () => {
    const org = await createOrg();
    const user = await createUser(org.id);
    await expect(
      appPool.query(`UPDATE users SET display_name = '  ' WHERE id = $1`, [user.id]),
    ).rejects.toThrow(/users_display_name_not_blank/);
    await expect(db.group.create({ data: { orgId: org.id, name: ' ' } })).rejects.toThrow(
      /groups_name_not_blank/,
    );
  });

  it('emails are unique per organisation, case-insensitively', async () => {
    const org = await createOrg();
    await createUser(org.id, { email: 'Same@Example.com' });
    await expect(createUser(org.id, { email: 'same@example.com' })).rejects.toThrow();
  });
});

describe('runtime role (DATABASE.md §7)', () => {
  it.each([
    ['CREATE TABLE', 'CREATE TABLE should_not_exist (id int)'],
    ['DROP TABLE', 'DROP TABLE users'],
    ['ALTER TABLE', 'ALTER TABLE users ADD COLUMN x int'],
  ])('the app role cannot %s', async (_name, sql) => {
    await expect(appPool.query(sql)).rejects.toThrow(/permission denied|must be owner/);
  });
});

describe('catalog constraints (migration catalog_and_audit)', () => {
  async function base() {
    const org = await createOrg();
    const group = await db.group.create({ data: { orgId: org.id, name: 'G' } });
    const type = await db.resourceType.create({
      data: { orgId: org.id, key: 'room', name: 'Room', bookingMode: 'exclusive' },
    });
    const loc = await db.location.create({ data: { orgId: org.id, name: 'HQ', timezone: 'UTC' } });
    return { org, group, type, loc };
  }

  it('an access grant must target exactly one scope', async () => {
    const { org, group, type, loc } = await base();
    await expect(
      appPool.query('INSERT INTO access_grants (id, org_id, group_id) VALUES ($1, $2, $3)', [
        randomUUID(),
        org.id,
        group.id,
      ]),
    ).rejects.toThrow(/access_grants_one_scope/);
    await expect(
      appPool.query(
        'INSERT INTO access_grants (id, org_id, group_id, resource_type_id, location_id) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), org.id, group.id, type.id, loc.id],
      ),
    ).rejects.toThrow(/access_grants_one_scope/);
  });

  it('the same grant cannot exist twice', async () => {
    const { org, group, type } = await base();
    await db.accessGrant.create({
      data: { orgId: org.id, groupId: group.id, resourceTypeId: type.id },
    });
    await expect(
      db.accessGrant.create({
        data: { orgId: org.id, groupId: group.id, resourceTypeId: type.id },
      }),
    ).rejects.toThrow();
  });

  it.each([
    ['quantity 0', 'quantity = 0', 'resources_quantity_positive'],
    ['capacity 0', 'capacity = 0', 'resources_capacity_positive'],
    [
      'negative price',
      "price_model = 'per_hour', unit_price_minor = -1",
      'resources_price_non_negative',
    ],
    ['free with a price', 'unit_price_minor = 5', 'resources_free_has_no_price'],
    ['attributes not an object', "attributes = '[]'::jsonb", 'resources_attributes_is_object'],
    ['blank name', "name = ' '", 'resources_name_not_blank'],
  ])('resources: %s', async (_n, set, constraint) => {
    const { org, type } = await base();
    const r = await db.resource.create({
      data: { orgId: org.id, resourceTypeId: type.id, name: 'R' },
    });
    await expect(
      appPool.query(`UPDATE resources SET ${set} WHERE id = $1`, [r.id]),
    ).rejects.toThrow(constraint);
  });

  it('resource type key format and schema shape are enforced', async () => {
    const { type } = await base();
    await expect(
      appPool.query("UPDATE resource_types SET key = 'Bad Key' WHERE id = $1", [type.id]),
    ).rejects.toThrow(/resource_types_key_format/);
    await expect(
      appPool.query(`UPDATE resource_types SET attribute_schema = '{}'::jsonb WHERE id = $1`, [
        type.id,
      ]),
    ).rejects.toThrow(/resource_types_schema_is_array/);
  });

  it("a resource can't use another organisation's type or location", async () => {
    const a = await base();
    const b = await base();
    await expect(
      db.resource.create({ data: { orgId: a.org.id, resourceTypeId: b.type.id, name: 'X' } }),
    ).rejects.toThrow();
    await expect(
      db.resource.create({
        data: { orgId: a.org.id, resourceTypeId: a.type.id, locationId: b.loc.id, name: 'X' },
      }),
    ).rejects.toThrow();
  });
});

describe('audit log is append-only for the app role', () => {
  it('UPDATE and DELETE are refused; INSERT works', async () => {
    const org = await createOrg();
    const row = await db.auditLog.create({
      data: { orgId: org.id, actorKind: 'system', action: 'test', entityType: 'test' },
    });
    await expect(
      appPool.query("UPDATE audit_log SET action = 'x' WHERE id = $1", [row.id]),
    ).rejects.toThrow(/permission denied/);
    await expect(appPool.query('DELETE FROM audit_log WHERE id = $1', [row.id])).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('migrations match the Prisma schema', () => {
  it('prisma migrate diff finds no drift (hand-written SQL must be invisible to Prisma)', () => {
    // A drift here means the next `prisma migrate dev` would generate SQL that drops a hand-written rule.
    const result = spawnSync(
      'npx',
      [
        'prisma',
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      {
        cwd: path.resolve(import.meta.dirname, '..'),
        env: { ...process.env, MIGRATION_DATABASE_URL: testDatabaseUrls().owner },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    expect(result.stdout + result.stderr).toContain('No difference detected');
    expect(result.status).toBe(0);
  }, 60_000);
});
