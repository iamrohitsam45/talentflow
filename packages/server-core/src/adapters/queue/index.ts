import { DeleteMessageCommand, ReceiveMessageCommand, SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { PermanentJobError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

export interface JobPayloads {
  'file.scan': { fileId: string };
  'resume.process': { resumeId: string };
  'analysis.run': { analysisId: string };
  'email.send': { notificationId: string };
}
export type JobName = keyof JobPayloads;
export type JobHandlers = { [K in JobName]: (payload: JobPayloads[K]) => Promise<void> };
export const MAX_ATTEMPTS = 4;

/** Delivery is at-least-once on every driver, so handlers must be idempotent. */
export interface JobQueue {
  readonly name: string;
  enqueue<K extends JobName>(name: K, payload: JobPayloads[K]): Promise<void>;
  stats(): Promise<Record<string, number>>;
  close(): Promise<void>;
}
export interface JobConsumer {
  close(): Promise<void>;
}
const run = (handlers: JobHandlers, name: string, payload: unknown): Promise<void> => {
  const handler = handlers[name as JobName] as ((p: unknown) => Promise<void>) | undefined;
  if (!handler) throw new PermanentJobError(`Unknown job: ${name}`);
  return handler(payload);
};

/* ---- BullMQ (local, EC2) */
const QUEUE = 'talentflow';
/** Says once that Redis is unreachable and once that it is back, instead of on every retry. */
export function watchRedis(client: Redis, logger: Logger, purpose: string): Redis {
  let down = false;
  client.on('error', (e: Error & { code?: string }) => {
    if (!down) logger.error({ purpose, reason: e.code ?? e.message }, 'redis is unreachable, retrying');
    down = true;
  });
  client.on('ready', () => {
    if (down) logger.info({ purpose }, 'redis is back');
    down = false;
  });
  return client;
}
export const createRedis = (url: string, logger: Logger, purpose: string): Redis =>
  watchRedis(new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true }), logger, purpose);
const isConnectionError = (e: Error & { code?: string }) =>
  ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EPIPE'].includes(e.code ?? '') ||
  /connection is closed/i.test(e.message);

export class BullQueue implements JobQueue {
  readonly name = 'bullmq';
  private readonly queue: Queue;
  constructor(connection: Redis, logger: Logger) {
    this.queue = new Queue(QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: MAX_ATTEMPTS,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 86_400, count: 1000 },
        removeOnFail: { age: 14 * 86_400 },
      },
    });
    this.queue.on('error', (err) => {
      if (!isConnectionError(err)) logger.error({ reason: err.message }, 'queue error');
    });
  }
  async enqueue<K extends JobName>(name: K, payload: JobPayloads[K]) {
    await this.queue.add(name, payload);
  }
  stats() {
    return this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed') as Promise<Record<string, number>>;
  }
  close() {
    return this.queue.close();
  }
}
export function startBullConsumer(o: {
  connection: Redis;
  handlers: JobHandlers;
  concurrency: number;
  logger: Logger;
}): JobConsumer {
  const worker = new Worker(
    QUEUE,
    async (job) => {
      try {
        await run(o.handlers, job.name, job.data);
      } catch (e) {
        if (e instanceof PermanentJobError) throw new UnrecoverableError(e.message);
        throw e;
      }
    },
    { connection: o.connection, concurrency: o.concurrency },
  );
  worker.on('completed', (job) => o.logger.info({ job: job.name, id: job.id }, 'job completed'));
  worker.on('failed', (job, err) =>
    o.logger.error({ job: job?.name, id: job?.id, attempt: job?.attemptsMade, reason: err.message }, 'job failed'),
  );
  worker.on('error', (err) => {
    // `watchRedis` already reports lost connections.
    if (!isConnectionError(err)) o.logger.error({ reason: err.message }, 'worker error');
  });
  return { close: () => worker.close() };
}

/* ---- SQS (AWS). The redrive policy on the queue moves poison messages to the dead-letter queue. */
export class SqsQueue implements JobQueue {
  readonly name = 'sqs';
  private readonly client: SQSClient;
  constructor(
    region: string,
    private readonly url: string,
  ) {
    this.client = new SQSClient({ region });
  }
  async enqueue<K extends JobName>(name: K, payload: JobPayloads[K]) {
    await this.client.send(
      new SendMessageCommand({ QueueUrl: this.url, MessageBody: JSON.stringify({ name, payload }) }),
    );
  }
  async stats() {
    // Queue depth is read from CloudWatch, which avoids granting the API extra queue permissions.
    return {};
  }
  async close() {
    this.client.destroy();
  }
}
export function startSqsConsumer(o: {
  region: string;
  url: string;
  handlers: JobHandlers;
  concurrency: number;
  logger: Logger;
  client?: Pick<SQSClient, 'send' | 'destroy'>;
}): JobConsumer {
  const client = o.client ?? new SQSClient({ region: o.region });
  const abort = new AbortController();
  const poll = async () => {
    while (!abort.signal.aborted) {
      try {
        const { Messages = [] } = await client.send(
          new ReceiveMessageCommand({ QueueUrl: o.url, MaxNumberOfMessages: 1, WaitTimeSeconds: 20 }),
          { abortSignal: abort.signal },
        );
        for (const m of Messages) {
          let name = 'unparseable';
          try {
            const parsed = JSON.parse(m.Body ?? '{}') as { name: string; payload: unknown };
            name = parsed.name;
            await run(o.handlers, name, parsed.payload);
          } catch (e) {
            const permanent = e instanceof PermanentJobError;
            o.logger.error({ job: name, permanent, reason: (e as Error).message }, 'job failed');
            // Leaving the message makes SQS redeliver it, then dead-letter it after maxReceiveCount.
            if (!permanent) continue;
          }
          await client.send(new DeleteMessageCommand({ QueueUrl: o.url, ReceiptHandle: m.ReceiptHandle }));
        }
      } catch (e) {
        if (abort.signal.aborted) return;
        o.logger.error({ reason: (e as Error).message }, 'sqs poll failed');
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  const loops = Array.from({ length: o.concurrency }, poll);
  return {
    close: async () => {
      abort.abort();
      await Promise.all(loops);
      client.destroy();
    },
  };
}

/** Test driver. `drain` runs jobs with the same retry limits as the real drivers. */
export class MemoryQueue implements JobQueue {
  readonly name = 'memory';
  readonly pending: { name: JobName; payload: unknown; attempts: number }[] = [];
  readonly dead: { name: JobName; payload: unknown; reason: string }[] = [];
  async enqueue<K extends JobName>(name: K, payload: JobPayloads[K]) {
    this.pending.push({ name, payload, attempts: 0 });
  }
  async drain(handlers: JobHandlers): Promise<number> {
    let done = 0;
    for (let job = this.pending.shift(); job; job = this.pending.shift()) {
      try {
        await run(handlers, job.name, job.payload);
        done++;
      } catch (e) {
        job.attempts++;
        if (e instanceof PermanentJobError || job.attempts >= MAX_ATTEMPTS)
          this.dead.push({ name: job.name, payload: job.payload, reason: (e as Error).message });
        else this.pending.push(job);
      }
    }
    return done;
  }
  async stats() {
    return { waiting: this.pending.length, failed: this.dead.length };
  }
  async close() {}
}
