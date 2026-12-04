import {
  type AdminGroup,
  type AdminGroupList,
  type AdminUser,
  type AdminUserList,
  CreateGroupRequest,
  InviteUserRequest,
  type MeResponse,
  type Role,
  SetGroupMembersRequest,
  UpdateGroupRequest,
  UpdateUserRequest,
} from '@wb/shared';
import type { RequestContext } from '../../platform/context';
import type { VerifiedIdentity } from '../../platform/auth';
import { type Db, isForeignKeyViolation, isUniqueViolation } from '../../platform/db';
import type { EmailSender } from '../../platform/email';
import {
  alreadyExists,
  forbidden,
  invalidState,
  notFound,
  validationFailed,
} from '../../platform/errors';
import { recordAudit } from '../audit/service';
import { identityRepository, type IdentityRepository } from './repository';

type UserRow = NonNullable<Awaited<ReturnType<IdentityRepository['findUser']>>>;
type GroupRow = NonNullable<Awaited<ReturnType<IdentityRepository['findGroup']>>>;

const toAdminUser = (u: UserRow): AdminUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  status: u.status,
  roles: u.roles.map((r) => r.role),
  groupIds: u.memberships.map((m) => m.groupId),
  primaryGroupId: u.primaryGroupId,
});

const toAdminGroup = (g: GroupRow): AdminGroup => ({
  id: g.id,
  name: g.name,
  description: g.description,
  memberIds: g.members.map((m) => m.userId),
});

