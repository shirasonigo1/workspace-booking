import request from 'supertest';
import type { Express } from 'express';
import { signToken } from './auth';

/** Supertest calls authenticated as the given (linked) user. */
export function as(app: Express, user: { authSubject: string | null }) {
  const auth = async () => `Bearer ${await signToken({ sub: user.authSubject! })}`;
  return {
    get: async (path: string) =>
      request(app)
        .get(`/api/v1${path}`)
        .set('authorization', await auth()),
    del: async (path: string) =>
      request(app)
        .delete(`/api/v1${path}`)
        .set('authorization', await auth()),
    post: async (path: string, body: unknown = {}) =>
      request(app)
        .post(`/api/v1${path}`)
        .set('authorization', await auth())
        .send(body as object),
    patch: async (path: string, body: unknown) =>
      request(app)
        .patch(`/api/v1${path}`)
        .set('authorization', await auth())
        .send(body as object),
    put: async (path: string, body: unknown) =>
      request(app)
        .put(`/api/v1${path}`)
        .set('authorization', await auth())
        .send(body as object),
  };
}
