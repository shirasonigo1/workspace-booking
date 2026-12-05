import type { DbClient } from '../../platform/db';
import type { ProposalKind, ProposalStatus, Prisma } from '../../generated/prisma/client';

export function conversationsRepository(db: DbClient) {
  return {
    createConversation(row: { orgId: string; userId: string; title: string; now: Date }) {
      return db.assistantConversation.create({
        data: {
          orgId: row.orgId,
          userId: row.userId,
          title: row.title,
          createdAt: row.now,
          lastActivityAt: row.now,
        },
      });
    },
    findConversation(orgId: string, userId: string, id: string) {
      return db.assistantConversation.findFirst({ where: { orgId, userId, id } });
    },
    listConversations(orgId: string, userId: string, limit: number) {
      return db.assistantConversation.findMany({
        where: { orgId, userId },
        orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
    },
    /** Sets the title on the first message, and the activity time on every one. */
    touchConversation(orgId: string, id: string, now: Date, title?: string) {
      return db.assistantConversation.update({
        where: { orgId_id: { orgId, id } },
        data: { lastActivityAt: now, ...(title !== undefined && { title }) },
      });
    },

    // ----------------------------------------------------------------- messages
    /**
     * Serialises one user's turns for the rate limit (T5.6): a transaction-scoped advisory lock
     * keyed on the user, so "count, then insert" can't race (CLAUDE.md rule 4).
     */
    async lockUserTurns(userId: string) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assistant-turns:${userId}`}, 0))`;
    },
    /** The user's own messages since `since`, oldest first (the rate-limit window). */
    userMessagesSince(orgId: string, userId: string, since: Date) {
      return db.assistantMessage.findMany({
        where: { orgId, userId, role: 'user', createdAt: { gt: since } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
    },
    insertMessage(row: {
      orgId: string;
      userId: string;
      conversationId: string;
      role: 'user' | 'assistant';
      content: Prisma.InputJsonObject;
      now: Date;
      model?: string;
      promptVersion?: string;
      outcome?: string;
      tokensIn?: number;
      tokensOut?: number;
    }) {
      return db.assistantMessage.create({
        data: {
          orgId: row.orgId,
          userId: row.userId,
          conversationId: row.conversationId,
          role: row.role,
          content: row.content,
          createdAt: row.now,
          model: row.model ?? null,
          promptVersion: row.promptVersion ?? null,
          outcome: row.outcome ?? null,
          tokensIn: row.tokensIn ?? null,
          tokensOut: row.tokensOut ?? null,
        },
      });
    },
    /** The newest `limit` messages of a conversation, returned oldest first. */
    async recentMessages(orgId: string, conversationId: string, limit: number) {
      const rows = await db.assistantMessage.findMany({
        where: { orgId, conversationId, role: { in: ['user', 'assistant'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
      return rows.reverse();
    },

    insertProposal(row: {
      orgId: string;
      userId: string;
      conversationId: string;
      kind: ProposalKind;
      payload: Prisma.InputJsonObject;
      preview: Prisma.InputJsonObject | null;
      now: Date;
      expiresAt: Date;
    }) {
      return db.assistantProposal.create({
        data: {
          orgId: row.orgId,
          userId: row.userId,
          conversationId: row.conversationId,
          kind: row.kind,
          payload: row.payload,
          ...(row.preview && { preview: row.preview }),
          createdAt: row.now,
          updatedAt: row.now,
          expiresAt: row.expiresAt,
        },
      });
    },
    /** Only the owner's own proposal; anyone else's reads as missing. */
    findProposal(orgId: string, userId: string, id: string) {
      return db.assistantProposal.findFirst({ where: { orgId, userId, id } });
    },
    /** Moves a proposal on only from the given statuses; returns how many rows changed (0 or 1). */
    async transition(
      orgId: string,
      id: string,
      from: ProposalStatus[],
      to: ProposalStatus,
      now: Date,
      resultRequestId: string | null = null,
    ) {
      const { count } = await db.assistantProposal.updateMany({
        where: { orgId, id, status: { in: from } },
        data: { status: to, resultRequestId, updatedAt: now },
      });
      return count;
    },
  };
}

export type ProposalRow = NonNullable<
  Awaited<ReturnType<ReturnType<typeof conversationsRepository>['findProposal']>>
>;
