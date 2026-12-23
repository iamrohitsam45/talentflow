import { writeFile } from 'node:fs/promises';
import {
  NullPublisher,
  SocketPublisher,
  connectDatabase,
  createDeps,
  createJobHandlers,
  createLogger,
  createRedis,
  createServices,
  disconnectDatabase,
  ensureIndexes,
  loadEnv,
  startBullConsumer,
  startSqsConsumer,
} from '@talentflow/server-core';
import { Emitter } from '@socket.io/redis-emitter';

const env = loadEnv();
const logger = createLogger('worker', env.LOG_LEVEL);
if (env.QUEUE_DRIVER === 'memory')
  throw new Error('The worker needs a shared queue. Set QUEUE_DRIVER to bullmq or sqs.');
await connectDatabase(env.MONGODB_URI, env.MONGODB_MAX_POOL);
await ensureIndexes();

const emitterRedis = env.REDIS_URL ? createRedis(env.REDIS_URL, logger, 'live updates') : null;
const { deps, redis } = createDeps(
  env,
  logger,
  emitterRedis ? new SocketPublisher(new Emitter(emitterRedis)) : new NullPublisher(),
);
const services = createServices(deps);
const handlers = createJobHandlers(services);
const consumerRedis = env.QUEUE_DRIVER === 'bullmq' ? createRedis(env.REDIS_URL!, logger, 'jobs') : null;
const consumer = consumerRedis
  ? startBullConsumer({ connection: consumerRedis, handlers, concurrency: env.WORKER_CONCURRENCY, logger })
  : startSqsConsumer({
      region: env.AWS_REGION,
      url: env.SQS_QUEUE_URL!,
      handlers,
      concurrency: env.WORKER_CONCURRENCY,
      logger,
    });

/** Runs `task`, then again after `ms`. A slow run delays the next one instead of overlapping it. */
function every(name: string, ms: number, task: () => Promise<void>) {
  let timer: NodeJS.Timeout;
  let current = Promise.resolve();
  const tick = () => {
    current = task()
      .catch((e: Error) => logger.error({ task: name, reason: e.message }, 'scheduled task failed'))
      .then(() => {
        timer = setTimeout(tick, ms);
      });
  };
  tick();
  return async () => {
    await current;
    clearTimeout(timer);
  };
}
const stops = [
  every('minute', 60_000, async () => {
    await services.maintenance.everyMinute();
    // Container health check: the file goes stale if this loop stops.
    await writeFile('/tmp/worker-alive', String(Date.now()));
  }),
  every('daily', 86_400_000, () => services.maintenance.daily()),
];
logger.info({ queue: env.QUEUE_DRIVER, ai: env.AI_PROVIDER, scanner: env.SCANNER_DRIVER }, 'worker ready');

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'finishing current jobs');
  setTimeout(() => process.exit(1), 55_000).unref();
  await consumer.close();
  await Promise.all(stops.map((stop) => stop()));
  await deps.queue.close();
  await disconnectDatabase();
  for (const c of [redis, emitterRedis, consumerRedis]) c?.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
