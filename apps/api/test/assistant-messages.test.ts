import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ConversationDetail,
  ConversationList,
  ConversationSummary,
  ErrorEnvelope,
  SendMessageResponse,
} from '@wb/shared';
import type { ModelClient, ModelItem, ModelRequest } from '../src/modules/assistant/model';
import { PROMPT_VERSION } from '../src/modules/assistant/prompts';
import { RATE_LIMIT } from '../src/modules/conversations';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, client, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';
import { createOrg, createUser } from './helpers/factory';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);

// A model whose answers each test scripts; every request is kept for assertions.
type Step = (req: ModelRequest) => ModelItem[];
let script: Step[] = [];
const requests: ModelRequest[] = [];
const model: ModelClient = {
  model: 'fake-model',
  async respond(req) {
    requests.push({ ...req, input: [...req.input] });
    const step = script.shift() ?? (() => [reply([{ type: 'text', markdown: 'ok' }])]);
    return { output: step(req), usage: { inputTokens: 120, outputTokens: 30 } };
  },
};
const reply = (blocks: unknown[]): ModelItem => ({
  type: 'message',
  role: 'assistant',
  content: [{ type: 'output_text', text: JSON.stringify({ blocks }) }],
});
const call = (name: string, args: unknown, id: string): ModelItem => ({
  type: 'function_call',
  call_id: id,
  name,
  arguments: JSON.stringify(args),
});

const { app } = buildTestApp({ clock, assistantModel: model });
const { app: appWithoutModel } = buildTestApp({ clock });
beforeEach(() => {
  clock.set(NOW);
  script = [];
  requests.length = 0;
});
const err = (body: unknown) => ErrorEnvelope.parse(body).error;

async function world() {
  const w = await bookingWorld();
  const api = client(app, w.user);
  const conv = ConversationSummary.parse((await api.post('/assistant/conversations', {})).body);
  const send = (text: string, extra: Record<string, unknown> = {}) =>
    api.post(`/assistant/conversations/${conv.id}/messages`, { text, ...extra });
  return { ...w, api, conv, send };
}

describe('conversations (T5.6)', () => {
  it('creates and lists only the caller’s own conversations', async () => {
    const w = await world();
    const res = await w.api.post('/assistant/conversations', { title: 'Offsite' });
    expect(res.status).toBe(201);
    await client(app, w.other).post('/assistant/conversations', {});
    const list = ConversationList.parse((await w.api.get('/assistant/conversations')).body);
    expect(list.items.map((c) => c.title).sort()).toEqual(['', 'Offsite']);
    expect(
      (await w.api.post('/assistant/conversations', { title: 'x', orgId: randomUUID() })).status,
    ).toBe(400);
  });
});

