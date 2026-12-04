import type { Clock } from '../../platform/clock';
import type { Db } from '../../platform/db';
import { notificationsRoutes } from './routes';
import { notificationsService } from './service';

export function createNotificationsModule(db: Db, clock: Clock) {
  const service = notificationsService(db, clock);
  return { service, routes: notificationsRoutes(service) };
}

export { NOTIFY_TOPIC, type NotifyPayload } from './service';
