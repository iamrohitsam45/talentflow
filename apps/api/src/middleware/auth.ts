import { clerkMiddleware, getAuth } from '@clerk/express';
import { verifyToken } from '@clerk/backend';
import {
  ForbiddenError,
  UnauthorizedError,
  type Actor,
  type Deps,
  type Services,
  type UserDoc,
} from '@talentflow/server-core';
import type { Permission } from '@talentflow/shared-types';
import type { Request, RequestHandler } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import type { AuthMode } from '../http/route';

const DEV_ISSUER = 'talentflow-dev';
const devKey = (secret: string) => new TextEncoder().encode(secret);
/** Development tokens only. `loadEnv` refuses AUTH_MODE=dev in production. */
export const issueDevToken = (secret: string, externalId: string, expiresIn = '8h'): Promise<string> =>
  new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(externalId)
    .setIssuer(DEV_ISSUER)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(devKey(secret));

/** Turns a verified token into a person from our own database. Nothing about roles is read from the client. */
export class Authenticator {
  constructor(
    private readonly deps: Deps,
    private readonly services: Services,
  ) {}

  async verifyRaw(token: string): Promise<string | null> {
    const { env } = this.deps;
    try {
      if (env.AUTH_MODE === 'dev')
        return (
          (await jwtVerify(token, devKey(env.DEV_AUTH_SECRET), { issuer: DEV_ISSUER, algorithms: ['HS256'] })).payload
            .sub ?? null
        );
      return (await verifyToken(token, { secretKey: env.CLERK_SECRET_KEY, authorizedParties: [env.WEB_ORIGIN] })).sub;
    } catch {
      return null;
    }
  }
  async actorFromExternalId(externalId: string, requestId?: string): Promise<Actor | null> {
    const user = (await this.services.users.findByExternalId(externalId)) ?? (await this.provision(externalId));
    if (!user || user.status === 'deleted') return null;
    if (user.status === 'suspended') throw new ForbiddenError('This account is suspended');
    return {
      userId: String(user._id),
      name: user.name || user.email,
      email: user.email,
      isPlatformAdmin: user.platformRole === 'platform_admin',
      requestId,
    };
  }
  /** The first request can arrive before Clerk's webhook. Read the user from Clerk rather than failing. */
  private async provision(externalId: string): Promise<UserDoc | null> {
    const external = await this.deps.identity.getUser(externalId);
    if (!external) return null;
    const user = await this.services.users.syncUser(external);
    for (const m of await this.deps.identity.getMemberships(externalId))
      await this.services.organizations.syncMembership(String(user._id), m);
    return user;
  }
}

export function createAuthenticate(deps: Deps, services: Services, authenticator: Authenticator) {
  const isClerk = deps.env.AUTH_MODE === 'clerk';
  const resolve = async (req: Request): Promise<Actor | null> => {
    const externalId = isClerk
      ? getAuth(req).userId
      : await authenticator.verifyRaw(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '');
    return externalId ? authenticator.actorFromExternalId(externalId, String(req.id)) : null;
  };
  return {
    clerk: isClerk
      ? clerkMiddleware({
          secretKey: deps.env.CLERK_SECRET_KEY,
          publishableKey: deps.env.CLERK_PUBLISHABLE_KEY,
          authorizedParties: [deps.env.WEB_ORIGIN],
        })
      : null,
    authenticate:
      (mode: AuthMode, permission?: Permission | Permission[]): RequestHandler =>
      async (req, _res, next) => {
        if (mode === 'public') return next();
        const actor = await resolve(req);
        if (!actor) {
          if (mode === 'optional') return next();
          throw new UnauthorizedError();
        }
        req.actor = actor;
        if (mode === 'platform' && !actor.isPlatformAdmin) throw new ForbiddenError();
        if (mode === 'org') {
          // The header only says which organization to open. Membership and role come from the database.
          const orgId = req.headers['x-organization-id'];
          if (typeof orgId !== 'string' || !/^[a-f\d]{24}$/i.test(orgId))
            throw new ForbiddenError('Choose an organization first');
          req.orgActor = await services.users.resolveOrgActor(actor, orgId);
          const needed = permission === undefined ? [] : [permission].flat();
          if (needed.length && !needed.some((p) => req.orgActor!.permissions.has(p))) throw new ForbiddenError();
        }
        next();
      },
  };
}
