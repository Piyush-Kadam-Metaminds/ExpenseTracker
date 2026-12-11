import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { APP_ENV, AppEnv } from '../config/env';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends mail without ever failing the request that triggered it: a delivery error is logged.
 * In tests (MAIL_TRANSPORT=memory) messages are kept in `sent` for assertions.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter?: Transporter;
  readonly sent: Mail[] = [];

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {
    if (env.mailTransport === 'smtp') this.transporter = createTransport(env.smtpUrl);
  }

  async send(mail: Mail): Promise<void> {
    if (this.env.mailTransport === 'memory') {
      this.sent.push(mail);
      return;
    }
    if (this.env.mailTransport === 'log') {
      this.logger.log(`Mail to ${mail.to}: ${mail.subject}\n${mail.text}`);
      return;
    }
    try {
      await this.transporter!.sendMail({ from: this.env.mailFrom, ...mail });
    } catch (e) {
      this.logger.error(`Could not send "${mail.subject}" to ${mail.to}: ${String(e)}`);
    }
  }
}
