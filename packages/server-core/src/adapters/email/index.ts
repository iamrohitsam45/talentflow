import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import type { Env } from '../../config/env';
import type { Logger } from '../../lib/logger';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; contentType: string; content: string }[];
}
export interface EmailAdapter {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

export class SesEmail implements EmailAdapter {
  readonly name = 'ses';
  private readonly client: SESv2Client;
  constructor(
    region: string,
    private readonly from: string,
  ) {
    this.client = new SESv2Client({ region });
  }
  async send(m: EmailMessage) {
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        Destination: { ToAddresses: [m.to] },
        Content: {
          Simple: {
            Subject: { Data: m.subject, Charset: 'UTF-8' },
            Body: { Text: { Data: m.text, Charset: 'UTF-8' }, Html: { Data: m.html, Charset: 'UTF-8' } },
            Attachments: m.attachments?.map((a) => ({
              FileName: a.filename,
              ContentType: a.contentType,
              RawContent: Buffer.from(a.content),
              ContentDisposition: 'ATTACHMENT' as const,
            })),
          },
        },
      }),
    );
  }
}

/** Keeps messages in memory and logs only that one was sent. Nothing leaves the machine. */
export class MockEmail implements EmailAdapter {
  readonly name = 'mock';
  readonly sent: EmailMessage[] = [];
  failNext = 0;
  constructor(private readonly logger?: Logger) {}
  async send(m: EmailMessage) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('Simulated email outage');
    }
    this.sent.push(m);
    if (this.sent.length > 200) this.sent.shift();
    this.logger?.info({ subject: m.subject }, 'mock email sent (nothing was delivered)');
  }
}
export const createEmail = (env: Env, logger: Logger): EmailAdapter =>
  env.EMAIL_DRIVER === 'ses' ? new SesEmail(env.AWS_REGION, env.EMAIL_FROM) : new MockEmail(logger);
