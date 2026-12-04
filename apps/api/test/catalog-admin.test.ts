import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminResource, ErrorEnvelope, Location, ResourceType } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { createLocation, createResource, createType } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';
import { as } from './helpers/http';

beforeEach(resetData);
afterAll(closeDb);
const { app } = buildTestApp();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;

const roomSchema = [
  { key: 'floor', label: 'Floor', type: 'number', required: true },
  { key: 'has_screen', label: 'Screen', type: 'boolean', required: false },
] as const;

async function setup(role: 'resource_admin' | 'org_admin' = 'resource_admin') {
  const org = await createOrg();
  const user = await createUser(org.id, { roles: ['employee', role] });
  return { org, user, api: as(app, user) };
}

describe('locations', () => {
  it('create and update; unknown time zone → 400; duplicate name → 409', async () => {
    const { api } = await setup();
    const loc = Location.parse(
      (await api.post('/admin/locations', { name: 'HQ', timezone: 'Europe/Paris' })).body,
    );
    expect(
      (await api.post('/admin/locations', { name: 'HQ', timezone: 'Europe/Paris' })).status,
    ).toBe(409);
    expect(
      (await api.post('/admin/locations', { name: 'B', timezone: 'Mars/Olympus' })).status,
    ).toBe(400);
    const upd = await api.patch(`/admin/locations/${loc.id}`, { address: '1 Main St' });
    expect(Location.parse(upd.body).address).toBe('1 Main St');
  });
});

describe('resource types', () => {
  it('creates a type with an attribute schema; bad schema → 400; duplicate key → 409', async () => {
    const { api } = await setup();
    const res = await api.post('/admin/resource-types', {
      key: 'meeting_room',
      name: 'Room',
      bookingMode: 'exclusive',
      attributeSchema: roomSchema,
    });
    expect(res.status).toBe(201);
    expect(ResourceType.parse(res.body).attributeSchema).toHaveLength(2);
    expect(
      (
        await api.post('/admin/resource-types', {
          key: 'meeting_room',
          name: 'R2',
          bookingMode: 'pooled',
        })
      ).status,
    ).toBe(409);
    const bad = await api.post('/admin/resource-types', {
      key: 'car',
      name: 'Car',
      bookingMode: 'exclusive',
      attributeSchema: [{ key: 'fuel', label: 'Fuel', type: 'select', required: true }],
    });
    expect(bad.status).toBe(400);
  });

  it('booking mode is immutable once the type has resources (409), free to change before', async () => {
    const { org, api } = await setup();
    const t = await createType(org.id);
    expect(
      (await api.patch(`/admin/resource-types/${t.id}`, { bookingMode: 'pooled' })).status,
    ).toBe(200);
    await createResource(org.id, t.id);
    const res = await api.patch(`/admin/resource-types/${t.id}`, { bookingMode: 'exclusive' });
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('INVALID_STATE');
  });

  it('a schema change that would break existing resources → 409 listing them; a compatible change works', async () => {
    const { org, api } = await setup();
    const t = await createType(org.id, { schema: [...roomSchema] });
    const r = await createResource(org.id, t.id, { name: 'Aurora', attributes: { floor: 2 } });

    const breaking = await api.patch(`/admin/resource-types/${t.id}`, {
      attributeSchema: [
        ...roomSchema,
        { key: 'wing', label: 'Wing', type: 'text', required: true },
      ],
    });
    expect(breaking.status).toBe(409);
    expect(JSON.stringify(err(breaking.body).details)).toContain(r.id);

    const removesUsedField = await api.patch(`/admin/resource-types/${t.id}`, {
      attributeSchema: [roomSchema[1]],
    });
    expect(removesUsedField.status).toBe(409);

    const compatible = await api.patch(`/admin/resource-types/${t.id}`, {
      attributeSchema: [
        ...roomSchema,
        { key: 'wing', label: 'Wing', type: 'text', required: false },
      ],
    });
    expect(compatible.status).toBe(200);
  });
});

