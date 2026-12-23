import type {
  InvitationDto,
  MemberDto,
  OrgRole,
  OrganizationDto,
  RolePermissionOverrides,
} from '@talentflow/shared-types';
import { ADMIN_ONLY_PERMISSIONS, ROLE_LABELS } from '@talentflow/shared-types';
import type { z } from 'zod';
import type { orgSettingsSchema } from '@talentflow/validation';
import type { ExternalMembership } from '../adapters/identity';
import type { Deps } from '../deps';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, isDuplicateKeyError } from '../lib/errors';
import { DAY, inTransaction, iso, oid, randomKey } from '../lib/util';
import {
  InvitationModel,
  MembershipModel,
  OrganizationModel,
  UserModel,
  type InvitationDoc,
  type OrganizationDoc,
  type UserDoc,
} from '../models';
import { assertCan, type Actor, type OrgActor } from '../policies';
import { invitations, memberships } from '../repositories';
import type { AuditService } from './audit.service';
import type { NotificationService } from './notification.service';
import type { SettingsService } from './settings.service';

const toDto = (o: OrganizationDoc): OrganizationDto => ({
  id: String(o._id),
  name: o.name,
  slug: o.slug,
  website: o.website ?? undefined,
  about: o.about ?? undefined,
  status: o.status,
  settings: {
    retentionDays: o.settings!.retentionDays,
    aiAnalysisEnabled: o.settings!.aiAnalysisEnabled,
    defaultTimeZone: o.settings!.defaultTimeZone,
  },
  rolePermissions: (o.rolePermissions ?? {}) as RolePermissionOverrides,
});
const invitationDto = (i: InvitationDoc, organizationName: string): InvitationDto => ({
  id: String(i._id),
  email: i.email,
  role: i.role,
  status: i.status === 'pending' && i.expiresAt < new Date() ? 'expired' : i.status,
  organizationName,
  expiresAt: iso(i.expiresAt),
  createdAt: iso(i.createdAt),
});

