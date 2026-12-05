import { Writable } from 'node:stream';
import { afterEach } from 'vitest';
import { createApp } from '../../src/http/app';
import type { ModelClient } from '../../src/modules/assistant/model';
import type { Clock } from '../../src/platform/clock';
import { createLogger } from '../../src/platform/logger';
import { db } from './db';
import { testVerifier } from './auth';

/** A clock the test moves by hand. */
export function fakeClock(start: string | Date) {
  let now = new Date(start);
  return {
    now: () => new Date(now),
    set: (d: string | Date) => void (now = new Date(d)),
    advance: (ms: number) => void (now = new Date(now.getTime() + ms)),
  } satisfies Clock & Record<string, unknown>;
}

/**
 * App wired to the test DB and test key; every log line is captured for assertions.
 * Background work (outbox delivery) is collected so tests can `await settle()` before asserting on it.
 */
export function buildTestApp(
  opts: { clock?: Clock; cronSecret?: string; assistantModel?: ModelClient } = {},
) {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const pending: Promise<void>[] = [];
  const app = createApp({
    db,
    verifier: testVerifier,
    logger: createLogger('debug', sink),
    ...(opts.clock && { clock: opts.clock }),
    ...(opts.cronSecret && { cronSecret: opts.cronSecret }),
    ...(opts.assistantModel && { assistantModel: opts.assistantModel }),
    background: (task) => void pending.push(task()),
  });
  const settle = async () => {
    while (pending.length > 0) await Promise.allSettled(pending.splice(0));
  };
  // Background work left running would race the next test's TRUNCATE (deadlock).
  afterEach(settle);
  return { app, logs: () => lines.join(''), settle };
}