describe('POST /assistant/conversations/:id/messages', () => {
  it('runs a turn: tools, a stored reply with tokens, and blocks hydrated from the database', async () => {
    const w = await world();
    script = [
      () => [
        call(
          'prepare_booking_proposal',
          {
            title: 'Sync',
            items: [
              { resourceId: w.roomA.id, startsAt: at(5, 10), endsAt: at(5, 11), quantity: null },
            ],
            budgetGroupId: null,
          },
          'c1',
        ),
      ],
      (req) => {
        const out = req.input.find((i) => i.type === 'function_call_output')!;
        const { proposalId } = JSON.parse(String(out.output));
        return [
          reply([
            { type: 'text', markdown: "I've prepared Room A." },
            { type: 'booking_proposal', proposalId },
          ]),
        ];
      },
    ];
    const res = await w.send('Room A tomorrow 10-11');
    expect(res.status).toBe(200);
    const body = SendMessageResponse.parse(res.body);
    expect(body.message.blocks[0]).toEqual({ type: 'text', markdown: "I've prepared Room A." });
    const card = body.message.blocks[1] as Extract<
      (typeof body.message.blocks)[number],
      { type: 'booking_proposal' }
    >;
    expect(card.proposal).toMatchObject({ status: 'open', draft: { title: 'Sync' } });
    expect(card.proposal.preview!.canSubmit).toBe(true);

    const rows = await db.assistantMessage.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.role)).toEqual(['user', 'assistant']);
    expect(rows[0]!.content).toEqual({ text: 'Room A tomorrow 10-11' });
    expect(rows[1]).toMatchObject({
      model: 'fake-model',
      promptVersion: PROMPT_VERSION,
      outcome: 'ok',
      tokensIn: 240,
      tokensOut: 60,
    });
    const conv = await db.assistantConversation.findUniqueOrThrow({ where: { id: w.conv.id } });
    expect(conv.title).toBe('Room A tomorrow 10-11');
  });

  it('sends earlier turns as history, the client time zone and the page being viewed', async () => {
    const w = await world();
    await w.send('first question');
    await w.send('second question', {
      clientContext: { timezone: 'Asia/Kolkata', page: { kind: 'resource', id: w.roomB.id } },
    });
    const second = requests[1]!;
    expect(second.input.map((i) => [i.role, i.content])).toEqual([
      ['user', 'first question'],
      ['assistant', JSON.stringify({ blocks: [{ type: 'text', markdown: 'ok' }] })],
      ['user', 'second question'],
    ]);
    expect(second.instructions).toContain('Asia/Kolkata');
    expect(second.instructions).toContain(`resource ${w.roomB.id}`);
  });

  it('GET /assistant/conversations/:id returns the messages with blocks hydrated now', async () => {
    const w = await world();
    script = [
      () => [
        reply([
          { type: 'resource_cards', resourceIds: [w.roomA.id], startsAt: null, endsAt: null },
        ]),
      ],
    ];
    await w.send('show me room A');
    await db.resource.update({ where: { id: w.roomA.id }, data: { name: 'Room A (renamed)' } });
    const detail = ConversationDetail.parse(
      (await w.api.get(`/assistant/conversations/${w.conv.id}`)).body,
    );
    expect(detail.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(detail.messages[0]!.text).toBe('show me room A');
    expect(detail.messages[1]!.blocks).toEqual([
      expect.objectContaining({
        type: 'resource_cards',
        resources: [expect.objectContaining({ name: 'Room A (renamed)' })],
      }),
    ]);
  });

  it("another user's or organisation's conversation is a 404, and nothing is stored or sent", async () => {
    const w = await world();
    const other = client(app, w.other);
    const org2 = await createOrg();
    const stranger = client(app, await createUser(org2.id));
    for (const c of [other, stranger]) {
      expect(
        (await c.post(`/assistant/conversations/${w.conv.id}/messages`, { text: 'hi' })).status,
      ).toBe(404);
      expect((await c.get(`/assistant/conversations/${w.conv.id}`)).status).toBe(404);
    }
    expect(await db.assistantMessage.count()).toBe(0);
    expect(requests).toHaveLength(0);
  });

  it('validates the body', async () => {
    const w = await world();
    for (const body of [
      { text: '   ' },
      { text: 'x'.repeat(2001) },
      { text: 'hi', clientContext: { timezone: 'Mars/Olympus' } },
      { text: 'hi', userId: w.other.id },
    ]) {
      const res = await w.api.post(`/assistant/conversations/${w.conv.id}/messages`, body);
      expect(res.status).toBe(400);
    }
    expect(await db.assistantMessage.count()).toBe(0);
  });

  it('without a model it answers 503 UNAVAILABLE and stores nothing', async () => {
    const w = await world();
    const res = await client(appWithoutModel, w.user).post(
      `/assistant/conversations/${w.conv.id}/messages`,
      { text: 'hi' },
    );
    expect(res.status).toBe(503);
    expect(err(res.body).code).toBe('UNAVAILABLE');
    expect(await db.assistantMessage.count()).toBe(0);
  });
});

