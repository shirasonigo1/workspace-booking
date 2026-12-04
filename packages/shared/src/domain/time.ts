import { z } from 'zod';

/** An IANA time zone name the runtime knows, e.g. "Europe/London". */
export const TimeZone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Unknown time zone (use an IANA name such as Europe/London)' },
);
