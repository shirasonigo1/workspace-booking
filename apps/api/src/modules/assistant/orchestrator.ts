import {
  type AssistantBlock,
  AssistantReply,
  toolDefinitions,
  toStrictJsonSchema,
} from '@wb/shared';
import type { Logger } from 'pino';
import type { Clock } from '../../platform/clock';
import type { RequestContext } from '../../platform/context';
import { functionCalls, type ModelClient, type ModelItem, outputText } from './model';
import { PROMPT_VERSION, type Profile, systemInstructions } from './prompts';
import type { AssistantTools } from './tools';

/** AI_DESIGN §2. */
export const MAX_ROUNDS = 6;
export const TURN_TIMEOUT_MS = 30_000;

export const UNAVAILABLE_TEXT =
  'The assistant is unavailable right now. You can [book manually](/book) in the meantime.';
export const ROUNDS_TEXT =
  "I couldn't finish that. Try narrowing it down, or [book manually](/book).";
export const INVALID_TEXT =
  "Sorry, I couldn't put that answer together. Please try again, or [book manually](/book).";

export interface TurnInput {
  ctx: RequestContext;
  conversationId: string;
  text: string;
  profile: Profile;
  /** What the user is looking at in the app, if anything. */
  page?: { kind: 'resource' | 'booking'; id: string } | null;
  /** Earlier turns' items, oldest first (persisted from T5.6). */
  history?: ModelItem[];
}

export type TurnOutcome = 'ok' | 'unavailable' | 'too_many_rounds' | 'invalid_reply';

export interface TurnResult {
  blocks: AssistantBlock[];
  outcome: TurnOutcome;
  /** This turn's items (the user message, model output, tool outputs), for history. */
  items: ModelItem[];
  toolCalls: { name: string; ok: boolean }[];
  rounds: number;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  promptVersion: string;
}

export interface OrchestratorDeps {
  model: ModelClient;
  tools: AssistantTools;
  clock: Clock;
  logger: Logger;
  /** Overridable in tests. */
  timeoutMs?: number;
}

const FORMAT = { name: 'assistant_reply', schema: toStrictJsonSchema(AssistantReply) };
const TOOLS = toolDefinitions();

/**
 * One user turn (T5.4): call the model; run any tool calls it makes and send the results back;
 * repeat until it answers with blocks or a limit is reached. The answer is validated against
 * `AssistantReply` (one retry with the validation errors). Every failure ends in a text block the
 * user can act on; manual booking never depends on this.
 */
export function orchestrator(deps: OrchestratorDeps) {
  const { model, tools, clock, logger } = deps;

  async function runTurn(input: TurnInput): Promise<TurnResult> {
    const now = clock.now();
    const instructions = systemInstructions(input.profile, now, input.page ?? null);
    const history = input.history ?? [];
    const items: ModelItem[] = [{ role: 'user', content: input.text }];
    const toolCalls: TurnResult['toolCalls'] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), deps.timeoutMs ?? TURN_TIMEOUT_MS);
    let rounds = 0;
    let retried = false;

    const done = (outcome: TurnOutcome, blocks: AssistantBlock[]): TurnResult => {
      const result = {
        blocks,
        outcome,
        items,
        toolCalls,
        rounds,
        usage,
        model: model.model,
        promptVersion: PROMPT_VERSION,
      };
      // Counts only: prompts and replies are never logged at info level (CLAUDE.md rule 10).
      logger.info(
        {
          requestId: input.ctx.requestId,
          conversationId: input.conversationId,
          outcome,
          rounds,
          tools: toolCalls.length,
          ...usage,
          model: model.model,
          promptVersion: PROMPT_VERSION,
        },
        'assistant turn',
      );
      return result;
    };
    const text = (markdown: string): AssistantBlock[] => [{ type: 'text', markdown }];

    try {
      while (rounds < MAX_ROUNDS) {
        rounds += 1;
        let res;
        try {
          res = await model.respond({
            instructions,
            input: [...history, ...items],
            tools: TOOLS,
            format: FORMAT,
            signal: abort.signal,
          });
        } catch (err) {
          logger.warn(
            {
              err: errorSummary(err),
              requestId: input.ctx.requestId,
              aborted: abort.signal.aborted,
            },
            'assistant model call failed',
          );
          return done('unavailable', text(UNAVAILABLE_TEXT));
        }
        usage.inputTokens += res.usage.inputTokens;
        usage.outputTokens += res.usage.outputTokens;
        // Every output item goes back next time, in order (store: false; see model.ts).
        items.push(...res.output);

        const calls = functionCalls(res.output);
        if (calls.length > 0) {
          const outcomes = await Promise.all(
            calls.map((c) =>
              tools.run(input.ctx, { conversationId: input.conversationId }, c.name, c.arguments),
            ),
          );
          calls.forEach((c, i) => {
            toolCalls.push({ name: c.name, ok: outcomes[i]!.ok });
            items.push({
              type: 'function_call_output',
              call_id: c.callId,
              output: JSON.stringify(outcomes[i]!.result),
            });
          });
          if (abort.signal.aborted) return done('unavailable', text(UNAVAILABLE_TEXT));
          continue;
        }

        const reply = parseReply(outputText(res.output));
        if (reply.ok) return done('ok', reply.blocks);
        if (retried) return done('invalid_reply', text(INVALID_TEXT));
        retried = true;
        items.push({
          role: 'developer',
          content: `Your last answer was not valid assistant_reply JSON (${reply.error}). Answer again with valid JSON only.`,
        });
      }
      return done('too_many_rounds', text(ROUNDS_TEXT));
    } finally {
      clearTimeout(timer);
    }
  }

  return { runTurn };
}

export type Orchestrator = ReturnType<typeof orchestrator>;

function parseReply(
  raw: string | null,
): { ok: true; blocks: AssistantBlock[] } | { ok: false; error: string } {
  if (raw === null) return { ok: false, error: 'no message text' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'not JSON' };
  }
  const parsed = AssistantReply.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { ok: false, error: `${first?.path.join('.') || '(root)'}: ${first?.message}` };
  }
  return { ok: true, blocks: parsed.data.blocks };
}

/** Enough to diagnose, never the request or response bodies. */
function errorSummary(err: unknown) {
  if (err instanceof Error) {
    const e = err as Error & { status?: number; requestID?: string };
    return {
      name: e.name,
      message: e.message.slice(0, 200),
      status: e.status,
      requestId: e.requestID,
    };
  }
  return { name: 'unknown' };
}