describe('rate limit (T5.6)', () => {
  async function fill(w: Awaited<ReturnType<typeof world>>, n: number, ageMs: number) {
    for (let i = 0; i < n; i++) {
      await db.assistantMessage.create({
        data: {
          orgId: w.org.id,
          userId: w.user.id,
          conversationId: w.conv.id,
          role: 'user',
          content: { text: `old ${i}` },
          createdAt: new Date(Date.parse(NOW) - ageMs - i),
        },
      });
    }
  }

  it(`allows ${RATE_LIMIT.turns} turns per user per 10 minutes, across conversations`, async () => {
    const w = await world();
    await fill(w, RATE_LIMIT.turns, 60_000);
    const other = ConversationSummary.parse(
      (await w.api.post('/assistant/conversations', {})).body,
    );
    const res = await w.api.post(`/assistant/conversations/${other.id}/messages`, {
      text: 'one more',
    });
    expect(res.status).toBe(429);
    const e = err(res.body);
    expect(e.code).toBe('RATE_LIMITED');
    expect(e.details).toEqual({ retryAfterSeconds: 540 });
    expect(requests).toHaveLength(0);
    expect(await db.assistantMessage.count()).toBe(RATE_LIMIT.turns);

    clock.advance(9 * 60_000); // the oldest is now 10 minutes old
    expect((await w.send('now it works')).status).toBe(200);
  });

  it('parallel messages cannot slip under the limit together', async () => {
    const w = await world();
    await fill(w, RATE_LIMIT.turns - 1, 60_000);
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => w.send(`parallel ${i}`)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.status === 429)).toHaveLength(9);
    expect(await db.assistantMessage.count({ where: { role: 'user' } })).toBe(RATE_LIMIT.turns);
  });

  it("someone else's messages don't count against you", async () => {
    const w = await world();
    await fill(w, RATE_LIMIT.turns, 60_000);
    const conv = ConversationSummary.parse(
      (await client(app, w.other).post('/assistant/conversations', {})).body,
    );
    const res = await client(app, w.other).post(`/assistant/conversations/${conv.id}/messages`, {
      text: 'hi',
    });
    expect(res.status).toBe(200);
  });
});

describe('assistant_messages constraints', () => {
  async function base() {
    const org = await createOrg();
    const user = await createUser(org.id);
    const conv = await db.assistantConversation.create({
      data: { orgId: org.id, userId: user.id },
    });
    return { org, user, conv, row: { orgId: org.id, userId: user.id, conversationId: conv.id } };
  }

  it('rejects a non-object content, model fields on a user row, negative tokens, a tool row without a name', async () => {
    const { row } = await base();
    await expect(
      db.assistantMessage.create({ data: { ...row, role: 'user', content: 'hi' } }),
    ).rejects.toThrow('assistant_messages_content_is_object');
    await expect(
      db.assistantMessage.create({ data: { ...row, role: 'user', content: {}, tokensIn: 5 } }),
    ).rejects.toThrow('assistant_messages_model_fields_only_for_assistant');
    await expect(
      db.assistantMessage.create({
        data: { ...row, role: 'assistant', content: {}, tokensOut: -1 },
      }),
    ).rejects.toThrow('assistant_messages_tokens_non_negative');
    await expect(
      db.assistantMessage.create({ data: { ...row, role: 'tool', content: {} } }),
    ).rejects.toThrow('assistant_messages_tool_name_only_for_tool');
    await expect(
      db.assistantMessage.create({ data: { ...row, role: 'user', content: {}, toolName: 'x' } }),
    ).rejects.toThrow('assistant_messages_tool_name_only_for_tool');
  });

  it("a message belongs to its conversation's owner", async () => {
    const { org, row } = await base();
    const someoneElse = await createUser(org.id);
    await expect(
      db.assistantMessage.create({
        data: { ...row, userId: someoneElse.id, role: 'user', content: {} },
      }),
    ).rejects.toThrow(/foreign key|Foreign key/);
  });
});
