import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AssistantProposal, BookingItem, BookingRequest, ErrorEnvelope } from '@wb/shared';
import type { ConversationsService } from '../src/modules/conversations';
import type { RequestContext } from '../src/platform/context';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, item, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const svc = (app.locals.services as { conversations: ConversationsService }).conversations;
const err = (body: unknown) => ErrorEnvelope.parse(body).error;

/** What sign-in would build for this user (groups decide what they may book). */
const ctxOf = (u: { id: string; orgId: string }, groupIds: string[] = []): RequestContext => ({
  orgId: u.orgId,
  userId: u.id,
  roles: ['employee'],
  groupIds,
  requestId: randomUUID(),
  actor: 'user',
});

function confirm(api: ReturnType<typeof client>, id: string, body: unknown = {}) {
  return api.post(`/assistant/proposals/${id}/confirm`, body, { 'idempotency-key': randomUUID() });
}

async function world() {
  const w = await bookingWorld();
  const ctx = ctxOf(w.user, [w.group.id]);
  const conv = await svc.startConversation(ctx);
  const propose = (items = [item(w.roomA.id, at(5, 10), at(5, 11))], title = 'Standup') =>
    svc.createProposal(ctx, { conversationId: conv.id, kind: 'create', draft: { title, items } });
  return { ...w, ctx, conv, api: client(app, w.user), propose };
}

// ------------------------------------------------------------------------- database
describe('assistant_proposals constraints (T5.2)', () => {
  async function rowWorld() {
    const org = await createOrg();
    const user = await createUser(org.id);
    const conv = await db.assistantConversation.create({
      data: { orgId: org.id, userId: user.id },
    });
    const base = {
      orgId: org.id,
      userId: user.id,
      conversationId: conv.id,
      kind: 'create' as const,
      payload: { title: 'x' },
      createdAt: new Date(NOW),
      expiresAt: new Date(Date.parse(NOW) + 60_000),
    };
    return { org, user, conv, base };
  }

  it('a confirmed proposal names its booking, and only a confirmed one does', async () => {
    const { org, user, base } = await rowWorld();
    await expect(
      db.assistantProposal.create({ data: { ...base, status: 'confirmed' } }),
    ).rejects.toThrow('assistant_proposals_result_only_if_confirmed');
    const req = await db.bookingRequest.create({
      data: { orgId: org.id, requesterId: user.id, title: 'x' },
    });
    await expect(
      db.assistantProposal.create({ data: { ...base, resultRequestId: req.id } }),
    ).rejects.toThrow('assistant_proposals_result_only_if_confirmed');
    await expect(
      db.assistantProposal.create({
        data: { ...base, status: 'confirmed', resultRequestId: req.id },
      }),
    ).resolves.toBeTruthy();
  });

  it('rejects a non-object payload, a preview on a change and an expiry before creation', async () => {
    const { base } = await rowWorld();
    await expect(
      db.assistantProposal.create({ data: { ...base, payload: [1, 2] } }),
    ).rejects.toThrow('assistant_proposals_payload_is_object');
    await expect(
      db.assistantProposal.create({ data: { ...base, kind: 'cancel', preview: { items: [] } } }),
    ).rejects.toThrow('assistant_proposals_preview_only_for_create');
    await expect(
      db.assistantProposal.create({ data: { ...base, expiresAt: base.createdAt } }),
    ).rejects.toThrow('assistant_proposals_expires_after_created');
  });

  it("a proposal belongs to its conversation's owner, in the same organisation", async () => {
    const { org, base } = await rowWorld();
    const someoneElse = await createUser(org.id);
    await expect(
      db.assistantProposal.create({ data: { ...base, userId: someoneElse.id } }),
    ).rejects.toThrow(/foreign key|Foreign key/);
    const other = await createOrg();
    const stranger = await createUser(other.id);
    await expect(
      db.assistantProposal.create({ data: { ...base, orgId: other.id, userId: stranger.id } }),
    ).rejects.toThrow(/foreign key|Foreign key/);
  });
});

