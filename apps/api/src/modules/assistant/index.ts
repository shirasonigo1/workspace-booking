import type { Logger } from 'pino';
import type { Clock } from '../../platform/clock';
import type { ModelClient } from './model';
import { orchestrator } from './orchestrator';
import { assistantTools, type ToolDeps } from './tools';

/**
 * The assistant (AI_DESIGN): orchestrator and tools. It reaches data only through services
 * (ADR-0010; lint-enforced, T5.9). Without a model (OPENAI_* unset) there is no orchestrator.
 */
export function createAssistantModule(
  deps: Omit<ToolDeps, 'logger'> & { model: ModelClient | null; clock: Clock; logger: Logger },
) {
  const tools = assistantTools(deps);
  const orch = deps.model
    ? orchestrator({ model: deps.model, tools, clock: deps.clock, logger: deps.logger })
    : null;
  return { tools, orchestrator: orch };
}

export { openAiModelClient, type ModelClient, type ModelItem, type ModelRequest } from './model';
export type { Orchestrator, TurnInput, TurnResult } from './orchestrator';
export { PROMPT_VERSION, type Profile } from './prompts';
