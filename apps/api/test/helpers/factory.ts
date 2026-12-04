import { randomUUID } from 'node:crypto';
import type { Role, UserStatus } from '@wb/shared';
import { db } from './db';

export async function createOrg(slug = `org-${randomUUID().slice(0, 8)}`) {
  return db.organization.create({
    data: { name: `Org ${slug}`, slug, timezone: 'Europe/London', currency: 'EUR' },
  });
}

export async function createUser(
  orgId: string,
  opts: { email?: string; roles?: Role[]; status?: UserStatus; authSubject?: string | null } = {},
) {
  const status = opts.status ?? 'active';
  const authSubject =
    opts.authSubject !== undefined ? opts.authSubject : status === 'invited' ? null : randomUUID();
  const user = await db.user.create({
    data: {
      orgId,
      email: opts.email ?? `${randomUUID().slice(0, 8)}@example.com`,
      displayName: 'Test User',
      status,
      authSubject,
    },
  });
  const roles = opts.roles ?? ['employee'];
  await db.userRole.createMany({ data: roles.map((role) => ({ orgId, userId: user.id, role })) });
  return user;
}
