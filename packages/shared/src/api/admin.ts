import { z } from 'zod';
import { AttributeSchema, AttributeValues } from '../domain/attributes';
import { BookingMode, PriceModel, ResourceStatus, Role, UserStatus } from '../domain/enums';
import { TimeZone } from '../domain/time';

const Name = z.string().trim().min(1).max(120);
const Description = z.string().trim().max(2000);

// ---------- Users ----------
export const AdminUser = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  status: UserStatus,
  roles: z.array(Role),
  groupIds: z.array(z.uuid()),
  primaryGroupId: z.uuid().nullable(),
});
export type AdminUser = z.infer<typeof AdminUser>;
export const AdminUserList = z.object({ items: z.array(AdminUser) });
export type AdminUserList = z.infer<typeof AdminUserList>;

const RoleList = z
  .array(Role)
  .min(1, 'At least one role')
  .refine((r) => new Set(r).size === r.length, 'Duplicate roles');
const IdList = z
  .array(z.uuid())
  .max(200)
  .refine((r) => new Set(r).size === r.length, 'Duplicate ids');

export const InviteUserRequest = z.object({
  email: z.email().max(254),
  displayName: Name,
  roles: RoleList,
  groupIds: IdList.default([]),
  primaryGroupId: z.uuid().nullable().default(null),
});
export type InviteUserRequest = z.input<typeof InviteUserRequest>;

