import type { DbClient } from '../../platform/db';
import { Prisma } from '../../generated/prisma/client';
import type { BookableScope } from '../policy';

export function catalogRepository(db: DbClient) {
  return {
    getOrg(orgId: string) {
      return db.organization.findUniqueOrThrow({ where: { id: orgId } });
    },

    // ---- locations ----
    listLocations(orgId: string) {
      return db.location.findMany({ where: { orgId }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    },
    findLocation(orgId: string, id: string) {
      return db.location.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    createLocation(orgId: string, data: { name: string; address: string; timezone: string }) {
      return db.location.create({ data: { orgId, ...data } });
    },
    updateLocation(
      orgId: string,
      id: string,
      data: { name?: string; address?: string; timezone?: string },
    ) {
      return db.location.update({ where: { orgId_id: { orgId, id } }, data });
    },

    // ---- resource types ----
    listTypes(orgId: string) {
      return db.resourceType.findMany({
        where: { orgId },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        include: { _count: { select: { resources: true } } },
      });
    },
    findType(orgId: string, id: string) {
      return db.resourceType.findUnique({
        where: { orgId_id: { orgId, id } },
        include: { _count: { select: { resources: true } } },
      });
    },
    /** Locks the type row so a schema change and a resource write can't interleave. */
    async lockType(orgId: string, id: string) {
      await db.$queryRaw`SELECT id FROM resource_types WHERE org_id = ${orgId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    },
    createType(orgId: string, data: Omit<Prisma.ResourceTypeUncheckedCreateInput, 'orgId'>) {
      return db.resourceType.create({
        data: { orgId, ...data },
        include: { _count: { select: { resources: true } } },
      });
    },
    updateType(orgId: string, id: string, data: Prisma.ResourceTypeUpdateInput) {
      return db.resourceType.update({
        where: { orgId_id: { orgId, id } },
        data,
        include: { _count: { select: { resources: true } } },
      });
    },
    resourcesOfType(orgId: string, resourceTypeId: string) {
      return db.resource.findMany({
        where: { orgId, resourceTypeId },
        select: { id: true, name: true, attributes: true, quantity: true },
      });
    },

    // ---- resources (admin) ----
    listResources(orgId: string, filter: { resourceTypeId?: string; locationId?: string }) {
      return db.resource.findMany({
        where: { orgId, ...filter },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    },
    findResource(orgId: string, id: string) {
      return db.resource.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    createResource(orgId: string, data: Omit<Prisma.ResourceUncheckedCreateInput, 'orgId'>) {
      return db.resource.create({ data: { orgId, ...data } });
    },
    updateResource(orgId: string, id: string, data: Prisma.ResourceUncheckedUpdateInput) {
      return db.resource.update({ where: { orgId_id: { orgId, id } }, data });
    },

    // ---- employee catalog (only what the scope allows) ----
    bookableResources(
      orgId: string,
      scope: BookableScope,
      filter: {
        id?: string;
        ids?: string[];
        resourceTypeId?: string;
        locationId?: string;
        minCapacity?: number;
        q?: string;
        attributes?: { key: string; value: string | number | boolean }[];
        limit?: number;
      },
    ) {
      const and: Prisma.ResourceWhereInput[] = [
        // Access (D19): any grant on the resource, its type or its location.
        {
          OR: [
            { id: { in: scope.resourceIds } },
            { resourceTypeId: { in: scope.resourceTypeIds } },
            { locationId: { in: scope.locationIds } },
          ],
        },
      ];
      if (filter.q) {
        and.push({
          OR: [
            { name: { contains: filter.q, mode: 'insensitive' } },
            { description: { contains: filter.q, mode: 'insensitive' } },
          ],
        });
      }
      for (const a of filter.attributes ?? []) {
        if (a.value === false) {
          // An unset boolean means "no" (the admin form leaves unchecked boxes out). Both NOT and
          // a missing path would hit SQL NULL logic, so match "stored false OR key absent" explicitly.
          and.push({
            OR: [
              { attributes: { path: [a.key], equals: false } },
              { NOT: { attributes: { path: [a.key], not: Prisma.AnyNull } } },
            ],
          });
        } else {
          and.push({ attributes: { path: [a.key], equals: a.value } });
        }
      }
      return db.resource.findMany({
        where: {
          orgId,
          status: 'active',
          AND: and,
          ...(filter.id && { id: filter.id }),
          ...(filter.ids && { id: { in: filter.ids } }),
          ...(filter.resourceTypeId && { resourceTypeId: filter.resourceTypeId }),
          ...(filter.locationId && { locationId: filter.locationId }),
          ...(filter.minCapacity !== undefined && { capacity: { gte: filter.minCapacity } }),
        },
        include: { type: true, location: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: filter.limit,
      });
    },
  };
}

export type CatalogRepository = ReturnType<typeof catalogRepository>;
