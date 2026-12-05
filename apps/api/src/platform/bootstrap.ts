import { loadConfig } from './config';
import { createLogger } from './logger';
import { createDb } from './db';
import { createE2EVerifier, createSupabaseVerifier } from './auth';
import { createApp } from '../http/app';
import { openAiModelClient } from '../modules/assistant';

/** Builds the app from environment variables. Shared by main.ts (listen) and index.ts (Vercel). */
export function createAppFromEnv() {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const db = createDb(config.databaseUrl);
  const verifier = config.auth.e2eJwks
    ? createE2EVerifier(config.auth.e2eJwks)
    : createSupabaseVerifier(config.auth);
  if (config.auth.e2eJwks) {
    logger.warn(
      'TEST-ONLY SIGN-IN IS ON (E2E_AUTH_JWKS). Supabase sign-in is off. Never use this outside the local smoke test.',
    );
  }
  if (config.openaiHalfSet) {
    logger.warn('The assistant is off: set both OPENAI_API_KEY and OPENAI_MODEL to turn it on.');
  }
  const app = createApp({
    db,
    verifier,
    logger,
    cronSecret: config.cronSecret,
    assistantModel: config.openai ? openAiModelClient(config.openai) : null,
  });
  return { app, config, logger, db };
}
