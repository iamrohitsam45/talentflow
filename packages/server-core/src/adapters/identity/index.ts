import { createClerkClient, type ClerkClient } from '@clerk/backend';
import type { OrgRole } from '@talentflow/shared-types';
import type { Env } from '../../config/env';
import { randomKey } from '../../lib/util';

export interface ExternalUser {
  externalId: string;
  email: string;
  name: string;
  imageUrl?: string;
  platformAdmin: boolean;
  updatedAt: number;
}
export interface ExternalMembership {
  externalId: string;
  orgExternalId: string;
  orgName: string;
  orgSlug: string;
  role: OrgRole;
  updatedAt: number;
}
/** Management calls to the identity provider. The provider owns identities; MongoDB mirrors them. */
export interface IdentityProvider {
  readonly name: 'clerk' | 'dev';
  getUser(externalId: string): Promise<ExternalUser | null>;
  getMemberships(externalId: string): Promise<ExternalMembership[]>;
  createOrganization(name: string, creatorExternalId: string): Promise<{ externalId: string }>;
  updateOrganizationName(orgExternalId: string, name: string): Promise<void>;
  invite(o: {
    orgExternalId: string;
    email: string;
    role: OrgRole;
    inviterExternalId: string;
    redirectUrl: string;
  }): Promise<{ externalId: string | null }>;
  revokeInvitation(orgExternalId: string, invitationId: string, byExternalId: string): Promise<void>;
  updateRole(orgExternalId: string, userExternalId: string, role: OrgRole): Promise<void>;
  removeMember(orgExternalId: string, userExternalId: string): Promise<void>;
  deleteUser(externalId: string): Promise<void>;
}

const TO_CLERK: Record<OrgRole, string> = {
  org_admin: 'org:admin',
  recruiter: 'org:recruiter',
  hiring_manager: 'org:hiring_manager',
};
/** Unknown roles, including Clerk's default `org:member`, get the least-privileged staff role. */
export const roleFromClerk = (role: string): OrgRole =>
  (Object.entries(TO_CLERK).find(([, v]) => v === role)?.[0] as OrgRole | undefined) ?? 'hiring_manager';

export class ClerkIdentity implements IdentityProvider {
  readonly name = 'clerk';
  readonly client: ClerkClient;
  constructor(secretKey: string, publishableKey: string) {
    this.client = createClerkClient({ secretKey, publishableKey });
  }
  async getUser(id: string) {
    const u = await this.client.users.getUser(id);
    const primary = u.emailAddresses.find((e) => e.id === u.primaryEmailAddressId) ?? u.emailAddresses[0];
    if (!primary) return null;
    return {
      externalId: u.id,
      email: primary.emailAddress.toLowerCase(),
      name: [u.firstName, u.lastName].filter(Boolean).join(' '),
      imageUrl: u.imageUrl,
      platformAdmin: u.publicMetadata.platformRole === 'platform_admin',
      updatedAt: u.updatedAt,
    };
  }
  async getMemberships(userId: string) {
    const { data } = await this.client.users.getOrganizationMembershipList({ userId, limit: 100 });
    return data.map((m) => ({
      externalId: m.id,
      orgExternalId: m.organization.id,
      orgName: m.organization.name,
      orgSlug: m.organization.slug ?? m.organization.id,
      role: roleFromClerk(m.role),
      updatedAt: m.updatedAt,
    }));
  }
  async createOrganization(name: string, createdBy: string) {
    return { externalId: (await this.client.organizations.createOrganization({ name, createdBy })).id };
  }
  async updateOrganizationName(id: string, name: string) {
    await this.client.organizations.updateOrganization(id, { name });
  }
  async invite(o: {
    orgExternalId: string;
    email: string;
    role: OrgRole;
    inviterExternalId: string;
    redirectUrl: string;
  }) {
    const invitation = await this.client.organizations.createOrganizationInvitation({
      organizationId: o.orgExternalId,
      emailAddress: o.email,
      role: TO_CLERK[o.role],
      inviterUserId: o.inviterExternalId,
      redirectUrl: o.redirectUrl,
    });
    return { externalId: invitation.id };
  }
  async revokeInvitation(organizationId: string, invitationId: string, requestingUserId: string) {
    await this.client.organizations.revokeOrganizationInvitation({ organizationId, invitationId, requestingUserId });
  }
  async updateRole(organizationId: string, userId: string, role: OrgRole) {
    await this.client.organizations.updateOrganizationMembership({ organizationId, userId, role: TO_CLERK[role] });
  }
  async removeMember(organizationId: string, userId: string) {
    await this.client.organizations.deleteOrganizationMembership({ organizationId, userId });
  }
  async deleteUser(id: string) {
    await this.client.users.deleteUser(id);
  }
}

/** MongoDB is the only source in development, so provider calls have nothing to do. */
export class DevIdentity implements IdentityProvider {
  readonly name = 'dev';
  async getUser() {
    return null;
  }
  async getMemberships() {
    return [];
  }
  async createOrganization() {
    return { externalId: `dev_org_${randomKey(8)}` };
  }
  async updateOrganizationName() {}
  async invite() {
    return { externalId: null };
  }
  async revokeInvitation() {}
  async updateRole() {}
  async removeMember() {}
  async deleteUser() {}
}
export const createIdentity = (env: Env): IdentityProvider =>
  env.AUTH_MODE === 'clerk' ? new ClerkIdentity(env.CLERK_SECRET_KEY!, env.CLERK_PUBLISHABLE_KEY!) : new DevIdentity();
