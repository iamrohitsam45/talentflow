import { createServer, type RequestListener } from 'node:http';
import {
  SocketPublisher,
  connectDatabase,
  createDeps,
  createLogger,
  createRedis,
  disconnectDatabase,
  ensureIndexes,
  loadEnv,
  userRoom,
} from '@talentflow/server-core';
import { createApp } from './app';
import { attachSocketAuth, createSocketServer } from './socket';

const env = loadEnv();
const logger = createLogger('api', env.LOG_LEVEL);
await connectDatabase(env.MONGODB_URI, env.MONGODB_MAX_POOL);
await ensureIndexes();

// Socket.IO wraps the request listener that exists when it attaches, so the app is delegated to here.
let handle: RequestListener = (_req, res) => void res.writeHead(503).end();
const http = createServer((req, res) => handle(req, res));
const socketRedis = env.REDIS_URL ? createRedis(env.REDIS_URL, logger, 'live updates') : null;
const io = createSocketServer(http, env, socketRedis, logger);
const { deps, redis } = createDeps(env, logger, new SocketPublisher(io));
const { app, services, authenticator } = createApp({
  deps,
  redis,
  disconnectUser: (id) => io.in(userRoom(id)).disconnectSockets(true),
});
attachSocketAuth(io, { authenticator, services, logger });
handle = app;

// Longer than the load balancer's 60 s idle timeout, so it never reuses a socket we just closed.
http.keepAliveTimeout = 65_000;
http.headersTimeout = 66_000;
http.requestTimeout = 60_000;
http.listen(env.API_PORT, () =>
  logger.info(
    {
      port: env.API_PORT,
      auth: env.AUTH_MODE,
      storage: env.STORAGE_DRIVER,
      queue: env.QUEUE_DRIVER,
      ai: env.AI_PROVIDER,
      email: env.EMAIL_DRIVER,
    },
    'api ready',
  ),
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 25_000).unref();
  // Stops new connections, lets running requests finish, then closes the shared clients.
  await io.close();
  await deps.queue.close();
  await disconnectDatabase();
  redis?.disconnect();
  socketRedis?.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'unhandled rejection'));
