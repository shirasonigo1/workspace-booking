import { describe, expect, it } from 'vitest';
import { ErrorEnvelope } from './errors';

describe('ErrorEnvelope', () => {
  it('parses a valid envelope', () => {
    const body = { error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'r1' } };
    expect(ErrorEnvelope.parse(body)).toEqual(body);
  });

  it('rejects an unknown code', () => {
    expect(ErrorEnvelope.safeParse({ error: { code: 'NOPE', message: 'x' } }).success).toBe(false);
  });
});
