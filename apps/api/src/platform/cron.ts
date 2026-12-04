import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { Logger } from 'pino';
import { AppError, notFound } from './errors';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Scheduled jobs, called by Vercel Cron with `Authorization: Bearer <CRON_SECRET>` (T3.5).
 * No secret configured → 404, so the endpoint can't be called at all. Jobs only tidy up:
 * correctness never depends on them running (ADR-0015).
 */
export function cronRoutes(
  secret: string | null,
  jobs: Record<string, () => Promise<unknown>>,
  logger: Logger,
): Router {
  const router = Router();
  router.get('/internal/cron/:job', async (req, res) => {
    const job = jobs[req.params.job];
    if (!secret || !job) throw notFound('Route');
    const given = req.get('authorization') ?? '';
    // Compare digests so the comparison takes the same time whatever the input length.
    if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
      throw new AppError('UNAUTHENTICATED', 'Missing or invalid cron secret');
    }
    const result = await job();
    logger.info({ job: req.params.job, result }, 'cron job done');
    res.json({ job: req.params.job, result });
  });
  return router;
}
