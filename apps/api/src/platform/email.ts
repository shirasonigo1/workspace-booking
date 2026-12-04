import type { Logger } from 'pino';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** D26: Gmail later (M7). Until then every environment uses this mock, which only logs. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export function createMockEmailSender(logger: Logger): EmailSender {
  return {
    async send(message) {
      // The address is personal data: log only its domain at info level.
      const domain = message.to.split('@')[1] ?? '?';
      logger.info({ toDomain: domain, subject: message.subject }, 'mock email sent');
      logger.debug({ email: message }, 'mock email body');
    },
  };
}
