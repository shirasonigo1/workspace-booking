import { bookingRoutes } from './routes';
import { type BookingDeps, bookingService } from './service';

export function createBookingModule(deps: BookingDeps) {
  const service = bookingService(deps);
  return { service, routes: bookingRoutes(service) };
}

export type { BookingService } from './service';