// ---------------------------------------------------------------------- create
describe('preparing a proposal', () => {
  it('stores the draft and its preview, books and charges nothing, expires in 30 minutes', async () => {
    const w = await world();
    const ledgerBefore = await db.budgetLedgerEntry.count();
    const p = await w.propose([
      item(w.roomA.id, at(5, 10), at(5, 11)),
      item(w.coffee.id, at(5, 10), at(5, 10, 30), 4),
    ]);
    expect(p).toMatchObject({
      kind: 'create',
      status: 'open',
      resultRequestId: null,
      change: null,
    });
    expect(p.expiresAt).toBe(new Date(Date.parse(NOW) + 30 * 60_000).toISOString());
    expect(p.draft!.items).toHaveLength(2);
    expect(p.preview!.canSubmit).toBe(true);
    expect(p.preview!.total.amountMinor).toBe(3600);
    expect(await db.bookingItem.count()).toBe(0);
    expect(await db.budgetLedgerEntry.count()).toBe(ledgerBefore);
    expect(await svc.getProposal(w.ctx, p.id)).toEqual(p);
  });

  it('refuses a resource the user may not book (404) and an override', async () => {
    const w = await world();
    await expect(w.propose([item(w.car.id, at(5, 10), at(5, 11))])).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      svc.createProposal(w.ctx, {
        conversationId: w.conv.id,
        kind: 'create',
        draft: { title: 't', override: true, items: [item(w.roomA.id, at(5, 10), at(5, 11))] },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await db.assistantProposal.count()).toBe(0);
  });

  it("someone else's conversation or item is a 404", async () => {
    const w = await world();
    const otherCtx = ctxOf(w.other, [w.group.id]);
    await expect(
      svc.createProposal(otherCtx, {
        conversationId: w.conv.id,
        kind: 'create',
        draft: { title: 't', items: [item(w.roomA.id, at(5, 10), at(5, 11))] },
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const booked = BookingRequest.parse(
      (await w.api.book({ title: 'mine', items: [item(w.roomA.id, at(5, 10), at(5, 11))] })).body,
    );
    const otherConv = await svc.startConversation(otherCtx);
    await expect(
      svc.createProposal(otherCtx, {
        conversationId: otherConv.id,
        kind: 'cancel',
        itemId: booked.items[0]!.id,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

// --------------------------------------------------------------------- confirm
describe('POST /assistant/proposals/:id/confirm', () => {
  it('books through the booking service, marked as from the assistant; replays return it', async () => {
    const w = await world();
    const p = await w.propose();
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(201);
    const booked = BookingRequest.parse(res.body);
    expect(booked).toMatchObject({ title: 'Standup', source: 'assistant' });
    expect(booked.items[0]).toMatchObject({ status: 'confirmed', startsAt: at(5, 10) });
    expect(AssistantProposal.parse(await svc.getProposal(w.ctx, p.id))).toMatchObject({
      status: 'confirmed',
      resultRequestId: booked.id,
    });

    // Another click, another key, even different edits: the same booking, nothing new.
    const again = await confirm(w.api, p.id, { edits: { title: 'Other' } });
    expect(again.status).toBe(200);
    expect(BookingRequest.parse(again.body).id).toBe(booked.id);
    expect(await db.bookingRequest.count()).toBe(1);
  });

  it('five confirms at once make exactly one booking', async () => {
    const w = await world();
    // Catering has no slot limit, so nothing but the proposal's own key stops a duplicate.
    const p = await w.propose([item(w.coffee.id, at(5, 10), at(5, 10, 30), 2)]);
    const all = await Promise.all(Array.from({ length: 5 }, () => confirm(w.api, p.id)));
    // The winner is 201; the others replay it (201 from the booking's own key, or 200 once confirmed).
    expect(all.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(all.map((r) => (r.body as { id: string }).id)).size).toBe(1);
    expect(await db.bookingRequest.count()).toBe(1);
    expect(await db.bookingItem.count()).toBe(1);
  });

  it('applies edits to a new booking; override is not an edit', async () => {
    const w = await world();
    const p = await w.propose();
    const bad = await confirm(w.api, p.id, { edits: { override: true } });
    expect(bad.status).toBe(400);
    const res = await confirm(w.api, p.id, {
      edits: { title: 'Planning', items: [item(w.roomB.id, at(5, 14), at(5, 15))] },
    });
    expect(res.status).toBe(201);
    const booked = BookingRequest.parse(res.body);
    expect(booked.title).toBe('Planning');
    expect(booked.items[0]!.resource.id).toBe(w.roomB.id);
  });

  it('a slot taken since the proposal is a 409, and the proposal stays open to edit', async () => {
    const w = await world();
    const p = await w.propose();
    const taken = await client(app, w.other).book({
      title: 'first',
      items: [item(w.roomA.id, at(5, 10), at(5, 11))],
    });
    expect(taken.status).toBe(201);
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('BOOKING_CONFLICT');
    expect((await svc.getProposal(w.ctx, p.id)).status).toBe('open');
    const moved = await confirm(w.api, p.id, {
      edits: { items: [item(w.roomB.id, at(5, 10), at(5, 11))] },
    });
    expect(moved.status).toBe(201);
  });

  it('after 30 minutes it has expired: 409, nothing booked', async () => {
    const w = await world();
    const p = await w.propose();
    clock.advance(30 * 60_000);
    expect((await svc.getProposal(w.ctx, p.id)).status).toBe('expired');
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('INVALID_STATE');
    expect((await db.assistantProposal.findUnique({ where: { id: p.id } }))!.status).toBe(
      'expired',
    );
    expect(await db.bookingRequest.count()).toBe(0);
  });

  it('needs an Idempotency-Key', async () => {
    const w = await world();
    const p = await w.propose();
    const res = await w.api.post(`/assistant/proposals/${p.id}/confirm`, {});
    expect(res.status).toBe(400);
    expect(await db.bookingRequest.count()).toBe(0);
  });

  it("another user's or organisation's proposal is a 404, for confirm and discard", async () => {
    const w = await world();
    const p = await w.propose();
    const other = client(app, w.other);
    expect((await confirm(other, p.id)).status).toBe(404);
    expect((await other.post(`/assistant/proposals/${p.id}/discard`)).status).toBe(404);
    const org2 = await createOrg();
    const stranger = client(app, await createUser(org2.id));
    expect((await confirm(stranger, p.id)).status).toBe(404);
    expect((await stranger.post(`/assistant/proposals/${p.id}/discard`)).status).toBe(404);
    expect((await confirm(w.api, randomUUID())).status).toBe(404);
    expect((await svc.getProposal(w.ctx, p.id)).status).toBe('open');
  });
});

// --------------------------------------------------------------------- discard
describe('POST /assistant/proposals/:id/discard', () => {
  it('discards an open proposal, which then cannot be confirmed; a confirmed one cannot be discarded', async () => {
    const w = await world();
    const p = await w.propose();
    const d = await w.api.post(`/assistant/proposals/${p.id}/discard`);
    expect(d.status).toBe(200);
    expect(AssistantProposal.parse(d.body).status).toBe('discarded');
    expect((await w.api.post(`/assistant/proposals/${p.id}/discard`)).status).toBe(200);
    const c = await confirm(w.api, p.id);
    expect(c.status).toBe(409);
    expect(await db.bookingRequest.count()).toBe(0);

    const q = await w.propose();
    expect((await confirm(w.api, q.id)).status).toBe(201);
    const late = await w.api.post(`/assistant/proposals/${q.id}/discard`);
    expect(late.status).toBe(409);
    expect(err(late.body).code).toBe('INVALID_STATE');
  });
});

// ------------------------------------------------------------- change and cancel
describe('change and cancel proposals', () => {
  async function booked(w: Awaited<ReturnType<typeof world>>) {
    const r = BookingRequest.parse(
      (await w.api.book({ title: 'Mine', items: [item(w.roomA.id, at(5, 10), at(5, 11))] })).body,
    );
    return r.items[0]!;
  }

  it('moves the item on confirm, pinned to the version it was proposed against', async () => {
    const w = await world();
    const it0 = await booked(w);
    const p = await svc.createProposal(w.ctx, {
      conversationId: w.conv.id,
      kind: 'modify',
      itemId: it0.id,
      startsAt: at(5, 15),
      endsAt: at(5, 16),
      quantity: null,
    });
    expect(p).toMatchObject({ kind: 'modify', preview: null, draft: null });
    expect(p.change).toEqual({
      itemId: it0.id,
      startsAt: at(5, 15),
      endsAt: at(5, 16),
      quantity: null,
    });
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(200);
    const after = BookingRequest.parse(res.body).items.find((i) => i.status === 'confirmed')!;
    expect(after.startsAt).toBe(at(5, 15));
    expect((await svc.getProposal(w.ctx, p.id)).status).toBe('confirmed');
  });

  it('a change made by hand since the proposal wins: 409 VERSION_CONFLICT', async () => {
    const w = await world();
    const it0 = await booked(w);
    const p = await svc.createProposal(w.ctx, {
      conversationId: w.conv.id,
      kind: 'modify',
      itemId: it0.id,
      startsAt: at(5, 15),
      endsAt: at(5, 16),
      quantity: null,
    });
    const manual = await w.api.patch(`/booking-items/${it0.id}`, {
      ifVersion: it0.version,
      startsAt: at(5, 12),
      endsAt: at(5, 13),
    });
    expect(BookingItem.parse(manual.body).startsAt).toBe(at(5, 12));
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(409);
    expect(err(res.body).code).toBe('VERSION_CONFLICT');
    expect((await svc.getProposal(w.ctx, p.id)).status).toBe('open');
  });

  it('a change needs something to change, and refuses edits on confirm', async () => {
    const w = await world();
    const it0 = await booked(w);
    await expect(
      svc.createProposal(w.ctx, {
        conversationId: w.conv.id,
        kind: 'modify',
        itemId: it0.id,
        startsAt: null,
        endsAt: null,
        quantity: null,
      }),
    ).rejects.toThrow();
    const p = await svc.createProposal(w.ctx, {
      conversationId: w.conv.id,
      kind: 'cancel',
      itemId: it0.id,
    });
    expect((await confirm(w.api, p.id, { edits: { title: 'x' } })).status).toBe(400);
  });

  it('cancels the item on confirm; a second confirm replays', async () => {
    const w = await world();
    const it0 = await booked(w);
    const p = await svc.createProposal(w.ctx, {
      conversationId: w.conv.id,
      kind: 'cancel',
      itemId: it0.id,
    });
    const res = await confirm(w.api, p.id);
    expect(res.status).toBe(200);
    expect(BookingRequest.parse(res.body).items[0]!.status).toBe('cancelled');
    const again = await confirm(w.api, p.id);
    expect(again.status).toBe(200);
    expect(BookingRequest.parse(again.body).id).toBe(it0.requestId);
  });
});
