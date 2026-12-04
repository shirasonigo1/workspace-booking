import { z } from 'zod';
import {
  type AdminResource,
  type AdminResourceList,
  AttributeSchema,
  AttributeValues,
  type CatalogLocation,
  type CatalogResource,
  type CatalogResourceList,
  type CatalogResourceType,
  CreateLocationRequest,
  CreateResourceRequest,
  CreateResourceTypeRequest,
  type Location,
  type LocationList,
  type ResourceType,
  type ResourceTypeList,
  UpdateLocationRequest,
  UpdateResourceRequest,
  UpdateResourceTypeRequest,
  validateAttributes,
} from '@wb/shared';
import type { RequestContext } from '../../platform/context';
import { type Db, isUniqueViolation } from '../../platform/db';
import { alreadyExists, invalidState, notFound, validationFailed } from '../../platform/errors';
import { recordAudit } from '../audit/service';
import { isEmptyScope, type PolicyService } from '../policy';
import { catalogRepository, type CatalogRepository } from './repository';

type TypeRow = NonNullable<Awaited<ReturnType<CatalogRepository['findType']>>>;
type ResourceRow = NonNullable<Awaited<ReturnType<CatalogRepository['findResource']>>>;
type LocationRow = NonNullable<Awaited<ReturnType<CatalogRepository['findLocation']>>>;
type BookableRow = Awaited<ReturnType<CatalogRepository['bookableResources']>>[number];

const toLocation = (l: LocationRow): Location => ({
  id: l.id,
  name: l.name,
  address: l.address,
  timezone: l.timezone,
});

const toType = (t: TypeRow): ResourceType => ({
  id: t.id,
  key: t.key,
  name: t.name,
  bookingMode: t.bookingMode,
  attributeSchema: AttributeSchema.parse(t.attributeSchema),
  resourceCount: t._count.resources,
});

const toAdminResource = (r: ResourceRow): AdminResource => ({
  id: r.id,
  resourceTypeId: r.resourceTypeId,
  locationId: r.locationId,
  name: r.name,
  description: r.description,
  attributes: AttributeValues.parse(r.attributes),
  capacity: r.capacity,
  quantity: r.quantity,
  timezone: r.timezone,
  status: r.status,
  priceModel: r.priceModel,
  unitPriceMinor: Number(r.unitPriceMinor),
});

/** Rules a resource must satisfy against its type (ADR-0006). Throws a 400 listing every problem. */
function assertResourceValid(
  type: { bookingMode: string; attributeSchema: unknown },
  r: {
    attributes: z.infer<typeof AttributeValues>;
    quantity: number;
    priceModel: string;
    unitPriceMinor: number;
  },
) {
  const issues = validateAttributes(AttributeSchema.parse(type.attributeSchema), r.attributes).map(
    (i) => ({
      path: ['attributes', i.key],
      message: i.message,
    }),
  );
  if (type.bookingMode !== 'pooled' && r.quantity !== 1) {
    issues.push({
      path: ['quantity'],
      message: 'Only pooled resources can have a quantity above 1',
    });
  }
  if (r.priceModel === 'free' && r.unitPriceMinor !== 0) {
    issues.push({ path: ['unitPriceMinor'], message: 'A free resource has no price' });
  }
  if (r.priceModel !== 'free' && r.unitPriceMinor === 0) {
    issues.push({ path: ['unitPriceMinor'], message: 'Set a price, or choose "free"' });
  }
  if (issues.length > 0) throw validationFailed('Resource is not valid for its type', issues);
}

