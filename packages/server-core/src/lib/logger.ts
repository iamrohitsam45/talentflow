import pino, { type Logger } from 'pino';

export type { Logger };

/** Fields that could carry credentials or candidate data are removed even if someone logs them by mistake. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["svix-signature"]',
  'res.headers["set-cookie"]',
  ...[
    'token',
    'password',
    'secret',
    'email',
    'phone',
    'text',
    'body',
    'resumeText',
    'coverLetter',
    'extracted',
  ].flatMap((k) => [k, `*.${k}`]),
];

export function createLogger(name: string, level: string): Logger {
  return pino({ name, level, redact: { paths: REDACT_PATHS, censor: '[redacted]' } });
}
