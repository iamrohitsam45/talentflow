import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const optional = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug']).default('info'),
    API_PORT: z.coerce.number().default(4000),
    WEB_ORIGIN: z.url().default('http://localhost:5173'),
    API_PUBLIC_URL: z.url().default('http://localhost:5173'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

    MONGODB_URI: z.string().default('mongodb://localhost:27017/talentflow?replicaSet=rs0&directConnection=true'),
    MONGODB_MAX_POOL: z.coerce.number().default(20),
    REDIS_URL: optional,

    /** `dev` issues local tokens without Clerk. It refuses to run in production. */
    AUTH_MODE: z.enum(['clerk', 'dev']).default('dev'),
    DEV_AUTH_SECRET: z.string().min(16).default('local-development-only-secret'),
    CLERK_SECRET_KEY: optional,
    CLERK_PUBLISHABLE_KEY: optional,
    CLERK_WEBHOOK_SECRET: optional,

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().default('.storage'),
    SIGNING_SECRET: z.string().min(16).default('local-development-only-signing'),
    AWS_REGION: z.string().default('ap-south-1'),
    S3_BUCKET: optional,
    S3_KMS_KEY_ID: optional,
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().min(30).max(900).default(120),
    MULTER_MAX_MB: z.coerce.number().min(1).max(20).default(5),

    QUEUE_DRIVER: z.enum(['bullmq', 'sqs', 'memory']).default('bullmq'),
    SQS_QUEUE_URL: optional,

    EMAIL_DRIVER: z.enum(['mock', 'ses']).default('mock'),
    EMAIL_FROM: z.string().default('TalentFlow AI <no-reply@talentflow.example>'),

    SCANNER_DRIVER: z.enum(['heuristic', 'clamav']).default('heuristic'),
    CLAMAV_HOST: z.string().default('localhost'),
    CLAMAV_PORT: z.coerce.number().default(3310),

    AI_PROVIDER: z.enum(['mock', 'anthropic', 'openai']).default('mock'),
    ANTHROPIC_API_KEY: optional,
    ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-6'),
    OPENAI_API_KEY: optional,
    OPENAI_MODEL: optional,
    AI_TIMEOUT_MS: z.coerce.number().default(60_000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

    DELETION_GRACE_DAYS: z.coerce.number().int().min(0).default(14),
    RATE_LIMIT_ENABLED: bool.default(true),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(5),
  })
  .superRefine((env, ctx) => {
    const need = (condition: boolean, path: string, message: string) => {
      if (!condition) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    if (env.NODE_ENV === 'production') {
      need(env.AUTH_MODE === 'clerk', 'AUTH_MODE', 'Development auth cannot run in production');
      need(!env.SIGNING_SECRET.startsWith('local-development'), 'SIGNING_SECRET', 'Set a unique signing secret');
      need(env.SCANNER_DRIVER === 'clamav', 'SCANNER_DRIVER', 'Production requires a real malware scanner');
      need(env.QUEUE_DRIVER !== 'memory', 'QUEUE_DRIVER', 'The memory queue loses jobs on restart');
      need(Boolean(env.REDIS_URL), 'REDIS_URL', 'Redis is required for rate limits and real-time fan-out');
    }
    if (env.AUTH_MODE === 'clerk') {
      need(Boolean(env.CLERK_SECRET_KEY), 'CLERK_SECRET_KEY', 'Required when AUTH_MODE=clerk');
      need(Boolean(env.CLERK_PUBLISHABLE_KEY), 'CLERK_PUBLISHABLE_KEY', 'Required when AUTH_MODE=clerk');
    }
    if (env.STORAGE_DRIVER === 's3') need(Boolean(env.S3_BUCKET), 'S3_BUCKET', 'Required when STORAGE_DRIVER=s3');
    if (env.QUEUE_DRIVER === 'sqs') need(Boolean(env.SQS_QUEUE_URL), 'SQS_QUEUE_URL', 'Required when QUEUE_DRIVER=sqs');
    if (env.QUEUE_DRIVER === 'bullmq') need(Boolean(env.REDIS_URL), 'REDIS_URL', 'Required when QUEUE_DRIVER=bullmq');
    if (env.AI_PROVIDER === 'anthropic') need(Boolean(env.ANTHROPIC_API_KEY), 'ANTHROPIC_API_KEY', 'Required');
    if (env.AI_PROVIDER === 'openai') {
      need(Boolean(env.OPENAI_API_KEY), 'OPENAI_API_KEY', 'Required');
      need(Boolean(env.OPENAI_MODEL), 'OPENAI_MODEL', 'Required');
    }
  });

export type Env = z.output<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    // Names and messages only. Values may be secrets.
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
