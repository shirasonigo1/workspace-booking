import { z } from 'zod';

/**
 * Test-only sign-in for the Playwright smoke test (TASKS T2.10). It's allowed only when every
 * one of these holds, and the API refuses to start otherwise:
 *  - not production, and not running on Vercel;
 *  - the database is on this machine (or the compose `db` service) and its name ends in `_e2e`.
 * The value is a public JWK set; the matching private key exists only in the test run.
 */
const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'db']);
export function e2eAuthProblems(env: {
  NODE_ENV?: string;
  VERCEL?: string;
  DATABASE_URL?: string;
}): string[] {
  const problems: string[] = [];
  if (env.NODE_ENV === 'production') problems.push('NODE_ENV is production');
  if (env.VERCEL) problems.push('running on Vercel');
  let url: URL | null;
  try {
    url = env.DATABASE_URL ? new URL(env.DATABASE_URL) : null;
  } catch {
    url = null;
  }
  if (!url || !LOCAL_DB_HOSTS.has(url.hostname))
    problems.push('DATABASE_URL is not a local database');
  if (!url || !/^\/[A-Za-z0-9_]+_e2e$/.test(url.pathname)) {
    problems.push("DATABASE_URL's database name does not end in _e2e");
  }
  return problems;
}

const PublicJwks = z.object({
  keys: z
    .array(
      z
        .looseObject({ kty: z.string() })
        // A private key here would mean the secret half leaked into the API's environment.
        .refine((k) => !('d' in k), 'E2E_AUTH_JWKS must hold public keys only'),
    )
    .min(1),
});

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z
      .string({ error: 'DATABASE_URL is required' })
      .min(1, 'DATABASE_URL is required'),
    SUPABASE_URL: z.url(
      'SUPABASE_URL must be your Supabase project URL, e.g. https://xyz.supabase.co',
    ),
    SUPABASE_JWKS_URL: z.union([z.url(), z.literal('')]).optional(),
    AUTH_AUDIENCE: z.string().min(1).default('authenticated'),
    VERCEL: z.string().optional(),
    E2E_AUTH_JWKS: z.string().optional(),
    /** Bearer secret for the daily job (T3.5). Unset → the job's endpoint doesn't exist. */
    CRON_SECRET: z
      .string()
      .min(32, 'CRON_SECRET must be at least 32 characters')
      .optional()
      .or(z.literal('').transform(() => undefined)),
    /** The assistant (M5) runs only when both are set; there is no default model (T5.8 picks one). */
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z.string().optional(),
    OPENAI_REASONING_EFFORT: z
      .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
      .optional()
      .or(z.literal('').transform(() => undefined)),
  })
  .superRefine((env, ctx) => {
    if (!env.E2E_AUTH_JWKS) return;
    for (const p of e2eAuthProblems(env)) {
      ctx.addIssue({
        code: 'custom',
        path: ['E2E_AUTH_JWKS'],
        message: `test-only sign-in refused: ${p}`,
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.E2E_AUTH_JWKS);
    } catch {
      parsed = null;
    }
    const jwks = PublicJwks.safeParse(parsed);
    if (!jwks.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['E2E_AUTH_JWKS'],
        message: jwks.error.issues[0]?.message.includes('public keys only')
          ? 'E2E_AUTH_JWKS must hold public keys only'
          : 'E2E_AUTH_JWKS must be a JSON web key set',
      });
    }
  })
  .transform((env) => {
    const base = env.SUPABASE_URL.replace(/\/+$/, '');
    return {
      nodeEnv: env.NODE_ENV,
      port: env.PORT,
      logLevel: env.LOG_LEVEL,
      databaseUrl: env.DATABASE_URL,
      cronSecret: env.CRON_SECRET ?? null,
      openai:
        env.OPENAI_API_KEY && env.OPENAI_MODEL
          ? {
              apiKey: env.OPENAI_API_KEY,
              model: env.OPENAI_MODEL,
              reasoningEffort: env.OPENAI_REASONING_EFFORT ?? null,
            }
          : null,
      /** Only one of the two is set: the app starts, without the assistant, and says why. */
      openaiHalfSet: !env.OPENAI_API_KEY !== !env.OPENAI_MODEL,
      auth: {
        issuer: `${base}/auth/v1`,
        audience: env.AUTH_AUDIENCE,
        jwksUrl: env.SUPABASE_JWKS_URL || `${base}/auth/v1/.well-known/jwks.json`,
        /** Set only when every e2eAuthProblems() check passed (see superRefine above). */
        e2eJwks: env.E2E_AUTH_JWKS
          ? (JSON.parse(env.E2E_AUTH_JWKS) as { keys: Record<string, unknown>[] })
          : null,
      },
    };
  });

export type Config = z.output<typeof EnvSchema>;

export class ConfigError extends Error {}

/** Parse and validate the environment once at startup; fail fast with every problem listed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`,
    );
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}\nSee docs/ENVIRONMENT.md.`);
  }
  return result.data;
}
