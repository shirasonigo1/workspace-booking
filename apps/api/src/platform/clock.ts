/** Injected wherever "now" matters, so tests control time (CLAUDE.md rule 5). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
