import { z } from 'zod';
import { Role } from '../domain/enums';
import { Currency } from '../domain/money';

export const MeResponse = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    displayName: z.string(),
  }),
  organization: z.object({
    id: z.uuid(),
    name: z.string(),
    timezone: z.string(),
    currency: Currency,
  }),
  roles: z.array(Role),
  groups: z.array(z.object({ id: z.uuid(), name: z.string() })),
  primaryGroupId: z.uuid().nullable(),
});
export type MeResponse = z.infer<typeof MeResponse>;