export class OrganizationService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly settings: SettingsService,
  ) {}

  async create(actor: Actor, name: string): Promise<OrganizationDto> {
    if (!(await this.settings.get()).orgCreationEnabled)
      throw new ForbiddenError('New organizations are paused right now');
    const user = await UserModel.findById(actor.userId);
    const { externalId } = await this.d.identity.createOrganization(name, user!.externalId);
    const slug = `${
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'org'
    }-${randomKey(3)}`;
    // Clerk's organization.created webhook may get here first, so both writes are upserts.
    const org = await OrganizationModel.findOneAndUpdate(
      { externalId },
      { $set: { name }, $setOnInsert: { slug, createdBy: oid(actor.userId) } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
    await MembershipModel.updateOne(
      { organizationId: org!._id, userId: oid(actor.userId) },
      { $set: { role: 'org_admin', status: 'active' } },
      { upsert: true, setDefaultsOnInsert: true },
    );
    await this.audit.record(actor, {
      organizationId: String(org!._id),
      action: 'organization.created',
      targetType: 'organization',
      targetId: String(org!._id),
    });
    return toDto(org!);
  }
  async get(actor: OrgActor): Promise<OrganizationDto> {
    const org = await OrganizationModel.findById(actor.organizationId);
    if (!org) throw new NotFoundError('Organization');
    return toDto(org);
  }
  async updateSettings(actor: OrgActor, input: z.output<typeof orgSettingsSchema>): Promise<OrganizationDto> {
    assertCan(actor, 'org.settings');
    const org = await OrganizationModel.findById(actor.organizationId);
    if (!org) throw new NotFoundError('Organization');
    if (org.name !== input.name) await this.d.identity.updateOrganizationName(org.externalId, input.name);
    org.set(input);
    const changed = org.modifiedPaths();
    await org.save();
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'organization.settings_updated',
      targetType: 'organization',
      targetId: actor.organizationId,
      metadata: { changed },
    });
    return toDto(org);
  }
  async updateRolePermissions(actor: OrgActor, value: Required<RolePermissionOverrides>): Promise<OrganizationDto> {
    assertCan(actor, 'org.settings');
    const forbidden = [...value.recruiter, ...value.hiring_manager].filter((p) => ADMIN_ONLY_PERMISSIONS.includes(p));
    if (forbidden.length)
      throw new BadRequestError('Some of these permissions can only belong to admins', { forbidden });
    const org = await OrganizationModel.findByIdAndUpdate(
      actor.organizationId,
      { $set: { rolePermissions: value } },
      { returnDocument: 'after' },
    );
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'organization.permissions_updated',
      targetType: 'organization',
      targetId: actor.organizationId,
      metadata: value,
    });
    return toDto(org!);
  }

  /** Any member can see colleagues' names, because scheduling and assignment need them. */
  async members(actor: OrgActor): Promise<MemberDto[]> {
    const list = await MembershipModel.find({ organizationId: oid(actor.organizationId), status: 'active' })
      .populate<{ userId: UserDoc }>('userId', 'name email')
      .sort({ createdAt: 1 })
      .lean();
    return list
      .filter((m) => m.userId)
      .map((m) => ({
        id: String(m._id),
        userId: String(m.userId._id),
        name: m.userId.name || m.userId.email,
        email: m.userId.email,
        role: m.role,
        joinedAt: iso(m.createdAt),
      }));
  }
  /** Ids submitted by a client must belong to active members of the same organization. */
  async assertMembers(organizationId: string, userIds: string[]): Promise<Map<string, OrgRole>> {
    const unique = [...new Set(userIds)];
    const found = await memberships.find(organizationId, { userId: { $in: unique.map(oid) }, status: 'active' });
    if (found.length !== unique.length)
      throw new BadRequestError('Everyone selected must be a member of this organization');
    return new Map(found.map((m) => [String(m.userId), m.role]));
  }

  async invite(actor: OrgActor, input: { email: string; role: OrgRole }): Promise<InvitationDto> {
    assertCan(actor, 'org.members');
    const org = (await OrganizationModel.findById(actor.organizationId))!;
    const existing = await UserModel.findOne({ email: input.email, status: 'active' });
    if (existing && (await memberships.findOne(actor.organizationId, { userId: existing._id, status: 'active' })))
      throw new ConflictError('This person is already a member', 'ALREADY_MEMBER');
    await invitations.updateMany(
      actor.organizationId,
      { email: input.email, status: 'pending', expiresAt: { $lt: new Date() } },
      { $set: { status: 'expired' } },
    );
    let doc: InvitationDoc;
    try {
      doc = await invitations.create(actor.organizationId, {
        ...input,
        expiresAt: new Date(Date.now() + 14 * DAY),
        createdBy: oid(actor.userId),
      });
    } catch (e) {
      if (isDuplicateKeyError(e))
        throw new ConflictError('An invitation is already pending for this email', 'ALREADY_INVITED');
      throw e;
    }
    try {
      const inviter = (await UserModel.findById(actor.userId))!;
      const { externalId } = await this.d.identity.invite({
        orgExternalId: org.externalId,
        email: input.email,
        role: input.role,
        inviterExternalId: inviter.externalId,
        redirectUrl: `${this.d.env.WEB_ORIGIN}/sign-up`,
      });
      doc.externalId = externalId;
      await doc.save();
    } catch (e) {
      await invitations.deleteOne(actor.organizationId, { _id: doc._id });
      throw e;
    }
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'member.invited',
      targetType: 'invitation',
      targetId: String(doc._id),
      metadata: { role: input.role },
    });
    if (existing)
      await this.notifications.notify([
        {
          userId: String(existing._id),
          category: 'organization_invitation',
          title: `Join ${org.name} on TalentFlow AI`,
          body: `${actor.name} invited you to join ${org.name} as ${ROLE_LABELS[input.role].toLowerCase()}.`,
          link: '/settings',
          dedupeKey: `invite:${doc._id}`,
        },
      ]);
    return invitationDto(doc, org.name);
  }
  async invitations(actor: OrgActor): Promise<InvitationDto[]> {
    assertCan(actor, 'org.members');
    const org = (await OrganizationModel.findById(actor.organizationId).select('name'))!;
    return (await invitations.find(actor.organizationId, {}, { limit: 100 })).map((i) => invitationDto(i, org.name));
  }
  async revokeInvitation(actor: OrgActor, id: string): Promise<void> {
    assertCan(actor, 'org.members');
    const doc = await invitations.findOne(actor.organizationId, { _id: oid(id), status: 'pending' });
    if (!doc) throw new NotFoundError('Invitation');
    if (doc.externalId) {
      const [org, user] = await Promise.all([
        OrganizationModel.findById(actor.organizationId),
        UserModel.findById(actor.userId),
      ]);
      await this.d.identity.revokeInvitation(org!.externalId, doc.externalId, user!.externalId);
    }
    doc.status = 'revoked';
    await doc.save();
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'member.invitation_revoked',
      targetType: 'invitation',
      targetId: id,
    });
  }

  async myInvitations(actor: Actor): Promise<InvitationDto[]> {
    const list = await InvitationModel.find({ email: actor.email, status: 'pending', expiresAt: { $gt: new Date() } })
      .populate<{ organizationId: OrganizationDoc }>('organizationId', 'name')
      .exec();
    return list.map((i) => invitationDto(i as unknown as InvitationDoc, i.organizationId.name));
  }
  async acceptInvitation(actor: Actor, id: string): Promise<{ organizationId: string }> {
    if (this.d.identity.name === 'clerk')
      throw new BadRequestError('Open the link in your invitation email to join this organization');
    return inTransaction(async (session) => {
      const invite = await InvitationModel.findOneAndUpdate(
        { _id: oid(id), email: actor.email, status: 'pending', expiresAt: { $gt: new Date() } },
        { $set: { status: 'accepted' } },
        { session, returnDocument: 'after' },
      );
      if (!invite) throw new NotFoundError('Invitation');
      await MembershipModel.updateOne(
        { organizationId: invite.organizationId, userId: oid(actor.userId) },
        { $set: { role: invite.role, status: 'active' } },
        { upsert: true, session, setDefaultsOnInsert: true },
      );
      const organizationId = String(invite.organizationId);
      await this.audit.record(
        actor,
        {
          organizationId,
          action: 'member.joined',
          targetType: 'user',
          targetId: actor.userId,
          metadata: { role: invite.role },
        },
        session,
      );
      return { organizationId };
    });
  }

  async changeRole(actor: OrgActor, membershipId: string, role: OrgRole): Promise<void> {
    assertCan(actor, 'org.members');
    const { membership, user, org } = await this.loadMember(actor, membershipId);
    if (membership.role === role) return;
    if (membership.role === 'org_admin') await this.assertAnotherAdmin(actor.organizationId, String(user._id));
    await this.d.identity.updateRole(org.externalId, user.externalId, role);
    await memberships.updateOne(actor.organizationId, { _id: membership._id }, { $set: { role } });
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'member.role_changed',
      targetType: 'user',
      targetId: String(user._id),
      metadata: { from: membership.role, to: role },
    });
  }
  async removeMember(actor: OrgActor, membershipId: string): Promise<string> {
    assertCan(actor, 'org.members');
    const { membership, user, org } = await this.loadMember(actor, membershipId);
    if (membership.role === 'org_admin') await this.assertAnotherAdmin(actor.organizationId, String(user._id));
    await this.d.identity.removeMember(org.externalId, user.externalId);
    await memberships.updateOne(actor.organizationId, { _id: membership._id }, { $set: { status: 'removed' } });
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'member.removed',
      targetType: 'user',
      targetId: String(user._id),
    });
    return String(user._id);
  }
  private async loadMember(actor: OrgActor, membershipId: string) {
    const membership = await memberships.findOne(actor.organizationId, { _id: oid(membershipId), status: 'active' });
    if (!membership) throw new NotFoundError('Member');
    const [user, org] = await Promise.all([
      UserModel.findById(membership.userId),
      OrganizationModel.findById(actor.organizationId),
    ]);
    return { membership, user: user!, org: org! };
  }
  private async assertAnotherAdmin(organizationId: string, userId: string) {
    const others = await memberships.count(organizationId, {
      role: 'org_admin',
      status: 'active',
      userId: { $ne: oid(userId) },
    });
    if (!others) throw new ConflictError('An organization needs at least one admin', 'LAST_ADMIN');
  }

  /* Used by webhooks and first-request sync. */
  async syncOrganization(o: { externalId: string; name: string; slug: string; updatedAt: number }) {
    try {
      return await OrganizationModel.findOneAndUpdate(
        { externalId: o.externalId, externalUpdatedAt: { $lte: o.updatedAt } },
        { $set: { name: o.name, externalUpdatedAt: o.updatedAt }, $setOnInsert: { slug: o.slug } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
      return OrganizationModel.findOne({ externalId: o.externalId });
    }
  }
  async syncMembership(userId: string, m: ExternalMembership) {
    const org =
      (await OrganizationModel.findOne({ externalId: m.orgExternalId })) ??
      (await this.syncOrganization({
        externalId: m.orgExternalId,
        name: m.orgName,
        slug: m.orgSlug,
        updatedAt: m.updatedAt,
      }));
    try {
      await MembershipModel.updateOne(
        { organizationId: org!._id, userId: oid(userId), externalUpdatedAt: { $lte: m.updatedAt } },
        { $set: { role: m.role, status: 'active', externalId: m.externalId, externalUpdatedAt: m.updatedAt } },
        { upsert: true, setDefaultsOnInsert: true },
      );
    } catch (e) {
      if (!isDuplicateKeyError(e)) throw e;
    }
  }
}
