import type { Role } from '@wb/shared';
import type { DbClient } from '../../platform/db';

const userWithAccess = {
  roles: { select: { role: true } },
  memberships: { select: { groupId: true } },
} as const;

/** Every function takes orgId except the two auth-bootstrap lookups (ADR-0005). */
export function identityRepository(db: DbClient) {
  return {
    // ---- auth bootstrap (unscoped by necessity) ----
    findBySubject(subject: string) {
      return db.user.findUnique({ where: { authSubject: subject }, include: userWithAccess });
    },
    findUnlinkedByEmail(email: string) {
      return db.user.findMany({
        where: { email, authSubject: null, status: { not: 'deactivated' } },
        select: { id: true, orgId: true },
        take: 2,
      });
    },
    async linkSubject(orgId: string, userId: string, subject: string) {
      const res = await db.user.updateMany({
        where: { orgId, id: userId, authSubject: null },
        data: { authSubject: subject, status: 'active' },
      });
      return res.count;
    },

    // ---- organisation ----
    /** Serialises admin changes within one organisation (last-admin rule). */
    async lockOrganization(orgId: string) {
      await db.$queryRaw`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;
    },

    // ---- users ----
    getMe(orgId: string, userId: string) {
      return db.user.findUnique({
        where: { orgId_id: { orgId, id: userId } },
        include: {
          org: true,
          roles: { select: { role: true } },
          memberships: { select: { group: { select: { id: true, name: true } } } },
        },
      });
    },
    listUsers(orgId: string) {
      return db.user.findMany({
        where: { orgId },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        include: userWithAccess,
      });
    },
    findUser(orgId: string, userId: string) {
      return db.user.findUnique({
        where: { orgId_id: { orgId, id: userId } },
        include: userWithAccess,
      });
    },
    findUserIds(orgId: string, ids: string[]) {
      return db.user.findMany({ where: { orgId, id: { in: ids } }, select: { id: true } });
    },
    createUser(
      orgId: string,
      data: { email: string; displayName: string; primaryGroupId: string | null },
    ) {
      return db.user.create({ data: { orgId, ...data, status: 'invited' } });
    },
    updateUser(
      orgId: string,
      userId: string,
      data: {
        displayName?: string;
        primaryGroupId?: string | null;
        status?: 'invited' | 'active' | 'deactivated';
      },
    ) {
      return db.user.update({ where: { orgId_id: { orgId, id: userId } }, data });
    },
    async replaceRoles(orgId: string, userId: string, roles: Role[]) {
      await db.userRole.deleteMany({ where: { orgId, userId } });
      await db.userRole.createMany({ data: roles.map((role) => ({ orgId, userId, role })) });
    },
    async replaceUserGroups(orgId: string, userId: string, groupIds: string[]) {
      await db.groupMember.deleteMany({ where: { orgId, userId } });
      await db.groupMember.createMany({
        data: groupIds.map((groupId) => ({ orgId, userId, groupId })),
      });
    },
    activeAdminIds(orgId: string) {
      return db.user.findMany({
        where: { orgId, status: { not: 'deactivated' }, roles: { some: { role: 'org_admin' } } },
        select: { id: true },
      });
    },
    countActiveAdminsExcept(orgId: string, userId: string) {
      return db.user.count({
        where: {
          orgId,
          id: { not: userId },
          status: { not: 'deactivated' },
          roles: { some: { role: 'org_admin' } },
        },
      });
    },

    // ---- groups ----
    listGroups(orgId: string) {
      return db.group.findMany({
        where: { orgId },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        include: { members: { select: { userId: true } } },
      });
    },
    findGroup(orgId: string, groupId: string) {
      return db.group.findUnique({
        where: { orgId_id: { orgId, id: groupId } },
        include: { members: { select: { userId: true } } },
      });
    },
    findGroupIds(orgId: string, ids: string[]) {
      return db.group.findMany({ where: { orgId, id: { in: ids } }, select: { id: true } });
    },
    createGroup(orgId: string, data: { name: string; description: string }) {
      return db.group.create({
        data: { orgId, ...data },
        include: { members: { select: { userId: true } } },
      });
    },
    updateGroup(orgId: string, groupId: string, data: { name?: string; description?: string }) {
      return db.group.update({
        where: { orgId_id: { orgId, id: groupId } },
        data,
        include: { members: { select: { userId: true } } },
      });
    },
    async deleteGroup(orgId: string, groupId: string) {
      await db.user.updateMany({
        where: { orgId, primaryGroupId: groupId },
        data: { primaryGroupId: null },
      });
      await db.group.delete({ where: { orgId_id: { orgId, id: groupId } } });
    },
    async replaceGroupMembers(orgId: string, groupId: string, userIds: string[]) {
      await db.groupMember.deleteMany({ where: { orgId, groupId } });
      await db.groupMember.createMany({
        data: userIds.map((userId) => ({ orgId, groupId, userId })),
      });
      // A user who left the group can't keep it as their primary group.
      await db.user.updateMany({
        where: { orgId, primaryGroupId: groupId, id: { notIn: userIds } },
        data: { primaryGroupId: null },
      });
    },
  };
}

export type IdentityRepository = ReturnType<typeof identityRepository>;