export function identityService(db: Db, email: EmailSender) {
  const repo = identityRepository(db);

  // ------------------------------------------------------------------ auth
  async function resolveContext(
    identity: VerifiedIdentity,
    requestId: string,
  ): Promise<RequestContext> {
    const user =
      (await repo.findBySubject(identity.subject)) ?? (await linkOnFirstSignIn(identity));
    if (user.status === 'deactivated') throw forbidden('This account is deactivated');
    return {
      orgId: user.orgId,
      userId: user.id,
      roles: user.roles.map((r) => r.role),
      groupIds: user.memberships.map((m) => m.groupId),
      requestId,
      actor: 'user',
    };
  }

  /** First sign-in: link the sign-in to the one invited user with this email (ADR-0004). */
  async function linkOnFirstSignIn(identity: VerifiedIdentity) {
    if (!identity.email) throw forbidden('No account is linked to this sign-in');
    const candidates = await repo.findUnlinkedByEmail(identity.email);
    if (candidates.length > 1) {
      throw forbidden('This email is invited to more than one organisation. Contact support.');
    }
    const [candidate] = candidates;
    if (candidate) await repo.linkSubject(candidate.orgId, candidate.id, identity.subject);
    // Always re-read by subject. This also covers a concurrent first sign-in that linked the same
    // subject between our lookups (then there were 0 candidates, or our link changed 0 rows).
    const user = await repo.findBySubject(identity.subject);
    if (!user) {
      throw forbidden('No account exists for this email. Ask an administrator to invite you.');
    }
    return user;
  }

  async function getMe(ctx: RequestContext): Promise<MeResponse> {
    const me = await repo.getMe(ctx.orgId, ctx.userId);
    if (!me) throw notFound('User');
    return {
      user: { id: me.id, email: me.email, displayName: me.displayName },
      organization: {
        id: me.org.id,
        name: me.org.name,
        timezone: me.org.timezone,
        currency: me.org.currency,
      },
      roles: me.roles.map((r) => r.role),
      groups: me.memberships.map((m) => m.group),
      primaryGroupId: me.primaryGroupId,
    };
  }

  // ----------------------------------------------------------------- users
  async function listUsers(ctx: RequestContext): Promise<AdminUserList> {
    return { items: (await repo.listUsers(ctx.orgId)).map(toAdminUser) };
  }

  async function assertGroupsExist(
    r: IdentityRepository,
    orgId: string,
    ids: string[],
    field: string,
  ) {
    if (ids.length === 0) return;
    const found = new Set((await r.findGroupIds(orgId, ids)).map((g) => g.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw validationFailed(
        'Unknown group',
        missing.map((id) => ({ path: [field], message: `No group ${id}` })),
      );
    }
  }

  function assertPrimaryInGroups(primaryGroupId: string | null, groupIds: string[]) {
    if (primaryGroupId && !groupIds.includes(primaryGroupId)) {
      throw validationFailed("Primary group must be one of the user's groups", [
        { path: ['primaryGroupId'], message: 'Not one of the selected groups' },
      ]);
    }
  }

  async function inviteUser(ctx: RequestContext, body: unknown): Promise<AdminUser> {
    const input = InviteUserRequest.parse(body);
    assertPrimaryInGroups(input.primaryGroupId, input.groupIds);

    const created = await db.$transaction(async (tx) => {
      const r = identityRepository(tx);
      await assertGroupsExist(r, ctx.orgId, input.groupIds, 'groupIds');
      let user;
      try {
        user = await r.createUser(ctx.orgId, {
          email: input.email,
          displayName: input.displayName,
          primaryGroupId: input.primaryGroupId,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw alreadyExists('A user with this email already exists');
        throw err;
      }
      await r.replaceRoles(ctx.orgId, user.id, input.roles);
      await r.replaceUserGroups(ctx.orgId, user.id, input.groupIds);
      await recordAudit(tx, ctx, {
        action: 'user.invited',
        entityType: 'user',
        entityId: user.id,
        data: { roles: input.roles, groupIds: input.groupIds },
      });
      return (await r.findUser(ctx.orgId, user.id))!;
    });

    const org = await repo.getMe(ctx.orgId, ctx.userId);
    await email.send({
      to: created.email,
      subject: `You're invited to ${org?.org.name ?? 'Workspace Booking'}`,
      text: `${created.displayName}, you have been invited to book workplace resources. Sign in with this email address.`,
    });
    return toAdminUser(created);
  }

  async function updateUser(
    ctx: RequestContext,
    userId: string,
    body: unknown,
  ): Promise<AdminUser> {
    const input = UpdateUserRequest.parse(body);

    const updated = await db.$transaction(async (tx) => {
      const r = identityRepository(tx);
      await r.lockOrganization(ctx.orgId);
      const user = await r.findUser(ctx.orgId, userId);
      if (!user) throw notFound('User');

      const currentRoles = user.roles.map((x) => x.role);
      const nextRoles: Role[] = input.roles ?? currentRoles;
      const nextStatus =
        input.status === 'deactivated'
          ? 'deactivated'
          : input.status === 'active'
            ? user.authSubject
              ? 'active'
              : 'invited'
            : user.status;

      // At least one org admin must remain able to sign in (checked under the org lock).
      const losesAdmin =
        currentRoles.includes('org_admin') &&
        user.status !== 'deactivated' &&
        (!nextRoles.includes('org_admin') || nextStatus === 'deactivated');
      if (losesAdmin && (await r.countActiveAdminsExcept(ctx.orgId, userId)) === 0) {
        throw invalidState('The organisation must keep at least one active org admin');
      }

      const currentGroups = user.memberships.map((m) => m.groupId);
      const nextGroups = input.groupIds ?? currentGroups;
      let nextPrimary =
        input.primaryGroupId !== undefined ? input.primaryGroupId : user.primaryGroupId;
      if (
        input.groupIds &&
        input.primaryGroupId === undefined &&
        nextPrimary &&
        !nextGroups.includes(nextPrimary)
      ) {
        nextPrimary = null; // left their primary group
      }
      assertPrimaryInGroups(nextPrimary, nextGroups);
      if (input.groupIds) await assertGroupsExist(r, ctx.orgId, input.groupIds, 'groupIds');

      if (input.roles) await r.replaceRoles(ctx.orgId, userId, input.roles);
      if (input.groupIds) await r.replaceUserGroups(ctx.orgId, userId, input.groupIds);
      await r.updateUser(ctx.orgId, userId, {
        displayName: input.displayName,
        primaryGroupId: nextPrimary,
        status: nextStatus,
      });
      await recordAudit(tx, ctx, {
        action: 'user.updated',
        entityType: 'user',
        entityId: userId,
        data: { changes: Object.keys(input) },
      });
      return (await r.findUser(ctx.orgId, userId))!;
    });
    return toAdminUser(updated);
  }

  // ---------------------------------------------------------------- groups
  async function listGroups(ctx: RequestContext): Promise<AdminGroupList> {
    return { items: (await repo.listGroups(ctx.orgId)).map(toAdminGroup) };
  }

  async function createGroup(ctx: RequestContext, body: unknown): Promise<AdminGroup> {
    const input = CreateGroupRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const group = await identityRepository(tx).createGroup(ctx.orgId, input);
        await recordAudit(tx, ctx, {
          action: 'group.created',
          entityType: 'group',
          entityId: group.id,
        });
        return toAdminGroup(group);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A group with this name already exists');
      throw err;
    }
  }

  async function updateGroup(
    ctx: RequestContext,
    groupId: string,
    body: unknown,
  ): Promise<AdminGroup> {
    const input = UpdateGroupRequest.parse(body);
    try {
      return await db.$transaction(async (tx) => {
        const r = identityRepository(tx);
        if (!(await r.findGroup(ctx.orgId, groupId))) throw notFound('Group');
        const group = await r.updateGroup(ctx.orgId, groupId, input);
        await recordAudit(tx, ctx, {
          action: 'group.updated',
          entityType: 'group',
          entityId: groupId,
        });
        return toAdminGroup(group);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyExists('A group with this name already exists');
      throw err;
    }
  }

  async function deleteGroup(ctx: RequestContext, groupId: string): Promise<void> {
    await db.$transaction(async (tx) => {
      const r = identityRepository(tx);
      if (!(await r.findGroup(ctx.orgId, groupId))) throw notFound('Group');
      try {
        await r.deleteGroup(ctx.orgId, groupId);
      } catch (err) {
        // T1.2: money was allocated to or spent by this group (budgets, ledger, bookings it paid for).
        if (isForeignKeyViolation(err)) {
          throw invalidState(
            'This group has budgets or bookings charged to it, so it cannot be deleted',
          );
        }
        throw err;
      }
      await recordAudit(tx, ctx, {
        action: 'group.deleted',
        entityType: 'group',
        entityId: groupId,
      });
    });
  }

  async function setGroupMembers(
    ctx: RequestContext,
    groupId: string,
    body: unknown,
  ): Promise<AdminGroup> {
    const { userIds } = SetGroupMembersRequest.parse(body);
    return db.$transaction(async (tx) => {
      const r = identityRepository(tx);
      if (!(await r.findGroup(ctx.orgId, groupId))) throw notFound('Group');
      const found = new Set((await r.findUserIds(ctx.orgId, userIds)).map((u) => u.id));
      const missing = userIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        throw validationFailed(
          'Unknown user',
          missing.map((id) => ({ path: ['userIds'], message: `No user ${id}` })),
        );
      }
      await r.replaceGroupMembers(ctx.orgId, groupId, userIds);
      await recordAudit(tx, ctx, {
        action: 'group.members_set',
        entityType: 'group',
        entityId: groupId,
        data: { userIds },
      });
      return toAdminGroup((await r.findGroup(ctx.orgId, groupId))!);
    });
  }

  /**
   * A context acting as another user of the same organisation, for the policy simulator (T3.7).
   * Read-only use: it is never used to write. Another organisation's user → 404.
   */
  async function contextFor(
    ctx: RequestContext,
    userId: string,
  ): Promise<{ ctx: RequestContext; displayName: string }> {
    const user = await repo.findUser(ctx.orgId, userId);
    if (!user) throw notFound('User');
    return {
      displayName: user.displayName,
      ctx: {
        orgId: user.orgId,
        userId: user.id,
        roles: user.roles.map((r) => r.role),
        groupIds: user.memberships.map((m) => m.groupId),
        requestId: ctx.requestId,
        actor: ctx.actor,
      },
    };
  }

  /** The user's groups and primary group, for choosing who pays (ADR-0018). */
  async function groupsOf(orgId: string, userId: string) {
    const me = await repo.getMe(orgId, userId);
    if (!me) throw notFound('User');
    return { groups: me.memberships.map((m) => m.group), primaryGroupId: me.primaryGroupId };
  }

  /** Org admins who can decide approvals (D6). */
  async function activeAdminIds(orgId: string): Promise<string[]> {
    return (await repo.activeAdminIds(orgId)).map((u) => u.id);
  }

  return {
    activeAdminIds,
    groupsOf,
    contextFor,
    resolveContext,
    getMe,
    listUsers,
    inviteUser,
    updateUser,
    listGroups,
    createGroup,
    updateGroup,
    deleteGroup,
    setGroupMembers,
  };
}

export type IdentityService = ReturnType<typeof identityService>;
