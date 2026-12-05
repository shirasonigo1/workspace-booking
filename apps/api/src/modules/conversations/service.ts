import { z } from 'zod';
import {
  type AssistantBlock,
  type AssistantProposal,
  type ConversationList,
  type ConversationSummary,
  CreateConversationRequest,
  BookingDraft,
  BookingPreview,
  type BookingRequest,
  ConfirmProposalRequest,
  ModifyItemRequest,
  ProposalDraft,
} from '@wb/shared';
import type { Clock } from '../../platform/clock';
import type { RequestContext } from '../../platform/context';
import type { Db } from '../../platform/db';
import { AppError, invalidState, notFound, validationFailed } from '../../platform/errors';
import { type Idempotency, idempotency } from '../../platform/idempotency';
import type { BookingService } from '../booking';
import { conversationsRepository, type ProposalRow } from './repository';

/** AI_DESIGN §5: a proposal can be confirmed for 30 minutes. It holds nothing meanwhile. */
export const PROPOSAL_TTL_MS = 30 * 60_000;

/** AI_DESIGN §2: 20 turns per user per 10 minutes, counted in Postgres. */
export const RATE_LIMIT = { turns: 20, windowMs: 10 * 60_000 };
/** AI_DESIGN §2: the last 12 turns (a user message and its reply each) go back to the model. */
export const HISTORY_TURNS = 12;

/** A stored message, before the assistant hydrates its blocks. */
export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: Date;
  text: string | null;
  blocks: AssistantBlock[] | null;
}