describe('resources', () => {
  async function withType(bookingMode: 'exclusive' | 'pooled' = 'exclusive') {
    const s = await setup();
    const type = await createType(s.org.id, {
      bookingMode,
      key: bookingMode === 'pooled' ? 'laptop' : 'meeting_room',
      schema: [...roomSchema],
    });
    const loc = await createLocation(s.org.id);
    return { ...s, type, loc };
  }

  it('creates a valid resource and audits it', async () => {
    const { org, api, type, loc } = await withType();
    const res = await api.post('/admin/resources', {
      resourceTypeId: type.id,
      locationId: loc.id,
      name: 'Aurora',
      capacity: 6,
      attributes: { floor: 2, has_screen: true },
    });
    expect(res.status).toBe(201);
    const r = AdminResource.parse(res.body);
    expect(r).toMatchObject({
      name: 'Aurora',
      quantity: 1,
      priceModel: 'free',
      unitPriceMinor: 0,
      status: 'active',
    });
    expect(
      await db.auditLog.count({
        where: { orgId: org.id, action: 'resource.created', entityId: r.id },
      }),
    ).toBe(1);
  });

  it.each([
    ['missing required attribute', { attributes: {} }],
    ['wrong attribute type', { attributes: { floor: 'two' } }],
    ['unknown attribute', { attributes: { floor: 1, colour: 'red' } }],
    ['quantity > 1 on an exclusive type', { attributes: { floor: 1 }, quantity: 3 }],
    [
      'price on a free resource',
      { attributes: { floor: 1 }, priceModel: 'free', unitPriceMinor: 100 },
    ],
    [
      'priced model with no price',
      { attributes: { floor: 1 }, priceModel: 'per_hour', unitPriceMinor: 0 },
    ],
    ['negative price', { attributes: { floor: 1 }, priceModel: 'per_hour', unitPriceMinor: -1 }],
    ['fractional price', { attributes: { floor: 1 }, priceModel: 'per_hour', unitPriceMinor: 1.5 }],
    ['zero capacity', { attributes: { floor: 1 }, capacity: 0 }],
  ])('400 on %s, and nothing is created', async (_n, override) => {
    const { org, api, type } = await withType();
    const res = await api.post('/admin/resources', {
      resourceTypeId: type.id,
      name: 'X',
      ...override,
    });
    expect(res.status).toBe(400);
    expect(await db.resource.count({ where: { orgId: org.id } })).toBe(0);
  });

  it('pooled types accept a quantity', async () => {
    const { api, type } = await withType('pooled');
    const res = await api.post('/admin/resources', {
      resourceTypeId: type.id,
      name: 'Laptops',
      quantity: 10,
      attributes: { floor: 1 },
    });
    expect(res.status).toBe(201);
    expect(AdminResource.parse(res.body).quantity).toBe(10);
  });

  it('a type or location from another organisation → 400, nothing created', async () => {
    const { org, api, type } = await withType();
    const other = await createOrg();
    const foreignType = await createType(other.id, { schema: [...roomSchema] });
    const foreignLoc = await createLocation(other.id);
    expect(
      (
        await api.post('/admin/resources', {
          resourceTypeId: foreignType.id,
          name: 'X',
          attributes: { floor: 1 },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.post('/admin/resources', {
          resourceTypeId: type.id,
          locationId: foreignLoc.id,
          name: 'X',
          attributes: { floor: 1 },
        })
      ).status,
    ).toBe(400);
    expect(await db.resource.count({ where: { orgId: { in: [org.id, other.id] } } })).toBe(0);
  });

  it('update validates the merged result; deactivate sets inactive', async () => {
    const { org, api, type } = await withType();
    const r = await createResource(org.id, type.id, { attributes: { floor: 1 } });
    expect((await api.patch(`/admin/resources/${r.id}`, { attributes: {} })).status).toBe(400);
    expect(
      (
        await api.patch(`/admin/resources/${r.id}`, {
          priceModel: 'per_hour',
          unitPriceMinor: 1500,
        })
      ).status,
    ).toBe(200);
    const off = await api.post(`/admin/resources/${r.id}/deactivate`);
    expect(AdminResource.parse(off.body).status).toBe('inactive');
  });

  it("another organisation's resource → 404", async () => {
    const { api } = await withType();
    const other = await createOrg();
    const t = await createType(other.id);
    const foreign = await createResource(other.id, t.id);
    expect((await api.patch(`/admin/resources/${foreign.id}`, { name: 'x' })).status).toBe(404);
    expect((await api.post(`/admin/resources/${foreign.id}/deactivate`)).status).toBe(404);
  });
});

describe('roles', () => {
  it('org admins may manage the catalog too; employees may not', async () => {
    const { api } = await setup('org_admin');
    expect((await api.post('/admin/locations', { name: 'X', timezone: 'UTC' })).status).toBe(201);
    const org = await createOrg();
    const emp = as(app, await createUser(org.id, { roles: ['employee'] }));
    for (const res of [
      await emp.get('/admin/locations'),
      await emp.get('/admin/resource-types'),
      await emp.get('/admin/resources'),
      await emp.post('/admin/locations', { name: 'X', timezone: 'UTC' }),
      await emp.post('/admin/resource-types', { key: 'xx', name: 'X', bookingMode: 'order' }),
      await emp.post('/admin/resources', { resourceTypeId: randomUUID(), name: 'X' }),
    ]) {
      expect(res.status).toBe(403);
    }
  });
});
