import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { toolDefinitions } from '@wb/shared';
import type { ModelClient, ModelItem, ModelRequest } from '../src/modules/assistant/model';
import {
  INVALID_TEXT,
  MAX_ROUNDS,
  orchestrator,
  ROUNDS_TEXT,
  UNAVAILABLE_TEXT,
} from '../src/modules/assistant/orchestrator';
import { PROMPT_VERSION } from '../src/modules/assistant/prompts';
import type { AssistantTools } from '../src/modules/assistant/tools';
import type { ConversationsService } from '../src/modules/conversations';
import type { RequestContext } from '../src/platform/context';
import { createLogger } from '../src/platform/logger';
import { buildTestApp, fakeClock } from './helpers/app';
import { at, bookingWorld, NOW } from './helpers/booking';
import { closeDb, db, resetData } from './helpers/db';

beforeEach(resetData);
afterAll(closeDb);
const clock = fakeClock(NOW);
const { app } = buildTestApp({ clock });
beforeEach(() => clock.set(NOW));
const services = app.locals.services as {
  conversations: ConversationsService;
  assistantTools: AssistantTools;
};

// ------------------------------------------------------------- scripted model
type Step = (req: ModelRequest) => ModelItem[] | Promise<ModelItem[]>;
const call = (name: string, args: unknown, callId: string = randomUUID()): ModelItem => ({
  type: 'function_call',
  id: `fc_${callId}`,
  call_id: callId,
  name,
  arguments: JSON.stringify(args),
});
const message = (text: string): ModelItem => ({
  type: 'message',
  role: 'assistant',
  content: [{ type: 'output_text', text }],
});
const reply = (blocks: unknown[]) => message(JSON.stringify({ blocks }));
/** The function_call_output for a call id in what the model was sent. */
const toolOutput = (req: ModelRequest, callId: string) =>
  JSON.parse(
    String(
      req.input.find((i) => i.type === 'function_call_output' && i.call_id === callId)!.output,
    ),
  );

function scripted(steps: Step[]) {
  const requests: ModelRequest[] = [];
  const model: ModelClient = {
    model: 'fake-model',
    async respond(req) {
      requests.push({ ...req, input: [...req.input] });
      const step = steps.shift();
      if (!step) throw new Error('script ran out');
      return { output: await step(req), usage: { inputTokens: 100, outputTokens: 10 } };
    },
  };
  return { model, requests };
}

async function world(steps: Step[], opts: { timeoutMs?: number } = {}) {
  const w = await bookingWorld();
  const ctx: RequestContext = {
    orgId: w.org.id,
    userId: w.user.id,
    roles: ['employee'],
    groupIds: [w.group.id],
    requestId: randomUUID(),
    actor: 'user',
  };
  const conv = await services.conversations.startConversation(ctx);
  const lines: string[] = [];
  const logger = createLogger(
    'debug',
    new Writable({
      write(chunk, _e, cb) {
        lines.push(chunk.toString());
        cb();
      },
    }),
  );
  const fake = scripted(steps);
  const orch = orchestrator({
    model: fake.model,
    tools: services.assistantTools,
    clock,
    logger,
    ...(opts.timeoutMs && { timeoutMs: opts.timeoutMs }),
  });
  const turn = (text: string) =>
    orch.runTurn({
      ctx,
      conversationId: conv.id,
      text,
      profile: { orgName: 'Acme', displayName: 'Dana', timezone: 'Europe/London' },
    });
  return { ...w, ctx, conv, fake, turn, logs: () => lines.join('') };
}

