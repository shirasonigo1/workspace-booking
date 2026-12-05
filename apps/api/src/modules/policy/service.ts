import {
  type AccessGrant,
  type AccessGrantList,
  type ApprovalRule,
  type ApprovalRuleList,
  CreateApprovalRuleRequest,
  UpdateApprovalRuleRequest,
  type BookingRule,
  type BookingRuleList,
  CreateAccessGrantRequest,
  CreateBookingRuleRequest,
  type GrantScope,
  OpeningHours,
  type RuleScope,
  UpdateBookingRuleRequest,
} from '@wb/shared';
import type { RequestContext } from '../../platform/context';
import { type Db, isUniqueViolation } from '../../platform/db';
import { Prisma } from '../../generated/prisma/client';
import { alreadyExists, notFound, validationFailed } from '../../platform/errors';
import { recordAudit } from '../audit/service';
import { bookableScope, type BookableScope, type GrantRow } from './access';
import {
  type ApprovalRuleRow,
  explainRules,
  type PolicyExplanation,
  type RuleRow,
  type RuleTarget,
} from './rules';
import { policyRepository } from './repository';

function scopeOf(g: GrantRow): GrantScope {
  if (g.resourceTypeId) return { kind: 'resource_type', id: g.resourceTypeId };
  if (g.locationId) return { kind: 'location', id: g.locationId };
  return { kind: 'resource', id: g.resourceId! };
}

const toGrant = (g: GrantRow & { id: string }): AccessGrant => ({
  id: g.id,
  groupId: g.groupId,
  scope: scopeOf(g),
});

type Scoped = Pick<RuleRow, 'resourceTypeId' | 'locationId' | 'resourceId'>;
function ruleScope(r: Scoped): RuleScope {
  if (r.resourceTypeId) return { kind: 'resource_type', id: r.resourceTypeId };
  if (r.locationId) return { kind: 'location', id: r.locationId };
  if (r.resourceId) return { kind: 'resource', id: r.resourceId };
  return { kind: 'organization', id: null };
}

const toRule = (r: RuleRow): BookingRule => ({
  id: r.id,
  name: r.name,
  scope: ruleScope(r),
  minLeadMinutes: r.minLeadMinutes,
  maxLeadDays: r.maxLeadDays,
  minDurationMin: r.minDurationMin,
  maxDurationMin: r.maxDurationMin,
  openingHours: r.openingHours == null ? null : OpeningHours.parse(r.openingHours),
  maxActivePerUser: r.maxActivePerUser,
  enforcement: r.enforcement,
});

const toApprovalRule = (r: ApprovalRuleRow): ApprovalRule => ({
  id: r.id,
  name: r.name,
  scope: ruleScope(r),
  trigger: r.trigger,
  thresholdMinor: r.thresholdMinor === null ? null : Number(r.thresholdMinor),
});

const scopeColumns = (scope: RuleScope) => ({
  resourceTypeId: scope.kind === 'resource_type' ? scope.id : null,
  locationId: scope.kind === 'location' ? scope.id : null,
  resourceId: scope.kind === 'resource' ? scope.id : null,
});

