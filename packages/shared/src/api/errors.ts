import { z } from 'zod';

export const ErrorCode = z.enum([
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'BOOKING_CONFLICT',
  'VERSION_CONFLICT',
  'IDEMPOTENCY_MISMATCH',
  'INVALID_STATE',
  'POLICY_DENIED',
  'RATE_LIMITED',
  'INTERNAL',
  /** The assistant is switched off or its model is unreachable; manual booking still works. */
  'UNAVAILABLE',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** The single error shape every API error uses (API.md §1). */
export const ErrorEnvelope = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