describe('orchestrator (T5.4)', () => {
  it('search → prepare → reply: tool results go back to the model; the proposal is stored', async () => {
    let roomId = '';
    const w = await world([
      () => [
        call(
          'search_available_resources',
          {
            typeId: '00000000-0000-0000-0000-000000000000', // replaced below
            locationId: null,
            startsAt: at(5, 10),
            endsAt: at(5, 11),
            quantity: null,
            minCapacity: 6,
          },
          'c1',
        ),
      ],
      (req) => {
        roomId = toolOutput(req, 'c1').resources[0].id;
        return [
          call(
            'prepare_booking_proposal',
            {
              title: 'Team sync',
              items: [
                { resourceId: roomId, startsAt: at(5, 10), endsAt: at(5, 11), quantity: null },
              ],
              budgetGroupId: null,
            },
            'c2',
          ),
        ];
      },
      (req) => [
        reply([
          { type: 'text', markdown: "I've prepared Room A for 10:00–11:00." },
          { type: 'booking_proposal', proposalId: toolOutput(req, 'c2').proposalId },
        ]),
      ],
    ]);
    // The search needs the real type id; patch the first scripted call's arguments.
    const first = w.fake.model.respond.bind(w.fake.model);
    let patched = false;
    w.fake.model.respond = async (req) => {
      const res = await first(req);
      if (!patched) {
        patched = true;
        const fc = res.output[0]!;
        fc.arguments = String(fc.arguments).replace(
          '00000000-0000-0000-0000-000000000000',
          w.roomT.id,
        );
      }
      return res;
    };

    const res = await w.turn('Room for 6 tomorrow at 10 for an hour');
    expect(res.outcome).toBe('ok');
    expect(res.rounds).toBe(3);
    expect(res.toolCalls).toEqual([
      { name: 'search_available_resources', ok: true },
      { name: 'prepare_booking_proposal', ok: true },
    ]);
    expect(res.usage).toEqual({ inputTokens: 300, outputTokens: 30 });
    expect(res.model).toBe('fake-model');
    expect(res.promptVersion).toBe(PROMPT_VERSION);
    expect(roomId).toBe(w.roomA.id);

    const proposalId = (res.blocks[1] as { proposalId: string }).proposalId;
    const p = await db.assistantProposal.findUniqueOrThrow({ where: { id: proposalId } });
    expect(p).toMatchObject({ conversationId: w.conv.id, status: 'open' });
    expect(await db.bookingRequest.count()).toBe(0);

    // Every output item went back on the next call, in order, followed by its tool output.
    const second = w.fake.requests[1]!.input;
    expect(second.map((i) => i.type ?? i.role)).toEqual([
      'user',
      'function_call',
      'function_call_output',
    ]);
    expect(second[1]!.call_id).toBe('c1');
    expect(res.items.map((i) => i.type ?? i.role)).toEqual([
      'user',
      'function_call',
      'function_call_output',
      'function_call',
      'function_call_output',
      'message',
    ]);
  });

  it('sends the instructions, the strict tools and the reply schema', async () => {
    const w = await world([() => [reply([{ type: 'text', markdown: 'Hi' }])]]);
    await w.turn('hello');
    const req = w.fake.requests[0]!;
    expect(req.instructions).toContain('Acme');
    expect(req.instructions).toContain('Monday, 4 March 2030 at 09:00');
    expect(req.instructions).toContain('Europe/London');
    expect(req.tools.map((t) => t.name)).toEqual(toolDefinitions().map((t) => t.name));
    expect(req.tools.every((t) => t.strict)).toBe(true);
    expect(req.format.name).toBe('assistant_reply');
  });

  it('runs parallel tool calls and answers each by its call id; tool errors go back to the model', async () => {
    const w = await world([
      () => [
        call('list_resource_types', {}, 'a'),
        call('explain_policy', { resourceId: randomUUID() }, 'b'),
        call('preview_booking', { title: 'x', items: [], budgetGroupId: null }, 'c'),
      ],
      (req) => {
        expect(toolOutput(req, 'a').types).toHaveLength(3);
        expect(toolOutput(req, 'b')).toMatchObject({ canBook: false });
        expect(toolOutput(req, 'c')).toMatchObject({ error: { code: 'INVALID_ARGUMENTS' } });
        return [reply([{ type: 'text', markdown: 'ok' }])];
      },
    ]);
    const res = await w.turn('what can I book?');
    expect(res.outcome).toBe('ok');
    expect(res.toolCalls.map((t) => t.ok)).toEqual([true, true, false]);
  });

  it('an invalid reply is retried once with the error, then answered', async () => {
    const w = await world([
      () => [message('not json')],
      (req) => {
        const last = req.input.at(-1)!;
        expect(last.role).toBe('developer');
        expect(String(last.content)).toContain('not JSON');
        return [reply([{ type: 'text', markdown: 'Fixed' }])];
      },
    ]);
    const res = await w.turn('hi');
    expect(res).toMatchObject({ outcome: 'ok', blocks: [{ type: 'text', markdown: 'Fixed' }] });
  });

  it('a second invalid reply ends in a fallback text', async () => {
    const w = await world([
      () => [reply([{ type: 'booking_proposal', proposalId: 'not-a-uuid' }])],
      () => [reply([])],
    ]);
    const res = await w.turn('hi');
    expect(res).toMatchObject({
      outcome: 'invalid_reply',
      blocks: [{ type: 'text', markdown: INVALID_TEXT }],
    });
  });

  it(`stops after ${MAX_ROUNDS} rounds`, async () => {
    const w = await world(Array.from({ length: 10 }, () => () => [call('get_my_budgets', {})]));
    const res = await w.turn('loop forever');
    expect(res).toMatchObject({ outcome: 'too_many_rounds', rounds: MAX_ROUNDS });
    expect(res.blocks).toEqual([{ type: 'text', markdown: ROUNDS_TEXT }]);
    expect(w.fake.requests).toHaveLength(MAX_ROUNDS);
  });

  it('a failing model (5xx, timeout) gives the "book manually" fallback', async () => {
    const w = await world([
      () => {
        throw Object.assign(new Error('Internal server error'), { status: 500 });
      },
    ]);
    const res = await w.turn('hi');
    expect(res).toMatchObject({
      outcome: 'unavailable',
      blocks: [{ type: 'text', markdown: UNAVAILABLE_TEXT }],
    });

    const slow = await world(
      [
        (req) =>
          new Promise((_, reject) =>
            req.signal.addEventListener('abort', () => reject(new Error('aborted'))),
          ),
      ],
      { timeoutMs: 50 },
    );
    expect((await slow.turn('hi')).outcome).toBe('unavailable');
  });

  it("logs counts, never the user's words or the model's reply", async () => {
    const w = await world([() => [reply([{ type: 'text', markdown: 'SECRET-REPLY' }])]]);
    await w.turn('my SECRET-QUESTION');
    const logs = w.logs();
    expect(logs).toContain('assistant turn');
    expect(logs).toContain('"outputTokens":10');
    expect(logs).not.toContain('SECRET');
  });

  it("can't reach another user's proposal: hard rules still hold through the model", async () => {
    const w = await world([
      () => [
        call(
          'prepare_change_proposal',
          { kind: 'cancel', itemId: randomUUID(), startsAt: null, endsAt: null, quantity: null },
          'x',
        ),
      ],
      (req) => {
        expect(toolOutput(req, 'x')).toMatchObject({ error: { code: 'NOT_FOUND' } });
        return [reply([{ type: 'text', markdown: "I can't find that booking." }])];
      },
    ]);
    expect((await w.turn('cancel booking 123')).outcome).toBe('ok');
    expect(await db.assistantProposal.count()).toBe(0);
  });
});
