import type { z } from 'zod';
import { ErrorEnvelope, type ErrorCode } from '@wb/shared';
import { supabase } from './supabase';
import { e2eAuth, e2eToken } from './e2e';

export interface FieldIssue {
  path: (string | number)[];
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK' | 'BAD_RESPONSE',
    message: string,
    readonly requestId?: string,
    readonly details?: unknown,
  ) {
    super(message);
  }

  /** Field-level problems from a 400, if the server sent them. */
  get issues(): FieldIssue[] {
    const d = this.details as { issues?: FieldIssue[] } | undefined;
    return Array.isArray(d?.issues) ? d.issues : [];
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

async function call<S extends z.ZodType>(
  method: Method,
  path: string,
  schema: S | null,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<z.infer<S>> {
  let token: string | null | undefined;
  if (e2eAuth) token = e2eToken();
  else {
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    token = data.session?.access_token;
  }
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Is the API running?');
  }

  if (res.status === 204) return undefined as z.infer<S>;
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = ErrorEnvelope.safeParse(json);
    if (parsed.success) {
      const e = parsed.data.error;
      throw new ApiError(res.status, e.code, e.message, e.requestId, e.details);
    }
    throw new ApiError(res.status, 'BAD_RESPONSE', `Unexpected response (${res.status})`);
  }
  if (!schema) return json as z.infer<S>;
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(res.status, 'BAD_RESPONSE', 'The server sent data in an unexpected shape');
  }
  return parsed.data;
}

export const apiGet = <S extends z.ZodType>(path: string, schema: S) => call('GET', path, schema);
export const apiPost = <S extends z.ZodType>(
  path: string,
  schema: S | null,
  body: unknown = {},
  headers: Record<string, string> = {},
) => call('POST', path, schema, body, headers);
export const apiPatch = <S extends z.ZodType>(path: string, schema: S, body: unknown) =>
  call('PATCH', path, schema, body);
export const apiPut = <S extends z.ZodType>(path: string, schema: S, body: unknown) =>
  call('PUT', path, schema, body);
export const apiDelete = (path: string) => call('DELETE', path, null);
