import type { Server as HttpServer } from 'node:http';
import {
  can,
  recruitingRoom,
  userRoom,
  watchRedis,
  type Env,
  type Logger,
  type Services,
} from '@talentflow/server-core';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import { Server } from 'socket.io';
import type { Authenticator } from './middleware/auth';

const REAUTH_MS = 30 * 60_000;

export function createSocketServer(http: HttpServer, env: Env, redis: Redis | null, logger: Logger) {
  const io = new Server(http, {
    path: '/socket.io',
    cors: { origin: env.WEB_ORIGIN, credentials: true },
    maxHttpBufferSize: 10_000,
    serveClient: false,
  });
  // Every API task and the worker share one event bus.
  if (redis) {
    const channel = (purpose: string) => watchRedis(redis.duplicate(), logger, purpose);
    io.adapter(createAdapter(channel('live updates, sending'), channel('live updates, receiving')));
  }
  return io;
}
export function attachSocketAuth(io: Server, o: { authenticator: Authenticator; services: Services; logger: Logger }) {
  io.use(async (socket, next) => {
    try {
      const { token, organizationId } = socket.handshake.auth as { token?: unknown; organizationId?: unknown };
      const externalId = typeof token === 'string' ? await o.authenticator.verifyRaw(token) : null;
      const actor = externalId ? await o.authenticator.actorFromExternalId(externalId) : null;
      if (!actor) return next(new Error('unauthorized'));
      await socket.join(userRoom(actor.userId));
      if (typeof organizationId === 'string' && /^[a-f\d]{24}$/i.test(organizationId)) {
        const org = await o.services.users.resolveOrgActor(actor, organizationId).catch(() => null);
        if (org && can(org, 'applications.read_all')) await socket.join(recruitingRoom(organizationId));
      }
      next();
    } catch (e) {
      o.logger.warn({ reason: (e as Error).message }, 'socket rejected');
      next(new Error('unauthorized'));
    }
  });
  io.on('connection', (socket) => {
    // Sessions expire and roles change, so nobody stays connected on one check forever.
    const timer = setTimeout(() => socket.disconnect(true), REAUTH_MS);
    socket.on('disconnect', () => clearTimeout(timer));
  });
}
