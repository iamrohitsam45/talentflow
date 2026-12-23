import {
  AppError,
  BadRequestError,
  ConflictError,
  IdempotencyModel,
  isDuplicateKeyError,
  sha256,
  type Deps,
  type Services,
} from '@talentflow/server-core';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit as createLimiter } from 'express-rate-limit';
import type { Redis } from 'ioredis';
import multer from 'multer';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { ZodError } from 'zod';
import { Authenticator, createAuthenticate } from './auth';

export function createMiddleware(deps: Deps, services: Services, redis: Redis | null) {
  const authenticator = new Authenticator(deps, services);
  const { authenticate, clerk } = createAuthenticate(deps, services, authenticator);

  const rateLimit = (name: string, perMinute: number): RequestHandler =>
    createLimiter({
      windowMs: 60_000,
      limit: perMinute,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skip: () => !deps.env.RATE_LIMIT_ENABLED,
      keyGenerator: (req) => `${name}:${req.actor?.userId ?? ipKeyGenerator(req.ip ?? '')}`,
      // A Redis outage should not take the API down with it.
      passOnStoreError: true,
      ...(redis
        ? {
            store: new RedisStore({
              prefix: 'rl:',
              sendCommand: (c: string, ...a: string[]) => redis.call(c, ...a) as Promise<RedisReply>,
            }),
          }
        : {}),
      handler: (req, res) => {
        res
          .status(429)
          .json({
            success: false,
            error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.', requestId: req.id },
          });
      },
    });

  /** Operators in keys are how NoSQL injection works. Schemas also reject them; this is the outer wall. */
  const rejectOperators: RequestHandler = (req, _res, next) => {
    const unsafe = (v: unknown, depth = 0): boolean =>
      v !== null &&
      typeof v === 'object' &&
      (depth > 12 || Object.entries(v).some(([k, x]) => /[$.]/.test(k) || k === '__proto__' || unsafe(x, depth + 1)));
    if (unsafe(req.query) || (!Buffer.isBuffer(req.body) && unsafe(req.body)))
      throw new BadRequestError('Request contains invalid keys');
    next();
  };

  const idempotency: RequestHandler = async (req, res, next) => {
    const header = req.headers['idempotency-key'];
    if (typeof header !== 'string') return next();
    if (!/^[\w-]{8,100}$/.test(header)) throw new BadRequestError('Invalid Idempotency-Key');
    const key = sha256(`${req.actor!.userId}:${req.method}:${req.originalUrl}:${header}`);
    const fingerprint = sha256(JSON.stringify(req.body ?? null));
    try {
      await IdempotencyModel.create({ key, fingerprint });
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      const seen = await IdempotencyModel.findOne({ key }).lean();
      if (seen && seen.fingerprint !== fingerprint)
        throw new ConflictError('This Idempotency-Key was used for a different request', 'IDEMPOTENCY_MISMATCH');
      if (!seen?.status) throw new ConflictError('The first request is still running', 'IN_PROGRESS');
      res.setHeader('Idempotent-Replay', 'true');
      return void res.status(seen.status).json(seen.response);
    }
    const json = res.json.bind(res);
    res.json = (payload: unknown) => {
      // Failures are forgotten, so the client can fix the problem and retry with the same key.
      const save =
        res.statusCode < 400
          ? IdempotencyModel.updateOne({ key }, { $set: { status: res.statusCode, response: payload } })
          : IdempotencyModel.deleteOne({ key });
      void save
        .catch((e: Error) => deps.logger.error({ reason: e.message }, 'idempotency record not saved'))
        .then(() => json(payload));
      return res;
    };
    next();
  };

  const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    let error: AppError;
    if (err instanceof AppError) error = err;
    else if (err instanceof ZodError)
      error = new AppError(
        422,
        'VALIDATION_FAILED',
        'Check the highlighted fields',
        err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    else if (err instanceof multer.MulterError)
      error =
        err.code === 'LIMIT_FILE_SIZE'
          ? new AppError(413, 'FILE_TOO_LARGE', `Files sent this way can be up to ${deps.env.MULTER_MAX_MB} MB`)
          : new BadRequestError('Send one file in the “file” field');
    else {
      const status = (err as { status?: number }).status;
      error =
        status && status >= 400 && status < 500
          ? new AppError(status, 'BAD_REQUEST', 'The request could not be read')
          : new AppError(500, 'INTERNAL', 'Something went wrong on our side. Try again.');
    }
    // Stack traces go to the log, never to the client.
    if (error.status >= 500) deps.logger.error({ requestId: req.id, err }, 'request failed');
    if (res.headersSent) return void res.end();
    res.status(error.status).json({
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId: req.id,
      },
    });
  };
  return { authenticator, authenticate, clerk, rateLimit, rejectOperators, idempotency, errorHandler };
}
export type Middleware = ReturnType<typeof createMiddleware>;
