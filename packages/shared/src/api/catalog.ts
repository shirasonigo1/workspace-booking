import { z } from 'zod';
import { AttributeSchema, AttributeValues } from '../domain/attributes';
import { BookingMode, PriceModel } from '../domain/enums';
import { Money } from '../domain/money';

/** What an employee sees: only resources they may book (D19, D21). */
export const CatalogResourceType = z.object({
  id: z.uuid(),
  key: z.string(),
  name: z.string(),
  bookingMode: BookingMode,
  attributeSchema: AttributeSchema,
});
export type CatalogResourceType = z.infer<typeof CatalogResourceType>;
export const CatalogResourceTypeList = z.object({ items: z.array(CatalogResourceType) });

export const CatalogLocation = z.object({ id: z.uuid(), name: z.string(), timezone: z.string() });
export type CatalogLocation = z.infer<typeof CatalogLocation>;
export const CatalogLocationList = z.object({ items: z.array(CatalogLocation) });

export const CatalogResource = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  type: z.object({ id: z.uuid(), key: z.string(), name: z.string(), bookingMode: BookingMode }),
  location: CatalogLocation.nullable(),
  timezone: z.string(),
  capacity: z.int().nullable(),
  quantity: z.int(),
  attributes: AttributeValues,
  priceModel: PriceModel,
  price: Money.nullable(),
});
export type CatalogResource = z.infer<typeof CatalogResource>;
export const CatalogResourceList = z.object({ items: z.array(CatalogResource) });
export type CatalogResourceList = z.infer<typeof CatalogResourceList>;
