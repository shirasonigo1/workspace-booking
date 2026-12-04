import type { Prisma } from '../../generated/prisma/client';
import type { DbClient } from '../../platform/db';

export function policyRepository(db: DbClient) {
  return {
    listGrants(orgId: string) {
      return db.accessGrant.findMany({
        where: { orgId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    },
    listGrantsForGroups(orgId: string, groupIds: string[]) {
      return db.accessGrant.findMany({ where: { orgId, groupId: { in: groupIds } } });
    },
    findGrant(orgId: string, id: string) {
      return db.accessGrant.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    createGrant(
      orgId: string,
      data: { groupId: string; resourceTypeId?: string; locationId?: string; resourceId?: string },
    ) {
      return db.accessGrant.create({ data: { orgId, ...data } });
    },
    // ---- booking rules
    listRules(orgId: string) {
      return db.bookingRule.findMany({
        where: { orgId },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    },
    findRule(orgId: string, id: string) {
      return db.bookingRule.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    createRule(orgId: string, data: Omit<Prisma.BookingRuleUncheckedCreateInput, 'orgId'>) {
      return db.bookingRule.create({ data: { ...data, orgId } });
    },
    updateRule(orgId: string, id: string, data: Prisma.BookingRuleUpdateInput) {
      return db.bookingRule.update({ where: { orgId_id: { orgId, id } }, data });
    },
    deleteRule(orgId: string, id: string) {
      return db.bookingRule.delete({ where: { orgId_id: { orgId, id } } });
    },
    // ---- approval rules (T3.1)
    listApprovalRules(orgId: string) {
      return db.approvalRule.findMany({
        where: { orgId },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    },
    findApprovalRule(orgId: string, id: string) {
      return db.approvalRule.findUnique({ where: { orgId_id: { orgId, id } } });
    },
    createApprovalRule(
      orgId: string,
      data: Omit<Prisma.ApprovalRuleUncheckedCreateInput, 'orgId'>,
    ) {
      return db.approvalRule.create({ data: { ...data, orgId } });
    },
    updateApprovalRule(orgId: string, id: string, data: Prisma.ApprovalRuleUpdateInput) {
      return db.approvalRule.update({ where: { orgId_id: { orgId, id } }, data });
    },
    deleteApprovalRule(orgId: string, id: string) {
      return db.approvalRule.delete({ where: { orgId_id: { orgId, id } } });
    },
    deleteGrant(orgId: string, id: string) {
      return db.accessGrant.delete({ where: { orgId_id: { orgId, id } } });
    },
    async scopeTargetExists(
      orgId: string,
      kind: 'resource_type' | 'location' | 'resource',
      id: string,
    ) {
      const where = { orgId_id: { orgId, id } };
      const row =
        kind === 'resource_type'
          ? await db.resourceType.findUnique({ where, select: { id: true } })
          : kind === 'location'
            ? await db.location.findUnique({ where, select: { id: true } })
            : await db.resource.findUnique({ where, select: { id: true } });
      return row !== null;
    },
    async groupExists(orgId: string, id: string) {
      return (
        (await db.group.findUnique({
          where: { orgId_id: { orgId, id } },
          select: { id: true },
        })) !== null
      );
    },
  };
}
