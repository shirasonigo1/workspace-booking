import OpenAI from 'openai';
import type { JsonSchema } from '@wb/shared';

/**
 * The model behind the assistant, as a port (T5.4): tests use a scripted fake, the app uses
 * OpenAI's Responses API. Items are passed through as the API defines them, because with
 * `store: false` every output item must go back on the next request, in order (reasoning items
 * included), checked against developers.openai.com/api/docs/guides/reasoning on 2026-12-05.
 */
export type ModelItem = Record<string, unknown> & { type?: string };

export interface ModelRequest {
  instructions: string;
  input: ModelItem[];
  tools: {
    type: 'function';
    name: string;
    description: string;
    strict: boolean;
    parameters: JsonSchema;
  }[];
  /** The final answer's JSON schema (strict structured output). */
  format: { name: string; schema: JsonSchema };
  signal: AbortSignal;
}

export interface ModelResponse {
  output: ModelItem[];
  usage: { inputTokens: number; outputTokens: number };
}

export interface ModelClient {
  readonly model: string;
  respond(req: ModelRequest): Promise<ModelResponse>;
}

export interface OpenAiSettings {
  apiKey: string;
  model: string;
  reasoningEffort: string | null;
}

/** Real adapter. One retry on top of ours; the orchestrator's own deadline aborts the call. */
export function openAiModelClient(settings: OpenAiSettings): ModelClient {
  const client = new OpenAI({ apiKey: settings.apiKey, maxRetries: 1 });
  return {
    model: settings.model,
    async respond(req) {
      const res = await client.responses.create(
        {
          model: settings.model,
          instructions: req.instructions,
          input: req.input as never,
          tools: req.tools as never,
          text: {
            format: {
              type: 'json_schema',
              name: req.format.name,
              schema: req.format.schema,
              strict: true,
            },
          },
          // We keep the conversation ourselves (AI_DESIGN §2, D25).
          store: false,
          parallel_tool_calls: true,
          ...(settings.reasoningEffort && {
            reasoning: { effort: settings.reasoningEffort as never },
          }),
        },
        { signal: req.signal },
      );
      return {
        output: res.output as unknown as ModelItem[],
        usage: {
          inputTokens: res.usage?.input_tokens ?? 0,
          outputTokens: res.usage?.output_tokens ?? 0,
        },
      };
    },
  };
}

// ------------------------------------------------------------- reading output
export interface FunctionCall {
  callId: string;
  name: string;
  arguments: string;
}

export function functionCalls(output: ModelItem[]): FunctionCall[] {
  return output
    .filter((i) => i.type === 'function_call')
    .map((i) => ({
      callId: String(i.call_id),
      name: String(i.name),
      arguments: typeof i.arguments === 'string' ? i.arguments : '',
    }));
}

/** The text of the final message, or null when there is none (or only a refusal). */
export function outputText(output: ModelItem[]): string | null {
  const parts: string[] = [];
  for (const item of output) {
    if (item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const c of item.content as { type?: string; text?: unknown }[]) {
      if (c.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
    }
  }
  return parts.length > 0 ? parts.join('') : null;
}
