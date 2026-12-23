import type { OrgRole, Permission } from '@talentflow/shared-types';
import { ForbiddenError } from '../lib/errors';
import { oid } from '../lib/util';

/** A verified person. Built by the auth middleware from a validated token, never from request input. */
export interface Actor {
  userId: string;
  name: string;
  email: string;
  isPlatformAdmin: boolean;
  requestId?: string;
}
/** A verified person acting inside one organization, with permissions loaded from the database. */
export interface OrgActor extends Actor {
  organizationId: string;
  role: OrgRole;
  permissions: ReadonlySet<Permission>;
}

export const can = (actor: OrgActor, permission: Permission): boolean => actor.permissions.has(permission);
export function assertCan(actor: OrgActor, ...anyOf: Permission[]): void {
  if (!anyOf.some((p) => can(actor, p))) throw new ForbiddenError();
}

/**
 * The only way services build an application filter. People without `read_all` are limited to
 * applications they were assigned to review.
 */
export function applicationScope(actor: OrgActor) {
  assertCan(actor, 'applications.read_all', 'applications.read_assigned');
  const organizationId = oid(actor.organizationId);
  return can(actor, 'applications.read_all') ? { organizationId } : { organizationId, reviewerIds: oid(actor.userId) };
}
export function interviewScope(actor: OrgActor) {
  const organizationId = oid(actor.organizationId);
  return can(actor, 'applications.read_all')
    ? { organizationId }
    : { organizationId, interviewerIds: oid(actor.userId) };
}