export const UpdateUserRequest = z
  .object({
    displayName: Name.optional(),
    roles: RoleList.optional(),
    groupIds: IdList.optional(),
    primaryGroupId: z.uuid().nullable().optional(),
    /** 'active' reactivates (back to 'invited' if the person never signed in). */
    status: z.enum(['active', 'deactivated']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateUserRequest = z.input<typeof UpdateUserRequest>;

// ---------- Groups ----------
export const AdminGroup = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  memberIds: z.array(z.uuid()),
});
export type AdminGroup = z.infer<typeof AdminGroup>;
export const AdminGroupList = z.object({ items: z.array(AdminGroup) });
export type AdminGroupList = z.infer<typeof AdminGroupList>;

export const CreateGroupRequest = z.object({ name: Name, description: Description.default('') });
export type CreateGroupRequest = z.input<typeof CreateGroupRequest>;
export const UpdateGroupRequest = z
  .object({ name: Name.optional(), description: Description.optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateGroupRequest = z.input<typeof UpdateGroupRequest>;
export const SetGroupMembersRequest = z.object({ userIds: IdList });
export type SetGroupMembersRequest = z.input<typeof SetGroupMembersRequest>;

// ---------- Locations ----------
export const Location = z.object({
  id: z.uuid(),
  name: z.string(),
  address: z.string(),
  timezone: z.string(),
});
export type Location = z.infer<typeof Location>;
export const LocationList = z.object({ items: z.array(Location) });
export type LocationList = z.infer<typeof LocationList>;
export const CreateLocationRequest = z.object({
  name: Name,
  address: Description.default(''),
  timezone: TimeZone,
});
export type CreateLocationRequest = z.input<typeof CreateLocationRequest>;
export const UpdateLocationRequest = z
  .object({ name: Name.optional(), address: Description.optional(), timezone: TimeZone.optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateLocationRequest = z.input<typeof UpdateLocationRequest>;

// ---------- Resource types ----------
export const ResourceType = z.object({
  id: z.uuid(),
  key: z.string(),
  name: z.string(),
  bookingMode: BookingMode,
  attributeSchema: AttributeSchema,
  resourceCount: z.int(),
});
export type ResourceType = z.infer<typeof ResourceType>;
export const ResourceTypeList = z.object({ items: z.array(ResourceType) });
export type ResourceTypeList = z.infer<typeof ResourceTypeList>;
export const CreateResourceTypeRequest = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/, 'lowercase letters, digits and _; start with a letter'),
  name: Name,
  bookingMode: BookingMode,
  attributeSchema: AttributeSchema.default([]),
});
export type CreateResourceTypeRequest = z.input<typeof CreateResourceTypeRequest>;
export const UpdateResourceTypeRequest = z
  .object({
    name: Name.optional(),
    bookingMode: BookingMode.optional(),
    attributeSchema: AttributeSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateResourceTypeRequest = z.input<typeof UpdateResourceTypeRequest>;

// ---------- Resources ----------
const Price = {
  priceModel: PriceModel,
  /** Minor units, e.g. cents. Must be 0 when priceModel is 'free'. */
  unitPriceMinor: z.int().min(0).max(100_000_000),
};

export const AdminResource = z.object({
  id: z.uuid(),
  resourceTypeId: z.uuid(),
  locationId: z.uuid().nullable(),
  name: z.string(),
  description: z.string(),
  attributes: AttributeValues,
  capacity: z.int().nullable(),
  quantity: z.int(),
  timezone: z.string().nullable(),
  status: ResourceStatus,
  ...Price,
});
export type AdminResource = z.infer<typeof AdminResource>;
export const AdminResourceList = z.object({ items: z.array(AdminResource) });
export type AdminResourceList = z.infer<typeof AdminResourceList>;

export const CreateResourceRequest = z.object({
  resourceTypeId: z.uuid(),
  locationId: z.uuid().nullable().default(null),
  name: Name,
  description: Description.default(''),
  attributes: AttributeValues.default({}),
  capacity: z.int().min(1).max(100_000).nullable().default(null),
  quantity: z.int().min(1).max(100_000).default(1),
  timezone: TimeZone.nullable().default(null),
  priceModel: PriceModel.default('free'),
  unitPriceMinor: Price.unitPriceMinor.default(0),
});
export type CreateResourceRequest = z.input<typeof CreateResourceRequest>;

export const UpdateResourceRequest = z
  .object({
    locationId: z.uuid().nullable().optional(),
    name: Name.optional(),
    description: Description.optional(),
    attributes: AttributeValues.optional(),
    capacity: z.int().min(1).max(100_000).nullable().optional(),
    quantity: z.int().min(1).max(100_000).optional(),
    timezone: TimeZone.nullable().optional(),
    priceModel: PriceModel.optional(),
    unitPriceMinor: Price.unitPriceMinor.optional(),
    status: ResourceStatus.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateResourceRequest = z.input<typeof UpdateResourceRequest>;

// ---------- Access grants (D19) ----------
export const GrantScope = z.object({
  kind: z.enum(['resource_type', 'location', 'resource']),
  id: z.uuid(),
});
export type GrantScope = z.infer<typeof GrantScope>;
export const AccessGrant = z.object({ id: z.uuid(), groupId: z.uuid(), scope: GrantScope });
export type AccessGrant = z.infer<typeof AccessGrant>;
export const AccessGrantList = z.object({ items: z.array(AccessGrant) });
export type AccessGrantList = z.infer<typeof AccessGrantList>;
export const CreateAccessGrantRequest = z.object({ groupId: z.uuid(), scope: GrantScope });
export type CreateAccessGrantRequest = z.input<typeof CreateAccessGrantRequest>;

// ------------------------------------------------------------- audit log (T3.9)
export const AuditLogQuery = z
  .object({
    entityType: z.string().trim().min(1).max(60).optional(),
    entityId: z.uuid().optional(),
    actorId: z.uuid().optional(),
    action: z.string().trim().min(1).max(80).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((v) => !v.from || !v.to || Date.parse(v.from) < Date.parse(v.to), {
    message: '`to` must be after `from`',
    path: ['to'],
  });
export type AuditLogQuery = z.input<typeof AuditLogQuery>;

export const AuditLogEntry = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  actor: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  actorKind: z.enum(['user', 'assistant', 'system']),
  action: z.string(),
  entityType: z.string(),
  entityId: z.uuid().nullable(),
  data: z.record(z.string(), z.unknown()),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntry>;
export const AuditLogPage = z.object({
  items: z.array(AuditLogEntry),
  nextCursor: z.string().nullable(),
});
export type AuditLogPage = z.infer<typeof AuditLogPage>;
