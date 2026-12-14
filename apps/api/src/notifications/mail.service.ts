import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { APP_ENV, AppEnv } from '../config/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/**
 * Adds timeouts and a small connection pool, so a batch of reminders queues instead of opening
 * a connection each. nodemailer reads these from the URL; anything already there wins.
 * connectionTimeout covers everything up to the end of TLS, so it is longer than greetingTimeout.
 */
export function withSmtpDefaults(smtpUrl: string, others: Record<string, string> = {}): string {
  const url = new URL(smtpUrl);
  const defaults: Record<string, string> = { pool: 'true', maxConnections: '5', connectionTimeout: '30000', greetingTimeout: '10000', socketTimeout: '30000', ...others };
  for (const [key, value] of Object.entries(defaults)) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  return url.toString();
}

/**
 * `send` never fails or delays the request that triggered it: a delivery error is logged. `deliver`
 * waits for the mail server's answer, for jobs that try again. In tests (MAIL_TRANSPORT=memory) messages are kept in `sent` for assertions.
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter?: Transporter;
  /** For large attachments: a server may check one for viruses for minutes before it answers. */
  private readonly patient?: Transporter;
  /** For hundreds of messages at once, so that sign-in codes do not wait behind them. */
  private readonly bulk?: Transporter;
  readonly sent: Mail[] = [];

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {
    if (env.mailTransport === 'smtp') {
      this.transporter = createTransport(withSmtpDefaults(env.smtpUrl!));
      this.patient = createTransport(withSmtpDefaults(env.smtpUrl!, { maxConnections: '1', socketTimeout: '600000' }));
      this.bulk = createTransport(withSmtpDefaults(env.smtpUrl!, { maxConnections: '2' }));
    }
  }

  onModuleDestroy() {
    this.transporter?.close();
    this.patient?.close();
    this.bulk?.close();
  }

  send(mail: Mail, { bulk = false } = {}): Promise<void> {
    // Sent in the background: a slow or unreachable mail server never holds up the request.
    this.deliver(mail, { bulk }).catch((e: unknown) => {
      this.logger.error(`Could not send "${mail.subject}" to ${mail.to}: ${String(e)}`);
    });
    return Promise.resolve();
  }

  /** Resolves once the mail server has accepted the message, and fails if it does not. */
  async deliver(mail: Mail, { patient = false, bulk = false } = {}): Promise<void> {
    if (this.env.mailTransport === 'memory') {
      this.sent.push(mail);
    } else if (this.env.mailTransport === 'log') {
      const files = mail.attachments?.map((a) => `\nAttached: ${a.filename}`).join('') ?? '';
      this.logger.log(`Mail to ${mail.to}: ${mail.subject}\n${mail.text}${files}`);
    } else {
      await (patient ? this.patient! : bulk ? this.bulk! : this.transporter!).sendMail({ from: this.env.mailFrom, ...mail });
    }
  }
}

/**
 * Whether the mail server refused this address or message, and may well take the next one. Anything
 * else, such as no connection, a failed sign-in or a refused sender, concerns the server itself.
 */
export function isAboutOneMessage(e: unknown): boolean {
  const { code, command, responseCode } = (e ?? {}) as { code?: string; command?: string; responseCode?: number };
  // 421 means the server is closing down, whatever it was asked.
  if (responseCode === 421) return false;
  return code === 'EMESSAGE' || (code === 'EENVELOPE' && (command === 'RCPT TO' || command === 'API'));
}
