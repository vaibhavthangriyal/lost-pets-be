import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import nodemailer   ,                                  { Transporter } from 'nodemailer';
import { EmailService, EmailMessage }              from './email.service';

@Injectable()
export class SmtpEmailService implements EmailService {
  private readonly transporter: Transporter | null;

  constructor() {
    const host   = process.env.SMTP_HOST;
    const port   = Number(process.env.SMTP_PORT || 465);
    const secure = (process.env.SMTP_SECURE || (port === 465 ? 'true' : 'false')) === 'true';
    const user   = process.env.SMTP_USER;
    const pass   = process.env.SMTP_PASSWORD;

    if (!host || !user || !pass) {
      this.transporter = null;
      return;
    }

    this.transporter = nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
  }

  async send(message: EmailMessage): Promise<void> {
    if (!this.transporter) throw new ServiceUnavailableException('SMTP email is not configured');
    try {
      await this.transporter.sendMail({
        from   : process.env.SMTP_FROM,
        to     : message.to,
        subject: message.subject,
        text   : message.text,
        html   : message.html,
      });
    } catch (error) {
      console.error(error);
      throw new ServiceUnavailableException(`SMTP email delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
