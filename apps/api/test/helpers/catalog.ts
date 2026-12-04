import type { AttributeSchema } from '@wb/shared';
import { db } from './db';

export async function createLocation(orgId: string, name = 'HQ', timezone = 'Europe/London') {
  return db.location.create({ data: { orgId, name, timezone } });
}

export async function createType(
  orgId: string,
  opts: {
    key?: string;
    bookingMode?: 'exclusive' | 'pooled' | 'order';
    schema?: AttributeSchema;
  } = {},
) {
  return db.resourceType.create({
    data: {
      orgId,
      key: opts.key ?? 'meeting_room',
      name: opts.key ?? 'Meeting room',
      bookingMode: opts.bookingMode ?? 'exclusive',
      attributeSchema: opts.schema ?? [],
    },
  });
}

export async function createResource(
  orgId: string,
  typeId: string,
  opts: {
    name?: string;
    locationId?: string | null;
    capacity?: number | null;
    attributes?: Record<string, string | number | boolean>;
    status?: 'active' | 'inactive';
    quantity?: number;
  } = {},
) {
  return db.resource.create({
    data: {
      orgId,
      resourceTypeId: typeId,
      locationId: opts.locationId ?? null,
      name: opts.name ?? `Res ${Math.random().toString(36).slice(2, 8)}`,
      capacity: opts.capacity ?? null,
      attributes: opts.attributes ?? {},
      status: opts.status ?? 'active',
      quantity: opts.quantity ?? 1,
    },
  });
}

export async function addToGroup(orgId: string, userId: string, name = 'Team') {
  const group = await db.group.create({ data: { orgId, name } });
  await db.groupMember.create({ data: { orgId, groupId: group.id, userId } });
  return group;
}

export async function grant(
  orgId: string,
  groupId: string,
  scope: { resourceTypeId?: string; locationId?: string; resourceId?: string },
) {
  return db.accessGrant.create({ data: { orgId, groupId, ...scope } });
}