export function policyService(db: Db) {
  const repo = policyRepository(db);

  /** What the calling user may book (used by the catalog and, later, booking). */
  async function getBookableScope(ctx: RequestContext): Promise<BookableScope> {
    if (ctx.groupIds.length === 0) return bookableScope([], []);
    return bookableScope(await repo.listGrantsForGroups(ctx.orgId, ctx.groupIds), ctx.groupIds);
  }

  async function listGrants(ctx: RequestContext): Promise<AccessGrantList> {
    return { items: (await repo.listGrants(ctx.orgId)).map(toGrant) };
  }

  async function createGrant(ctx: RequestContext, body: unknown): Promise<AccessGrant> {
    const { groupId, scope } = CreateAccessGrantRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = policyRepository(tx);
        if (!(await r.groupExists(ctx.orgId, groupId))) {
          throw validationFailed('Unknown group', [
            { path: ['groupId'], message: 'No such group' },
          ]);
        }
        if (!(await r.scopeTargetExists(ctx.orgId, scope.kind, scope.id))) {
          throw validationFailed('Unknown grant target', [
            { path: ['scope', 'id'], message: `No such ${scope.kind}` },
          ]);
        }
        const grant = await r.createGrant(ctx.orgId, {
          groupId,
          ...(scope.kind === 'resource_type' && { resourceTypeId: scope.id }),
          ...(scope.kind === 'location' && { locationId: scope.id }),
          ...(scope.kind === 'resource' && { resourceId: scope.id }),
        });
        await recordAudit(tx, ctx, {
          action: 'access_grant.created',
          entityType: 'access_grant',
          entityId: grant.id,
          data: { groupId, scope },
        });
        return toGrant(grant);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('This group already has this grant');
      throw err;
    }
  }

  async function deleteGrant(ctx: RequestContext, id: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const r = policyRepository(tx);
      if (!(await r.findGrant(ctx.orgId, id))) throw notFound('Access grant');
      await r.deleteGrant(ctx.orgId, id);
      await recordAudit(tx, ctx, {
        action: 'access_grant.deleted',
        entityType: 'access_grant',
        entityId: id,
      });
    });
  }

  // ------------------------------------------------------- booking rules (T2.2)
  /** All rules of the organisation, for the booking engine. Small set; filtered per resource in memory. */
  async function rulesForOrg(orgId: string): Promise<RuleRow[]> {
    return repo.listRules(orgId);
  }

  async function listRules(ctx: RequestContext): Promise<BookingRuleList> {
    return { items: (await repo.listRules(ctx.orgId)).map(toRule) };
  }

  async function createRule(ctx: RequestContext, body: unknown): Promise<BookingRule> {
    const input = CreateBookingRuleRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = policyRepository(tx);
        const { scope, openingHours, ...numbers } = input;
        if (
          scope.kind !== 'organization' &&
          !(await r.scopeTargetExists(ctx.orgId, scope.kind, scope.id!))
        ) {
          throw validationFailed('Unknown rule target', [
            { path: ['scope', 'id'], message: `No such ${scope.kind}` },
          ]);
        }
        const rule = await r.createRule(ctx.orgId, {
          ...numbers,
          openingHours: openingHours ?? undefined,
          resourceTypeId: scope.kind === 'resource_type' ? scope.id : null,
          locationId: scope.kind === 'location' ? scope.id : null,
          resourceId: scope.kind === 'resource' ? scope.id : null,
        });
        await recordAudit(tx, ctx, {
          action: 'booking_rule.created',
          entityType: 'booking_rule',
          entityId: rule.id,
          data: { scope },
        });
        return toRule(rule);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A rule with this name already exists');
      throw err;
    }
  }

  async function updateRule(ctx: RequestContext, id: string, body: unknown): Promise<BookingRule> {
    const input = UpdateBookingRuleRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = policyRepository(tx);
        const current = await r.findRule(ctx.orgId, id);
        if (!current) throw notFound('Booking rule');
        const min =
          input.minDurationMin !== undefined ? input.minDurationMin : current.minDurationMin;
        const max =
          input.maxDurationMin !== undefined ? input.maxDurationMin : current.maxDurationMin;
        if (min != null && max != null && min > max) {
          throw validationFailed('Minimum duration is above the maximum', [
            { path: ['minDurationMin'], message: 'Above the maximum' },
          ]);
        }
        const { openingHours, ...rest } = input;
        const rule = await r.updateRule(ctx.orgId, id, {
          ...rest,
          ...(openingHours !== undefined && { openingHours: openingHours ?? Prisma.DbNull }),
        });
        await recordAudit(tx, ctx, {
          action: 'booking_rule.updated',
          entityType: 'booking_rule',
          entityId: id,
          data: { changes: Object.keys(input) },
        });
        return toRule(rule);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A rule with this name already exists');
      throw err;
    }
  }

  // ----------------------------------------------------- approval rules (T3.1)
  /** For the booking engine: every rule of the organisation (small set, matched in memory). */
  async function approvalRulesForOrg(orgId: string): Promise<ApprovalRuleRow[]> {
    return repo.listApprovalRules(orgId);
  }

  async function listApprovalRules(ctx: RequestContext): Promise<ApprovalRuleList> {
    return { items: (await repo.listApprovalRules(ctx.orgId)).map(toApprovalRule) };
  }

  async function createApprovalRule(ctx: RequestContext, body: unknown): Promise<ApprovalRule> {
    const input = CreateApprovalRuleRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = policyRepository(tx);
        const { scope } = input;
        if (
          scope.kind !== 'organization' &&
          !(await r.scopeTargetExists(ctx.orgId, scope.kind, scope.id!))
        ) {
          throw validationFailed('Unknown rule target', [
            { path: ['scope', 'id'], message: `No such ${scope.kind}` },
          ]);
        }
        const rule = await r.createApprovalRule(ctx.orgId, {
          name: input.name,
          trigger: input.trigger,
          thresholdMinor: input.thresholdMinor === null ? null : BigInt(input.thresholdMinor),
          ...scopeColumns(scope),
        });
        await recordAudit(tx, ctx, {
          action: 'approval_rule.created',
          entityType: 'approval_rule',
          entityId: rule.id,
          data: { scope, trigger: input.trigger, thresholdMinor: input.thresholdMinor },
        });
        return toApprovalRule(rule);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A rule with this name already exists');
      throw err;
    }
  }

  async function updateApprovalRule(
    ctx: RequestContext,
    id: string,
    body: unknown,
  ): Promise<ApprovalRule> {
    const input = UpdateApprovalRuleRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = policyRepository(tx);
        const current = await r.findApprovalRule(ctx.orgId, id);
        if (!current) throw notFound('Approval rule');
        if (input.thresholdMinor !== undefined && current.trigger !== 'cost_over') {
          throw validationFailed('Only cost rules have a threshold', [
            { path: ['thresholdMinor'], message: 'This rule has no threshold' },
          ]);
        }
        const rule = await r.updateApprovalRule(ctx.orgId, id, {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.thresholdMinor !== undefined && {
            thresholdMinor: BigInt(input.thresholdMinor),
          }),
        });
        await recordAudit(tx, ctx, {
          action: 'approval_rule.updated',
          entityType: 'approval_rule',
          entityId: id,
          data: { changes: Object.keys(input) },
        });
        return toApprovalRule(rule);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A rule with this name already exists');
      throw err;
    }
  }

  async function deleteApprovalRule(ctx: RequestContext, id: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const r = policyRepository(tx);
      if (!(await r.findApprovalRule(ctx.orgId, id))) throw notFound('Approval rule');
      await r.deleteApprovalRule(ctx.orgId, id);
      await recordAudit(tx, ctx, {
        action: 'approval_rule.deleted',
        entityType: 'approval_rule',
        entityId: id,
      });
    });
  }

  async function deleteRule(ctx: RequestContext, id: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const r = policyRepository(tx);
      if (!(await r.findRule(ctx.orgId, id))) throw notFound('Booking rule');
      await r.deleteRule(ctx.orgId, id);
      await recordAudit(tx, ctx, {
        action: 'booking_rule.deleted',
        entityType: 'booking_rule',
        entityId: id,
      });
    });
  }

  /** The rules that apply to one resource, for the assistant's explain_policy tool (T5.3). */
  async function explainForResource(
    ctx: RequestContext,
    target: RuleTarget,
    currency: string,
  ): Promise<PolicyExplanation> {
    const [rules, approvalRules] = await Promise.all([
      rulesForOrg(ctx.orgId),
      approvalRulesForOrg(ctx.orgId),
    ]);
    return explainRules({ target, rules, approvalRules, currency });
  }

  return {
    explainForResource,
    getBookableScope,
    listGrants,
    createGrant,
    deleteGrant,
    rulesForOrg,
    listRules,
    createRule,
    updateRule,
    deleteRule,
    approvalRulesForOrg,
    listApprovalRules,
    createApprovalRule,
    updateApprovalRule,
    deleteApprovalRule,
  };
}

export type PolicyService = ReturnType<typeof policyService>;
