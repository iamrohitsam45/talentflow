import { withTimeout, AppError, type Actor, type OrgActor } from '@talentflow/server-core';
import type { PageMeta, Permission } from '@talentflow/shared-types';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { z } from 'zod';
import type { AppContext } from '../context';

export type AuthMode = 'public' | 'optional' | 'user' | 'org' | 'platform';
type Out<S> = S extends z.ZodType ? z.output<S> : undefined;
type ActorFor<A extends AuthMode> = A extends 'org'
  ? OrgActor
  : A extends 'user' | 'platform'
    ? Actor
    : A extends 'optional'
      ? Actor | null
      : null;

export interface HandlerArgs<A extends AuthMode, P, Q, B> {
  req: Request;
  res: Response;
  actor: ActorFor<A>;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
}
export interface RouteConfig<
  A extends AuthMode,
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
> {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Relative to /api/v1, in OpenAPI form: /jobs/{id} */
  path: string;
  summary: string;
  /** Required on purpose: an endpoint cannot be added without deciding who may call it. */
  auth: A;
  /** Checked before the handler. Services check again with record-level scope. */
  permission?: Permission | Permission[];
  params?: P;
  query?: Q;
  body?: B;
  status?: 200 | 201 | 202 | 204;
  /** Requests per minute for each user, or each IP when signed out. */
  rateLimit?: number;
  /** Replays the first response when a client repeats an Idempotency-Key. */
  idempotent?: boolean;
  /** Runs after authentication and before validation. */
  before?: RequestHandler[];
  /** Media type for responses that are not JSON. */
  produces?: string;
  upload?: boolean;
  handler: (args: HandlerArgs<A, P, Q, B>) => Promise<unknown>;
}
export interface RegisteredRoute {
  method: string;
  path: string;
  tag: string;
  config: RouteConfig<AuthMode, z.ZodType | undefined, z.ZodType | undefined, z.ZodType | undefined>;
}
/** Return this from a handler to add pagination details to the envelope. */
export class Paged<T> {
  constructor(
    readonly items: T,
    readonly meta: PageMeta,
  ) {}
}
export const paged = <T>(r: { items: T; meta: PageMeta }) => new Paged(r.items, r.meta);

const HANDLER_TIMEOUT_MS = 30_000;

export class RouteBuilder {
  readonly routes: RegisteredRoute[] = [];
  constructor(
    private readonly router: Router,
    private readonly ctx: AppContext,
  ) {}

  /** One declaration drives authentication, authorization, validation, limits, the envelope and the docs. */
  add<
    A extends AuthMode,
    P extends z.ZodType | undefined = undefined,
    Q extends z.ZodType | undefined = undefined,
    B extends z.ZodType | undefined = undefined,
  >(config: RouteConfig<A, P, Q, B>): this {
    this.routes.push({
      method: config.method,
      path: config.path,
      tag: config.path.split('/')[1]!,
      config: config as unknown as RegisteredRoute['config'],
    });
    const { middleware } = this.ctx;
    const chain: RequestHandler[] = [middleware.authenticate(config.auth, config.permission)];
    if (config.rateLimit) chain.push(middleware.rateLimit(`${config.method}:${config.path}`, config.rateLimit));
    chain.push(...(config.before ?? []));
    if (config.idempotent) chain.push(middleware.idempotency);
    chain.push(async (req, res) => {
      const args = {
        req,
        res,
        actor: (config.auth === 'org' ? req.orgActor : (req.actor ?? null)) as ActorFor<A>,
        params: config.params?.parse(req.params) as Out<P>,
        query: config.query?.parse(req.query) as Out<Q>,
        body: config.body?.parse(req.body) as Out<B>,
      };
      const result = await withTimeout(config.handler(args), HANDLER_TIMEOUT_MS, 'Request').catch((e: Error) => {
        throw e.message.includes('timed out') ? new AppError(503, 'TIMEOUT', 'This took too long. Try again.') : e;
      });
      if (res.headersSent) return;
      const status = config.status ?? 200;
      if (status === 204) return void res.status(204).end();
      if (result instanceof Paged)
        return void res.status(status).json({ success: true, data: result.items, meta: result.meta });
      res.status(status).json({ success: true, data: result ?? null });
    });
    this.router[config.method](config.path.replace(/\{(\w+)\}/g, ':$1'), ...chain);
    return this;
  }
}
