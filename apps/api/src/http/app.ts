import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { ErrorEnvelope } from '@wb/shared';
import { authenticate, type TokenVerifier } from '../platform/auth';
import { AppError, notFound } from '../platform/errors';
import { isDatabaseReady, isForeignKeyViolation, type Db } from '../platform/db';
import { createMockEmailSender, type EmailSender } from '../platform/email';
import { Prisma } from '../generated/prisma/client';
import { createIdentityModule } from '../modules/identity';
import { createPolicyModule } from '../modules/policy';
import { createCatalogModule } from '../modules/catalog';
import { createNotificationsModule } from '../modules/notifications';
import { createBookingModule } from '../modules/booking';
import { cronRoutes } from '../platform/cron';
import { createAuditModule } from '../modules/audit';
import { approvalsRoutes, createApprovalsModule } from '../modules/approvals';
import { budgetRoutes, createBudgetModule } from '../modules/budget';
import { createConversationsModule } from '../modules/conversations';
import { createAssistantModule, type ModelClient } from '../modules/assistant';
import { type Clock, systemClock } from '../platform/clock';
import { type Background, createOutbox, detachedBackground } from '../platform/outbox';

export interface AppDeps {
  db: Db;
  verifier: TokenVerifier;
  logger: Logger;
  email?: EmailSender;
  clock?: Clock;
  /** Runs work after the response (outbox delivery). Tests pass a collector to await it. */
  background?: Background;
  /** Bearer secret for /internal/cron/* (T3.5); null disables those routes. */
  cronSecret?: string | null;
  /** The assistant's model (OPENAI_*); null or absent → no assistant. Tests pass a scripted fake. */
  assistantModel?: ModelClient | null;
}

export function createApp({
  db,
  verifier,
  logger,
  email,
  clock = systemClock,
  background,
  cronSecret = null,
  assistantModel = null,
}: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/readyz', async (_req, res) => {
    const ready = await isDatabaseReady(db);
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' });
  });

  const identity = createIdentityModule(db, email ?? createMockEmailSender(logger));
  const policy = createPolicyModule(db);
  const catalog = createCatalogModule(db, policy.service);
  const notifications = createNotificationsModule(db, clock);
  const outbox = createOutbox(db, { ...notifications.service.handlers }, clock, logger);
  const runLater = background ?? detachedBackground(logger);
  const approvals = createApprovalsModule(db);
  const budget = createBudgetModule({ db, clock, groupsOf: identity.service.groupsOf });
  const booking = createBookingModule({
    db,
    clock,
    catalog: catalog.service,
    policy: policy.service,
    approvals: approvals.service,
    budget: budget.service,
    adminIds: identity.service.activeAdminIds,
    contextFor: identity.service.contextFor,
    afterCommit: () => runLater(async () => void (await outbox.drain())),
  });
  const conversations = createConversationsModule({ db, clock, booking: booking.service });
  const audit = createAuditModule(db);
  const assistant = createAssistantModule({
    catalog: catalog.service,
    booking: booking.service,
    budget: budget.service,
    policy: policy.service,
    conversations: conversations.service,
    audit: audit.service,
    identity: identity.service,
    model: assistantModel,
    clock,
    logger,
  });
  // For tests that drive services directly (proposals and tools have no route of their own).
  app.locals.services = {
    conversations: conversations.service,
    assistantTools: assistant.tools,
    orchestrator: assistant.orchestrator,
    hydrator: assistant.hydrator,
  };

  const api = express.Router();
  // Before authenticate: the scheduler has its own secret, not a user token.
  api.use(
    cronRoutes(
      cronSecret,
      {
        // Awaited here, not left to the background: a serverless function may stop after replying.
        daily: async () => ({
          ...(await booking.service.tidyExpiredHolds()),
          delivered: await outbox.drain(1000),
        }),
      },
      logger,
    ),
  );
  api.use(authenticate(verifier, identity.service.resolveContext, logger));
  api.use(identity.routes);
  api.use(policy.routes);
  api.use(catalog.routes);
  api.use(booking.routes);
  api.use(approvalsRoutes(booking.service));
  api.use(budgetRoutes(budget.service));
  api.use(audit.routes);
  api.use(notifications.routes);
  api.use(conversations.routes);
  api.use(assistant.routes);
  app.use('/api/v1', api);

  app.use((_req, _res) => {
    throw notFound('Route');
  });
  app.use(errorHandler(logger));
  return app;
}

function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const requestId = String(req.id ?? '');
    let status: number;
    let body: ErrorEnvelope;

    if (err instanceof AppError) {
      status = err.status;
      body = { error: { code: err.code, message: err.message, details: err.details, requestId } };
    } else if (err instanceof ZodError) {
      status = 400;
      body = {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          details: { issues: err.issues.map((i) => ({ path: i.path, message: i.message })) },
          requestId,
        },
      };
    } else if (isForeignKeyViolation(err)) {
      // Safety net: services validate references first, but a concurrent delete can still race.
      status = 409;
      body = {
        error: {
          code: 'INVALID_STATE',
          message: 'A referenced record no longer exists',
          requestId,
        },
      };
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      status = 404;
      body = { error: { code: 'NOT_FOUND', message: 'Not found', requestId } };
    } else if (isBodyParserError(err)) {
      status = 400;
      body = { error: { code: 'VALIDATION_FAILED', message: 'Malformed JSON body', requestId } };
    } else {
      logger.error({ err, requestId }, 'unhandled error');
      status = 500;
      body = { error: { code: 'INTERNAL', message: 'Something went wrong', requestId } };
    }
    res.status(status).json(body);
  };
}

function isBodyParserError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type: unknown }).type === 'entity.parse.failed'
  );
}
