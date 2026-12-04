import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type AttributeSchema,
  CatalogLocationList,
  CatalogResource,
  CatalogResourceList,
  CatalogResourceTypeList,
} from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { addToGroup, createLocation, createResource, createType, grant } from './helpers/catalog';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';
import { as } from './helpers/http';

beforeEach(resetData);
afterAll(closeDb);
const { app } = buildTestApp();

const schema: AttributeSchema = [
  { key: 'floor', label: 'Floor', type: 'number', required: true },
  { key: 'has_screen', label: 'Screen', type: 'boolean', required: false },
  { key: 'wing', label: 'Wing', type: 'select', required: false, options: ['north', 'south'] },
];

async function world() {
  const org = await createOrg();
  const user = await createUser(org.id);
  const group = await addToGroup(org.id, user.id);
  const hq = await createLocation(org.id, 'HQ');
  const branch = await createLocation(org.id, 'Branch', 'Asia/Jerusalem');
  const room = await createType(org.id, { key: 'meeting_room', schema });
  const car = await createType(org.id, { key: 'car' });
  const laptop = await createType(org.id, { key: 'laptop', bookingMode: 'pooled' });
  const aurora = await createResource(org.id, room.id, {
    name: 'Aurora',
    locationId: hq.id,
    capacity: 6,
    attributes: { floor: 2, has_screen: true, wing: 'north' },
  });
  const cedar = await createResource(org.id, room.id, {
    name: 'Cedar',
    locationId: hq.id,
    capacity: 4,
    attributes: { floor: 3 },
  });
  const elm = await createResource(org.id, room.id, {
    name: 'Elm',
    locationId: branch.id,
    capacity: 8,
    attributes: { floor: 1, has_screen: true },
  });
  const sedan = await createResource(org.id, car.id, { name: 'Sedan', locationId: hq.id });
  const laptops = await createResource(org.id, laptop.id, {
    name: 'Laptops',
    locationId: branch.id,
    quantity: 10,
  });
  return {
    org,
    user,
    group,
    hq,
    branch,
    room,
    car,
    laptop,
    aurora,
    cedar,
    elm,
    sedan,
    laptops,
    api: as(app, user),
  };
}

const names = (body: unknown) => CatalogResourceList.parse(body).items.map((r) => r.name);

describe('employee catalog visibility (D19, D21)', () => {
  it('a user with no grants sees nothing, and a direct GET is 404', async () => {
    const w = await world();
    expect(names((await w.api.get('/resources')).body)).toEqual([]);
    expect(CatalogResourceTypeList.parse((await w.api.get('/resource-types')).body).items).toEqual(
      [],
    );
    expect(CatalogLocationList.parse((await w.api.get('/locations')).body).items).toEqual([]);
    expect((await w.api.get(`/resources/${w.aurora.id}`)).status).toBe(404);
  });

  it('a type grant shows that type only', async () => {
    const w = await world();
    await grant(w.org.id, w.group.id, { resourceTypeId: w.room.id });
    expect(names((await w.api.get('/resources')).body)).toEqual(['Aurora', 'Cedar', 'Elm']);
    expect((await w.api.get(`/resources/${w.sedan.id}`)).status).toBe(404);
    const types = CatalogResourceTypeList.parse((await w.api.get('/resource-types')).body).items;
    expect(types.map((t) => t.key)).toEqual(['meeting_room']);
  });

  it('a location grant shows everything at that location; a resource grant shows that resource', async () => {
    const w = await world();
    await grant(w.org.id, w.group.id, { locationId: w.branch.id });
    await grant(w.org.id, w.group.id, { resourceId: w.sedan.id });
    expect(names((await w.api.get('/resources')).body)).toEqual(['Elm', 'Laptops', 'Sedan']);
    const locs = CatalogLocationList.parse((await w.api.get('/locations')).body).items.map(
      (l) => l.name,
    );
    expect(locs).toEqual(['Branch', 'HQ']);
  });

  it('inactive resources are hidden', async () => {
    const w = await world();
    await grant(w.org.id, w.group.id, { resourceTypeId: w.room.id });
    await db.resource.update({ where: { id: w.cedar.id }, data: { status: 'inactive' } });
    expect(names((await w.api.get('/resources')).body)).toEqual(['Aurora', 'Elm']);
    expect((await w.api.get(`/resources/${w.cedar.id}`)).status).toBe(404);
  });

  it("grants of groups the user is not in don't count", async () => {
    const w = await world();
    const otherGroup = await db.group.create({ data: { orgId: w.org.id, name: 'Other' } });
    await grant(w.org.id, otherGroup.id, { resourceTypeId: w.room.id });
    expect(names((await w.api.get('/resources')).body)).toEqual([]);
  });

  it("another organisation's resources never appear, even with matching ids in grants", async () => {
    const w = await world();
    await grant(w.org.id, w.group.id, { resourceTypeId: w.room.id });
    const other = await createOrg();
    const t = await createType(other.id, { key: 'meeting_room' });
    const foreign = await createResource(other.id, t.id, { name: 'Foreign room' });
    expect(names((await w.api.get('/resources')).body)).not.toContain('Foreign room');
    expect((await w.api.get(`/resources/${foreign.id}`)).status).toBe(404);
  });
});

