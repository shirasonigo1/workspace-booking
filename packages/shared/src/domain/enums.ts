import { z } from 'zod';

/** D6: approvals are handled by org admins; there is no separate approver role. */
export const Role = z.enum(['employee', 'resource_admin', 'org_admin']);
export type Role = z.infer<typeof Role>;

export const UserStatus = z.enum(['invited', 'active', 'deactivated']);
export type UserStatus = z.infer<typeof UserStatus>;

export const BookingMode = z.enum(['exclusive', 'pooled', 'order']);
export type BookingMode = z.infer<typeof BookingMode>;

export const PriceModel = z.enum(['free', 'per_booking', 'per_hour', 'per_unit']);
export type PriceModel = z.infer<typeof PriceModel>;

export const ResourceStatus = z.enum(['active', 'inactive']);
export type ResourceStatus = z.infer<typeof ResourceStatus>;

export const BookingItemStatus = z.enum([
  'pending_approval',
  'confirmed',
  'rejected',
  'expired',
  'cancelled',
]);
export type BookingItemStatus = z.infer<typeof BookingItemStatus>;

/** How long a budget lasts, set per organisation (D11). */
export const BudgetPeriod = z.enum(['monthly', 'quarterly', 'annual']);
export type BudgetPeriod = z.infer<typeof BudgetPeriod>;

export const LedgerKind = z.enum([
  'allocation',
  'top_up',
  'reserve',
  'release_reservation',
  'commit',
  'refund',
  'adjustment',
]);
export type LedgerKind = z.infer<typeof LedgerKind>;
