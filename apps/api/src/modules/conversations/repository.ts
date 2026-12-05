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
