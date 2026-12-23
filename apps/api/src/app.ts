import { randomUUID } from 'node:crypto';
import { createServices, type Deps, type Services } from '@talentflow/server-core';
import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import mongoose from 'mongoose';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import type { AppContext } from './context';
import { buildOpenApi } from './http/openapi';
import { RouteBuilder } from './http/route';
import { createMiddleware } from './middleware';
import {
  adminRoutes,
  auditRoutes,
  candidateRoutes,
  devAuthRoutes,
  notificationRoutes,
  organizationRoutes,
  userRoutes,
} from './modules/people.routes';
import {
  analysisRoutes,
  analyticsRoutes,
  applicationRoutes,
  fileRoutes,
  interviewRoutes,
  jobRoutes,
  resumeRoutes,
  webhookRoutes,
} from './modules/recruiting.routes';

export interface AppOptions {
  deps: Deps;
  redis?: Redis | null;
  services?: Services;
  disconnectUser?: (userId: string) => void;
}
export function createApp({
  deps,
  redis = null,
  services = createServices(deps),
  disconnectUser = () => {},
}: AppOptions) {
  const { env, logger } = deps;
  const middleware = createMiddleware(deps, services, redis);
  const ctx: AppContext = { deps, services, redis, middleware, disconnectUser };
  const app: Express = express();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const given = req.headers['x-request-id'];
        const id = typeof given === 'string' && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Method, path and status only. Query strings can hold names people searched for.
      serializers: {
        req: (r: { id: string; method: string; url: string }) => ({
          id: r.id,
          method: r.method,
          path: r.url.split('?')[0]!.replace(/\/files\/local\/.+/, '/files/local/[token]'),
        }),
        res: (r: { statusCode: number }) => ({ status: r.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
    }),
  );
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { 'frame-ancestors': ["'self'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
      exposedHeaders: ['Content-Disposition', 'X-Request-Id', 'Idempotent-Replay'],
      maxAge: 600,
    }),
  );
  app.use(compression());

  app.get('/health/live', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    const db = mongoose.connection.readyState === 1;
    const cache = !redis || redis.status === 'ready';
    res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'unavailable', database: db, cache });
  });

  // The signature covers the exact bytes, so this route must see the raw body.
  app.use('/api/v1/webhooks', express.raw({ type: 'application/json', limit: '512kb' }));
  app.use('/api/v1', middleware.rateLimit('global', 600));
  app.use(express.json({ limit: '512kb' }));
  app.use(middleware.rejectOperators);
  if (middleware.clerk) app.use('/api/v1', middleware.clerk);

  const router = express.Router();
  const builder = new RouteBuilder(router, ctx);
  for (const register of [
    userRoutes,
    organizationRoutes,
    candidateRoutes,
    jobRoutes,
    applicationRoutes,
    resumeRoutes,
    analysisRoutes,
    interviewRoutes,
    notificationRoutes,
    analyticsRoutes,
    fileRoutes,
    auditRoutes,
    webhookRoutes,
    adminRoutes,
    ...(env.AUTH_MODE === 'dev' ? [devAuthRoutes] : []),
  ])
    register(builder, ctx);
  app.use('/api/v1', router);

  const openapi = buildOpenApi(builder.routes, env.API_PUBLIC_URL);
  app.get('/api/openapi.json', (_req, res) => void res.json(openapi));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'TalentFlow AI API' }));

  app.use(
    (req, res) =>
      void res
        .status(404)
        .json({ success: false, error: { code: 'NOT_FOUND', message: 'No such endpoint', requestId: req.id } }),
  );
  app.use(middleware.errorHandler);
  return { app, services, routes: builder.routes, openapi, authenticator: middleware.authenticator };
}