describe('filters', () => {
  async function granted() {
    const w = await world();
    await grant(w.org.id, w.group.id, { resourceTypeId: w.room.id });
    return w;
  }

  it('type, location, capacity and text search', async () => {
    const w = await granted();
    expect(names((await w.api.get(`/resources?locationId=${w.hq.id}`)).body)).toEqual([
      'Aurora',
      'Cedar',
    ]);
    expect(names((await w.api.get('/resources?minCapacity=6')).body)).toEqual(['Aurora', 'Elm']);
    expect(names((await w.api.get('/resources?q=AUR')).body)).toEqual(['Aurora']);
    expect(names((await w.api.get(`/resources?typeId=${w.car.id}`)).body)).toEqual([]);
  });

  it('attribute filters are typed by the resource type schema', async () => {
    const w = await granted();
    const t = `typeId=${w.room.id}`;
    expect(names((await w.api.get(`/resources?${t}&attr.floor=2`)).body)).toEqual(['Aurora']);
    expect(names((await w.api.get(`/resources?${t}&attr.has_screen=true`)).body)).toEqual([
      'Aurora',
      'Elm',
    ]);
    expect(names((await w.api.get(`/resources?${t}&attr.wing=north`)).body)).toEqual(['Aurora']);
    expect(
      names((await w.api.get(`/resources?${t}&attr.has_screen=true&attr.floor=1`)).body),
    ).toEqual(['Elm']);
    // A boolean left unset counts as false: Cedar has no has_screen key, Aurora/Elm are true.
    expect(names((await w.api.get(`/resources?${t}&attr.has_screen=false`)).body)).toEqual([
      'Cedar',
    ]);
    await db.resource.update({
      where: { id: w.elm.id },
      data: { attributes: { floor: 1, has_screen: false } },
    });
    expect(names((await w.api.get(`/resources?${t}&attr.has_screen=false`)).body)).toEqual([
      'Cedar',
      'Elm',
    ]);
  });

  it.each([
    ['attr without typeId', 'attr.floor=2'],
    ['non-numeric number', 'TYPE&attr.floor=two'],
    ['empty number', 'TYPE&attr.floor='],
    ['bad boolean', 'TYPE&attr.has_screen=yes'],
    ['unknown attribute', 'TYPE&attr.colour=red'],
    ['repeated attribute', 'TYPE&attr.floor=1&attr.floor=2'],
    ['bad capacity', 'minCapacity=-1'],
    ['bad type id', 'typeId=nope'],
  ])('400 on %s', async (_n, qs) => {
    const w = await granted();
    const res = await w.api.get(`/resources?${qs.replace('TYPE', `typeId=${w.room.id}`)}`);
    expect(res.status).toBe(400);
  });
});

describe('resource detail', () => {
  it('shows price in org currency and the effective time zone', async () => {
    const w = await world();
    await grant(w.org.id, w.group.id, { locationId: w.branch.id });
    await db.resource.update({
      where: { id: w.elm.id },
      data: { priceModel: 'per_hour', unitPriceMinor: 1500n },
    });
    const r = CatalogResource.parse((await w.api.get(`/resources/${w.elm.id}`)).body);
    expect(r.price).toEqual({ amountMinor: 1500, currency: 'EUR' });
    expect(r.timezone).toBe('Asia/Jerusalem');
    expect(r.location?.name).toBe('Branch');
    expect((await w.api.get(`/resources/${randomUUID()}`)).status).toBe(404);
  });
});
