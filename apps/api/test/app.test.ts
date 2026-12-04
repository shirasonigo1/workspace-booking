import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { ErrorEnvelope } from '@wb/shared';
import { buildTestApp } from './helpers/app';
import { closeDb } from './helpers/db';

const { app } = buildTestApp();
afterAll(closeDb);

describe('platform endpoints', () => {
  it('GET /healthz → 200', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /readyz → 200 when DB is reachable and migrations are applied', async () => {
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(200);
  });

  it('unknown route → 404 error envelope with request id', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('malformed JSON → 400 VALIDATION_FAILED', async () => {
    const res = await request(app)
      .post('/api/v1/me')
      .set('content-type', 'application/json')
      .send('{"bad json');
    expect(res.status).toBe(400);
    expect(ErrorEnvelope.parse(res.body).error.code).toBe('VALIDATION_FAILED');
  });
});