/** What the orchestrator reports about a finished turn. */
export interface FinishedTurn {
  blocks: AssistantBlock[];
  model: string;
  promptVersion: string;
  outcome: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ConversationsDeps {
  db: Db;
  clock: Clock;
  booking: BookingService;
}

const Id = z.uuid();

/** What the assistant's prepare_* tools hand over (T5.3 maps tool arguments onto this). */
export const NewProposal = z.discriminatedUnion('kind', [
  z.object({ conversationId: Id, kind: z.literal('create'), draft: z.unknown() }),
  z.object({
    conversationId: Id,
    kind: z.literal('modify'),
    itemId: Id,
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    quantity: z.int().nullable(),
  }),
  z.object({ conversationId: Id, kind: z.literal('cancel'), itemId: Id }),
]);
export type NewProposal = z.input<typeof NewProposal>;

/** Stored payloads, by kind. */
const ModifyPayload = z.object({
  itemId: Id,
  ifVersion: z.int().min(1),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  quantity: z.int().nullable(),
});
const CancelPayload = z.object({ itemId: Id });

/** Booking reads and writes made from a proposal are marked as coming from the assistant. */
const viaAssistant = (ctx: RequestContext): RequestContext => ({ ...ctx, actor: 'assistant' });

export function conversationsService(deps: ConversationsDeps) {
  const { db, clock, booking } = deps;
  const repo = conversationsRepository(db);
  const idem: Idempotency = idempotency(db);

  /** Minimal for T5.2; the conversation API and messages come with T5.6. */
  async function startConversation(ctx: RequestContext, title = ''): Promise<{ id: string }> {
    const row = await repo.createConversation({
      orgId: ctx.orgId,
      userId: ctx.userId,
      title,
      now: clock.now(),
    });
    return { id: row.id };
  }

  async function createConversation(
    ctx: RequestContext,
    body: unknown,
  ): Promise<ConversationSummary> {
    const { title } = CreateConversationRequest.parse(body ?? {});
    const row = await repo.createConversation({
      orgId: ctx.orgId,
      userId: ctx.userId,
      title: title ?? '',
      now: clock.now(),
    });
    return toSummary(row);
  }

  async function listConversations(ctx: RequestContext): Promise<ConversationList> {
    return { items: (await repo.listConversations(ctx.orgId, ctx.userId, 50)).map(toSummary) };
  }

  /**
   * Starts a turn (T5.6): checks the per-user rate limit and stores the user's message, under a
   * per-user lock so parallel requests can't both slip under the limit. Returns the earlier
   * messages for the model's history. A refused turn stores nothing.
   */
  async function beginTurn(
    ctx: RequestContext,
    conversationId: string,
    text: string,
  ): Promise<{ history: StoredMessage[] }> {
    const now = clock.now();
    return db.$transaction(async (tx) => {
      const r = conversationsRepository(tx);
      const conv = await r.findConversation(ctx.orgId, ctx.userId, conversationId);
      if (!conv) throw notFound('Conversation');
      await r.lockUserTurns(ctx.userId);
      const recent = await r.userMessagesSince(
        ctx.orgId,
        ctx.userId,
        new Date(now.getTime() - RATE_LIMIT.windowMs),
      );
      if (recent.length >= RATE_LIMIT.turns) {
        const freesAt = recent[0]!.createdAt.getTime() + RATE_LIMIT.windowMs;
        const retryAfterSeconds = Math.max(1, Math.ceil((freesAt - now.getTime()) / 1000));
        throw new AppError(
          'RATE_LIMITED',
          `You've sent a lot of messages. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
          { retryAfterSeconds },
        );
      }
      const history = await r.recentMessages(ctx.orgId, conversationId, HISTORY_TURNS * 2);
      await r.insertMessage({
        orgId: ctx.orgId,
        userId: ctx.userId,
        conversationId,
        role: 'user',
        content: { text },
        now,
      });
      await r.touchConversation(
        ctx.orgId,
        conversationId,
        now,
        conv.title === '' ? text.slice(0, 80) : undefined,
      );
      return { history: history.map(toStored) };
    });
  }

  /** Stores the assistant's reply: its blocks (ids only) and the turn's model, outcome and tokens. */
  async function finishTurn(
    ctx: RequestContext,
    conversationId: string,
    turn: FinishedTurn,
  ): Promise<{ id: string }> {
    const now = clock.now();
    const row = await repo.insertMessage({
      orgId: ctx.orgId,
      userId: ctx.userId,
      conversationId,
      role: 'assistant',
      content: { blocks: turn.blocks as never },
      now,
      model: turn.model,
      promptVersion: turn.promptVersion,
      outcome: turn.outcome,
      tokensIn: turn.inputTokens,
      tokensOut: turn.outputTokens,
    });
    await repo.touchConversation(ctx.orgId, conversationId, now);
    return { id: row.id };
  }

  /** The conversation and its messages as stored; the assistant hydrates the blocks. */
  async function getConversation(ctx: RequestContext, id: string) {
    const conv = await repo.findConversation(ctx.orgId, ctx.userId, id);
    if (!conv) throw notFound('Conversation');
    const rows = await repo.recentMessages(ctx.orgId, id, 200);
    return { summary: toSummary(conv), messages: rows.map(toStored) };
  }

  /**
   * Stores what the assistant prepared. Nothing is booked, held or charged (ADR-0010). The checks
   * here (the user's own conversation and item, bookable resources) run again on confirm.
   */
  async function createProposal(ctx: RequestContext, input: unknown): Promise<AssistantProposal> {
    const p = NewProposal.parse(input);
    const now = clock.now();
    if (!(await repo.findConversation(ctx.orgId, ctx.userId, p.conversationId)))
      throw notFound('Conversation');

    let payload: object;
    let preview: BookingPreview | null = null;
    if (p.kind === 'create') {
      const draft = BookingDraft.parse(p.draft);
      if (draft.override) {
        throw validationFailed('The assistant cannot override bookings', [
          { path: ['draft', 'override'], message: 'Not allowed in a proposal' },
        ]);
      }
      const wire: ProposalDraft = {
        title: draft.title,
        notes: draft.notes,
        budgetGroupId: draft.budgetGroupId ?? null,
        items: draft.items.map((i) => ({
          resourceId: i.resourceId,
          startsAt: i.startsAt.toISOString(),
          endsAt: i.endsAt.toISOString(),
          quantity: i.quantity,
        })),
      };
      // A resource the user can't book is a 404 here, as in the manual flow (D21).
      preview = await booking.preview(viaAssistant(ctx), toDraftBody(wire));
      payload = wire;
    } else {
      const item = await booking.getItem(ctx, p.itemId);
      if (p.kind === 'modify') {
        const change = { startsAt: p.startsAt, endsAt: p.endsAt, quantity: p.quantity };
        // Same rules as a manual change (minute times, something to change); confirm re-checks.
        ModifyItemRequest.parse({ ifVersion: item.version, ...withoutNulls(change) });
        payload = { itemId: item.id, ifVersion: item.version, ...change };
      } else {
        payload = { itemId: item.id };
      }
    }

    const row = await repo.insertProposal({
      orgId: ctx.orgId,
      userId: ctx.userId,
      conversationId: p.conversationId,
      kind: p.kind,
      payload: payload as never,
      preview: preview as never,
      now,
      expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
    });
    return toProposal(row, now);
  }

  async function getProposal(ctx: RequestContext, id: string): Promise<AssistantProposal> {
    const row = await repo.findProposal(ctx.orgId, ctx.userId, id);
    if (!row) throw notFound('Proposal');
    return toProposal(row, clock.now());
  }

  /**
   * The user pressed Confirm. Goes through the same booking service as the manual flow, with the
   * user's own context. Once only: a new booking uses an idempotency key derived from the proposal,
   * a change carries the item's version, and a confirmed proposal replays its result.
   */
  async function confirm(
    ctx: RequestContext,
    id: string,
    body: unknown,
    key: string | undefined,
  ): Promise<{ status: number; body: BookingRequest }> {
    idem.require(key);
    // Validated here, merged below in wire form: the booking service parses the draft itself.
    const { edits: parsedEdits } = ConfirmProposalRequest.parse(body ?? {});
    const edits = parsedEdits && (body as { edits: Record<string, unknown> }).edits;
    const row = await repo.findProposal(ctx.orgId, ctx.userId, id);
    if (!row) throw notFound('Proposal');
    const now = clock.now();

    if (row.status === 'confirmed') return replay(ctx, row);
    if (row.status === 'discarded') throw invalidState('This proposal was discarded');
    if (row.status === 'expired' || row.expiresAt <= now) {
      await repo.transition(ctx.orgId, row.id, ['open'], 'expired', now);
      throw invalidState('This proposal has expired. Ask the assistant to prepare it again.');
    }
    if (edits && row.kind !== 'create') {
      throw validationFailed('Only a new booking can be edited before confirming', [
        { path: ['edits'], message: 'Not allowed for a change or cancellation' },
      ]);
    }

    let status = 200;
    let requestId: string;
    try {
      if (row.kind === 'create') {
        const draft = { ...toDraftBody(ProposalDraft.parse(row.payload)), ...edits };
        const res = await booking.create(viaAssistant(ctx), draft, `proposal:${row.id}`);
        status = res.status;
        requestId = (res.body as BookingRequest).id;
      } else if (row.kind === 'modify') {
        const m = ModifyPayload.parse(row.payload);
        const { itemId, ...change } = m;
        const item = await booking.modify(viaAssistant(ctx), itemId, withoutNulls(change));
        requestId = item.requestId;
      } else {
        const c = CancelPayload.parse(row.payload);
        const item = await booking.cancelItem(viaAssistant(ctx), c.itemId, {
          reason: 'cancelled via the assistant',
        });
        requestId = item.requestId;
      }
    } catch (err) {
      // A parallel confirm of the same proposal may have won; then this one replays its result.
      const fresh = await repo.findProposal(ctx.orgId, ctx.userId, id);
      if (fresh?.status === 'confirmed') return replay(ctx, fresh);
      throw err;
    }

    // Recorded whatever the status became meanwhile: the booking exists, so this is the truth.
    await repo.transition(
      ctx.orgId,
      row.id,
      ['open', 'expired', 'discarded'],
      'confirmed',
      clock.now(),
      requestId,
    );
    return { status, body: await booking.get(ctx, requestId) };
  }

  async function discard(ctx: RequestContext, id: string): Promise<AssistantProposal> {
    const row = await repo.findProposal(ctx.orgId, ctx.userId, id);
    if (!row) throw notFound('Proposal');
    const now = clock.now();
    if (row.status === 'confirmed') throw invalidState('This proposal was already confirmed');
    if (row.status === 'open') {
      const to = row.expiresAt <= now ? 'expired' : 'discarded';
      await repo.transition(ctx.orgId, row.id, ['open'], to, now);
    }
    const fresh = (await repo.findProposal(ctx.orgId, ctx.userId, id))!;
    if (fresh.status === 'confirmed') throw invalidState('This proposal was already confirmed');
    return toProposal(fresh, now);
  }

  async function replay(ctx: RequestContext, row: ProposalRow) {
    return { status: 200, body: await booking.get(ctx, row.resultRequestId!) };
  }

  return {
    startConversation,
    createConversation,
    listConversations,
    beginTurn,
    finishTurn,
    getConversation,
    createProposal,
    getProposal,
    confirm,
    discard,
  };
}

export type ConversationsService = ReturnType<typeof conversationsService>;

// -------------------------------------------------------------------- mapping
function toSummary(c: {
  id: string;
  title: string;
  createdAt: Date;
  lastActivityAt: Date;
}): ConversationSummary {
  return {
    id: c.id,
    title: c.title,
    createdAt: c.createdAt.toISOString(),
    lastActivityAt: c.lastActivityAt.toISOString(),
  };
}

const UserContent = z.object({ text: z.string() });
const AssistantContent = z.object({ blocks: z.array(z.unknown()) });

function toStored(m: {
  id: string;
  role: string;
  createdAt: Date;
  content: unknown;
}): StoredMessage {
  return m.role === 'user'
    ? {
        id: m.id,
        role: 'user',
        createdAt: m.createdAt,
        text: UserContent.parse(m.content).text,
        blocks: null,
      }
    : {
        id: m.id,
        role: 'assistant',
        createdAt: m.createdAt,
        text: null,
        // Written by finishTurn from a validated AssistantReply.
        blocks: AssistantContent.parse(m.content).blocks as AssistantBlock[],
      };
}
function toDraftBody(d: ProposalDraft) {
  return {
    title: d.title,
    notes: d.notes,
    ...(d.budgetGroupId && { budgetGroupId: d.budgetGroupId }),
    items: d.items,
  };
}

function withoutNulls<T extends Record<string, unknown>>(o: T) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as {
    [K in keyof T]?: Exclude<T[K], null>;
  };
}

function toProposal(row: ProposalRow, now: Date): AssistantProposal {
  const change =
    row.kind === 'modify'
      ? (({ itemId, startsAt, endsAt, quantity }) => ({ itemId, startsAt, endsAt, quantity }))(
          ModifyPayload.parse(row.payload),
        )
      : row.kind === 'cancel'
        ? {
            itemId: CancelPayload.parse(row.payload).itemId,
            startsAt: null,
            endsAt: null,
            quantity: null,
          }
        : null;
  return {
    id: row.id,
    conversationId: row.conversationId,
    kind: row.kind,
    status: row.status === 'open' && row.expiresAt <= now ? 'expired' : row.status,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    draft: row.kind === 'create' ? ProposalDraft.parse(row.payload) : null,
    change,
    preview: row.preview === null ? null : BookingPreview.parse(row.preview),
    resultRequestId: row.resultRequestId,
  };
}