const CatalogQuery = z.object({
  typeId: z.uuid().optional(),
  locationId: z.uuid().optional(),
  minCapacity: z.coerce.number().int().min(1).max(100_000).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export function catalogService(db: Db, policy: PolicyService) {
  const repo = catalogRepository(db);

  // ------------------------------------------------------------- locations
  async function listLocations(ctx: RequestContext): Promise<LocationList> {
    return { items: (await repo.listLocations(ctx.orgId)).map(toLocation) };
  }

  async function createLocation(ctx: RequestContext, body: unknown): Promise<Location> {
    const input = CreateLocationRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const loc = await catalogRepository(tx).createLocation(ctx.orgId, input);
        await recordAudit(tx, ctx, {
          action: 'location.created',
          entityType: 'location',
          entityId: loc.id,
        });
        return toLocation(loc);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A location with this name already exists');
      throw err;
    }
  }

  async function updateLocation(ctx: RequestContext, id: string, body: unknown): Promise<Location> {
    const input = UpdateLocationRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = catalogRepository(tx);
        if (!(await r.findLocation(ctx.orgId, id))) throw notFound('Location');
        const loc = await r.updateLocation(ctx.orgId, id, input);
        await recordAudit(tx, ctx, {
          action: 'location.updated',
          entityType: 'location',
          entityId: id,
        });
        return toLocation(loc);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A location with this name already exists');
      throw err;
    }
  }

  // -------------------------------------------------------- resource types
  async function listTypes(ctx: RequestContext): Promise<ResourceTypeList> {
    return { items: (await repo.listTypes(ctx.orgId)).map(toType) };
  }

  async function createType(ctx: RequestContext, body: unknown): Promise<ResourceType> {
    const input = CreateResourceTypeRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const t = await catalogRepository(tx).createType(ctx.orgId, input);
        await recordAudit(tx, ctx, {
          action: 'resource_type.created',
          entityType: 'resource_type',
          entityId: t.id,
        });
        return toType(t);
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw alreadyExists('A resource type with this key already exists');
      throw err;
    }
  }

  async function updateType(ctx: RequestContext, id: string, body: unknown): Promise<ResourceType> {
    const input = UpdateResourceTypeRequest.parse(body);
    return db.$transaction(async (tx) => {
      const r = catalogRepository(tx);
      await r.lockType(ctx.orgId, id);
      const current = await r.findType(ctx.orgId, id);
      if (!current) throw notFound('Resource type');
      const hasResources = current._count.resources > 0;

      if (input.bookingMode && input.bookingMode !== current.bookingMode && hasResources) {
        throw invalidState('The booking mode cannot change once the type has resources');
      }
      if (input.attributeSchema && hasResources) {
        // A schema change must keep every existing resource valid.
        const broken = (await r.resourcesOfType(ctx.orgId, id))
          .map((res) => ({
            id: res.id,
            name: res.name,
            issues: validateAttributes(
              input.attributeSchema!,
              AttributeValues.parse(res.attributes),
            ),
          }))
          .filter((x) => x.issues.length > 0);
        if (broken.length > 0) {
          throw invalidState('This change would make existing resources invalid', {
            resources: broken,
          });
        }
      }
      const t = await r.updateType(ctx.orgId, id, input);
      await recordAudit(tx, ctx, {
        action: 'resource_type.updated',
        entityType: 'resource_type',
        entityId: id,
        data: { changes: Object.keys(input) },
      });
      return toType(t);
    });
  }

  // ------------------------------------------------------------- resources
  async function listResources(ctx: RequestContext, query: unknown): Promise<AdminResourceList> {
    const q = z
      .object({ typeId: z.uuid().optional(), locationId: z.uuid().optional() })
      .parse(query);
    const rows = await repo.listResources(ctx.orgId, {
      resourceTypeId: q.typeId,
      locationId: q.locationId,
    });
    return { items: rows.map(toAdminResource) };
  }

  async function assertLocation(
    r: CatalogRepository,
    orgId: string,
    locationId: string | null | undefined,
  ) {
    if (locationId && !(await r.findLocation(orgId, locationId))) {
      throw validationFailed('Unknown location', [
        { path: ['locationId'], message: 'No such location' },
      ]);
    }
  }

  async function createResource(ctx: RequestContext, body: unknown): Promise<AdminResource> {
    const input = CreateResourceRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = catalogRepository(tx);
        await r.lockType(ctx.orgId, input.resourceTypeId);
        const type = await r.findType(ctx.orgId, input.resourceTypeId);
        if (!type)
          throw validationFailed('Unknown resource type', [
            { path: ['resourceTypeId'], message: 'No such type' },
          ]);
        await assertLocation(r, ctx.orgId, input.locationId);
        assertResourceValid(type, input);
        const res = await r.createResource(ctx.orgId, {
          ...input,
          unitPriceMinor: BigInt(input.unitPriceMinor),
        });
        await recordAudit(tx, ctx, {
          action: 'resource.created',
          entityType: 'resource',
          entityId: res.id,
        });
        return toAdminResource(res);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A resource with this name already exists');
      throw err;
    }
  }

  async function updateResource(
    ctx: RequestContext,
    id: string,
    body: unknown,
  ): Promise<AdminResource> {
    const input = UpdateResourceRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = catalogRepository(tx);
        const current = await r.findResource(ctx.orgId, id);
        if (!current) throw notFound('Resource');
        await r.lockType(ctx.orgId, current.resourceTypeId);
        const type = (await r.findType(ctx.orgId, current.resourceTypeId))!;
        await assertLocation(r, ctx.orgId, input.locationId);
        const merged = { ...toAdminResource(current), ...input };
        assertResourceValid(type, merged);
        const res = await r.updateResource(ctx.orgId, id, {
          ...input,
          ...(input.unitPriceMinor !== undefined && {
            unitPriceMinor: BigInt(input.unitPriceMinor),
          }),
        });
        await recordAudit(tx, ctx, {
          action: 'resource.updated',
          entityType: 'resource',
          entityId: id,
          data: { changes: Object.keys(input) },
        });
        return toAdminResource(res);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A resource with this name already exists');
      throw err;
    }
  }

  const deactivateResource = (ctx: RequestContext, id: string) =>
    updateResource(ctx, id, { status: 'inactive' });

  // ----------------------------------------------- employee catalog (D19, D21)
  async function bookable(
    ctx: RequestContext,
    filter: Parameters<CatalogRepository['bookableResources']>[2],
  ) {
    const scope = await policy.getBookableScope(ctx);
    if (isEmptyScope(scope)) return [];
    return repo.bookableResources(ctx.orgId, scope, filter);
  }

  async function catalogTypes(ctx: RequestContext): Promise<{ items: CatalogResourceType[] }> {
    const byId = new Map<string, CatalogResourceType>();
    for (const r of await bookable(ctx, {})) {
      byId.set(r.type.id, {
        id: r.type.id,
        key: r.type.key,
        name: r.type.name,
        bookingMode: r.type.bookingMode,
        attributeSchema: AttributeSchema.parse(r.type.attributeSchema),
      });
    }
    return { items: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async function catalogLocations(ctx: RequestContext): Promise<{ items: CatalogLocation[] }> {
    const byId = new Map<string, CatalogLocation>();
    for (const r of await bookable(ctx, {})) {
      if (r.location)
        byId.set(r.location.id, {
          id: r.location.id,
          name: r.location.name,
          timezone: r.location.timezone,
        });
    }
    return { items: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async function catalogResources(
    ctx: RequestContext,
    query: Record<string, unknown>,
  ): Promise<CatalogResourceList> {
    const attrEntries = Object.entries(query).filter(([k]) => k.startsWith('attr.'));
    const base = CatalogQuery.parse(
      Object.fromEntries(Object.entries(query).filter(([k]) => !k.startsWith('attr.'))),
    );

    const attributes: { key: string; value: string | number | boolean }[] = [];
    if (attrEntries.length > 0) {
      if (!base.typeId) {
        throw validationFailed('Attribute filters need a resource type', [
          { path: ['typeId'], message: 'Required with attr.* filters' },
        ]);
      }
      const type = await repo.findType(ctx.orgId, base.typeId);
      const schema = type ? AttributeSchema.parse(type.attributeSchema) : [];
      for (const [k, raw] of attrEntries) {
        const key = k.slice('attr.'.length);
        const field = schema.find((f) => f.key === key);
        if (!field || typeof raw !== 'string') {
          throw validationFailed('Unknown attribute filter', [
            { path: [k], message: 'Not a field of this type' },
          ]);
        }
        let value: string | number | boolean = raw;
        if (field.type === 'number') {
          value = Number(raw);
          if (raw.trim() === '' || !Number.isFinite(value)) {
            throw validationFailed('Invalid filter', [{ path: [k], message: 'Must be a number' }]);
          }
        } else if (field.type === 'boolean') {
          if (raw !== 'true' && raw !== 'false') {
            throw validationFailed('Invalid filter', [
              { path: [k], message: 'Must be true or false' },
            ]);
          }
          value = raw === 'true';
        }
        attributes.push({ key, value });
      }
    }

    const org = await repo.getOrg(ctx.orgId);
    const rows = await bookable(ctx, {
      resourceTypeId: base.typeId,
      locationId: base.locationId,
      minCapacity: base.minCapacity,
      q: base.q,
      attributes,
      limit: 200,
    });
    return { items: rows.map((r) => toCatalogResource(r, org)) };
  }

  async function catalogResource(ctx: RequestContext, id: string): Promise<CatalogResource> {
    const [row] = await bookable(ctx, { id });
    if (!row) throw notFound('Resource'); // not bookable looks the same as missing (D21)
    return toCatalogResource(row, await repo.getOrg(ctx.orgId));
  }

  /**
   * Resources the user may book, with what booking needs (pricing, mode, zone). Anything missing
   * from the result is not bookable for this user: treat it like a missing resource (D21).
   */
  async function bookableForBooking(
    ctx: RequestContext,
    filter: { ids?: string[]; resourceTypeId?: string; locationId?: string; minCapacity?: number },
  ): Promise<{ org: { timezone: string; currency: string }; items: BookableResource[] }> {
    const org = await repo.getOrg(ctx.orgId);
    return { org, items: toBookable(await bookable(ctx, filter), org) };
  }

  /**
   * Active resources by id whatever the caller's grants, for the policy simulator only (T3.7):
   * an admin needs to see "no access" rather than "not found". Never use it to book.
   */
  async function activeForSimulation(
    ctx: RequestContext,
    ids: string[],
  ): Promise<{ org: { timezone: string; currency: string }; items: BookableResource[] }> {
    const org = await repo.getOrg(ctx.orgId);
    const rows = await repo.bookableResources(
      ctx.orgId,
      { resourceIds: ids, resourceTypeIds: [], locationIds: [] },
      { ids },
    );
    return { org, items: toBookable(rows, org) };
  }

  function toBookable(rows: BookableRow[], org: { timezone: string; currency: string }) {
    return rows.map((r): BookableResource => ({
      id: r.id,
      name: r.name,
      resourceTypeId: r.resourceTypeId,
      typeName: r.type.name,
      bookingMode: r.type.bookingMode,
      locationId: r.locationId,
      locationName: r.location?.name ?? null,
      timezone: r.timezone ?? r.location?.timezone ?? org.timezone,
      capacity: r.capacity,
      quantity: r.quantity,
      priceModel: r.priceModel,
      unitPriceMinor: r.unitPriceMinor,
      catalog: toCatalogResource(r, org),
    }));
  }

  return {
    bookableForBooking,
    activeForSimulation,
    listLocations,
    createLocation,
    updateLocation,
    listTypes,
    createType,
    updateType,
    listResources,
    createResource,
    updateResource,
    deactivateResource,
    catalogTypes,
    catalogLocations,
    catalogResources,
    catalogResource,
  };
}

function toCatalogResource(
  r: BookableRow,
  org: { timezone: string; currency: string },
): CatalogResource {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    type: { id: r.type.id, key: r.type.key, name: r.type.name, bookingMode: r.type.bookingMode },
    location: r.location
      ? { id: r.location.id, name: r.location.name, timezone: r.location.timezone }
      : null,
    timezone: r.timezone ?? r.location?.timezone ?? org.timezone,
    capacity: r.capacity,
    quantity: r.quantity,
    attributes: AttributeValues.parse(r.attributes),
    priceModel: r.priceModel,
    price:
      r.priceModel === 'free'
        ? null
        : { amountMinor: Number(r.unitPriceMinor), currency: org.currency },
  };
}

export interface BookableResource {
  id: string;
  name: string;
  resourceTypeId: string;
  typeName: string;
  bookingMode: 'exclusive' | 'pooled' | 'order';
  locationId: string | null;
  locationName: string | null;
  timezone: string;
  capacity: number | null;
  quantity: number;
  priceModel: 'free' | 'per_booking' | 'per_hour' | 'per_unit';
  unitPriceMinor: bigint;
  catalog: CatalogResource;
}

export type CatalogService = ReturnType<typeof catalogService>;
