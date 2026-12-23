import type { CandidateProfileDto, OrgSummary, SessionDto } from '@talentflow/shared-types';
import { resolvePermissions } from '@talentflow/shared-types';
import type { CandidateProfileInput } from '@talentflow/validation';
import type { ExternalUser } from '../adapters/identity';
import type { Deps } from '../deps';
import { ConflictError, ForbiddenError, NotFoundError, isDuplicateKeyError } from '../lib/errors';
import { DAY, inTransaction, iso, oid } from '../lib/util';
import {
  ApplicationModel,
  CandidateMessageModel,
  CandidateProfileModel,
  FileAssetModel,
  InterviewModel,
  InvitationModel,
  MembershipModel,
  NotificationModel,
  OrganizationModel,
  ResumeAnalysisModel,
  ResumeModel,
  SavedJobModel,
  SavedSearchModel,
  UserModel,
  type CandidateProfileDoc,
  type OrganizationDoc,
  type UserDoc,
} from '../models';
import type { Actor, OrgActor } from '../policies';
import type { AuditService } from './audit.service';

const CHECKS: [string, (p: CandidateProfileDoc) => boolean][] = [
  ['Name', (p) => Boolean(p.fullName)],
  ['Location', (p) => Boolean(p.location)],
  ['Headline', (p) => Boolean(p.headline)],
  ['Summary', (p) => Boolean(p.summary)],
  ['Skills', (p) => p.skills.length >= 3],
  ['Work experience', (p) => p.experience.length > 0],
  ['Education', (p) => p.education.length > 0],
  ['A link to your work', (p) => Boolean(p.githubUrl || p.linkedinUrl || p.portfolioUrl)],
];
const plain = <T>(v: unknown) => JSON.parse(JSON.stringify(v)) as T;

export function toProfileDto(p: CandidateProfileDoc, email: string): CandidateProfileDto {
  const missing = CHECKS.filter(([, ok]) => !ok(p)).map(([label]) => label);
  const o = plain<Record<string, never>>(p.toObject());
  return {
    ...(o as unknown as CandidateProfileDto),
    id: String(p._id),
    email,
    completion: { percent: Math.round(((CHECKS.length - missing.length) / CHECKS.length) * 100), missing },
  };
}

export class UserService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
  ) {}

  /** Mirror a user from the identity provider. Stale webhooks are ignored by comparing timestamps. */
  async syncUser(u: ExternalUser): Promise<UserDoc> {
    const update = {
      $set: {
        email: u.email,
        name: u.name,
        imageUrl: u.imageUrl,
        platformRole: u.platformAdmin ? ('platform_admin' as const) : null,
        externalUpdatedAt: u.updatedAt,
      },
    };
    try {
      const doc = await UserModel.findOneAndUpdate(
        { externalId: u.externalId, externalUpdatedAt: { $lte: u.updatedAt } },
        update,
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      );
      return doc!;
    } catch (e) {
      // The upsert collides when a newer version is already stored. Keep that one.
      if (!isDuplicateKeyError(e)) throw e;
      return (await UserModel.findOne({ externalId: u.externalId }))!;
    }
  }
  findByExternalId(externalId: string) {
    return UserModel.findOne({ externalId });
  }

  /** The caller's role and permissions, read from MongoDB on every request. */
  async resolveOrgActor(actor: Actor, organizationId: string): Promise<OrgActor> {
    const [membership, org] = await Promise.all([
      MembershipModel.findOne({
        organizationId: oid(organizationId),
        userId: oid(actor.userId),
        status: 'active',
      }).lean(),
      OrganizationModel.findById(organizationId).select('status rolePermissions').lean(),
    ]);
    if (!membership || !org) throw new ForbiddenError('You are not a member of this organization');
    if (org.status === 'suspended') throw new ForbiddenError('This organization is suspended');
    return {
      ...actor,
      organizationId,
      role: membership.role,
      permissions: resolvePermissions(membership.role, org.rolePermissions as never),
    };
  }

  async session(userId: string, requestedOrgId: string | null): Promise<SessionDto> {
    const user = await UserModel.findById(userId).lean();
    if (!user) throw new NotFoundError('User');
    const memberships = await MembershipModel.find({ userId: user._id, status: 'active' })
      .populate<{ organizationId: OrganizationDoc }>('organizationId')
      .sort({ createdAt: 1 })
      .lean();
    const organizations: OrgSummary[] = memberships
      .filter((m) => m.organizationId)
      .map((m) => ({
        id: String(m.organizationId._id),
        externalId: m.organizationId.externalId,
        name: m.organizationId.name,
        slug: m.organizationId.slug,
        status: m.organizationId.status,
        role: m.role,
      }));
    const active = organizations.find((o) => o.id === requestedOrgId && o.status === 'active');
    const overrides = memberships.find((m) => String(m.organizationId?._id) === active?.id)?.organizationId
      .rolePermissions;
    return {
      user: {
        id: String(user._id),
        email: user.email,
        name: user.name,
        imageUrl: user.imageUrl ?? undefined,
        platformRole: user.platformRole ?? null,
      },
      organizations,
      activeOrganizationId: active?.id ?? null,
      role: active?.role ?? null,
      permissions: active ? [...resolvePermissions(active.role, overrides as never)] : [],
      deletionScheduledFor: user.deletionScheduledFor ? iso(user.deletionScheduledFor) : null,
    };
  }

  async getProfile(actor: Actor): Promise<CandidateProfileDto> {
    const doc = await CandidateProfileModel.findOneAndUpdate(
      { userId: oid(actor.userId) },
      { $setOnInsert: { fullName: actor.name } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
    return toProfileDto(doc!, actor.email);
  }
  async updateProfile(actor: Actor, input: CandidateProfileInput): Promise<CandidateProfileDto> {
    const doc = await CandidateProfileModel.findOneAndUpdate(
      { userId: oid(actor.userId) },
      { $set: input },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );
    return toProfileDto(doc!, actor.email);
  }

  /** Everything held about the person, in a portable format. Internal staff notes are excluded. */
  async exportData(actor: Actor) {
    const userId = oid(actor.userId);
    const all = { crossTenant: 'data subject export' };
    const [user, profile, files, resumes, applications, interviews, messages, analyses, notifications, saved] =
      await Promise.all([
        UserModel.findById(userId).select('email name createdAt notificationPreferences').lean(),
        CandidateProfileModel.findOne({ userId }).lean(),
        FileAssetModel.find({ ownerId: userId, status: { $ne: 'deleted' } })
          .select('filename kind size status createdAt')
          .lean(),
        ResumeModel.find({ userId, deletedAt: null }).select('label status extracted createdAt').lean(),
        ApplicationModel.find({ candidateId: userId }, 'jobTitle stage submittedAt candidate coverLetter', all).lean(),
        InterviewModel.find({ candidateId: userId }, 'jobTitle type status startsAt endsAt timeZone', all).lean(),
        CandidateMessageModel.find({ candidateId: userId }, 'subject body createdAt', all).lean(),
        ResumeAnalysisModel.find(
          { candidateId: userId, organizationId: null },
          'keywords coverage recommendations createdAt',
        ).lean(),
        NotificationModel.find({ userId }).select('category title body createdAt').lean(),
        SavedJobModel.find({ userId }).select('jobId createdAt').lean(),
      ]);
    await this.audit.record(actor, { action: 'user.data_exported', targetType: 'user', targetId: actor.userId });
    return {
      exportedAt: new Date().toISOString(),
      user,
      profile,
      files,
      resumes,
      applications,
      interviews,
      messages,
      analyses,
      notifications,
      savedJobs: saved,
    };
  }

  async requestDeletion(actor: Actor) {
    const lastAdminOf = await this.organizationsWithoutOtherAdmin(actor.userId);
    if (lastAdminOf.length)
      throw new ConflictError(`Make someone else an admin of ${lastAdminOf.join(', ')} first`, 'LAST_ADMIN');
    const scheduled = new Date(Date.now() + this.d.env.DELETION_GRACE_DAYS * DAY);
    await UserModel.updateOne(
      { _id: oid(actor.userId) },
      { $set: { deletionRequestedAt: new Date(), deletionScheduledFor: scheduled } },
    );
    await this.audit.record(actor, { action: 'user.deletion_requested', targetType: 'user', targetId: actor.userId });
    return { scheduledFor: iso(scheduled) };
  }
  async cancelDeletion(actor: Actor) {
    await UserModel.updateOne(
      { _id: oid(actor.userId) },
      { $set: { deletionRequestedAt: null, deletionScheduledFor: null } },
    );
    await this.audit.record(actor, { action: 'user.deletion_cancelled', targetType: 'user', targetId: actor.userId });
  }
  private async organizationsWithoutOtherAdmin(userId: string): Promise<string[]> {
    const mine = await MembershipModel.find({ userId: oid(userId), role: 'org_admin', status: 'active' }).lean();
    const names: string[] = [];
    for (const m of mine) {
      const others = await MembershipModel.countDocuments({
        organizationId: m.organizationId,
        role: 'org_admin',
        status: 'active',
        userId: { $ne: m.userId },
      });
      if (!others)
        names.push(
          (await OrganizationModel.findById(m.organizationId).select('name').lean())?.name ?? 'your organization',
        );
    }
    return names;
  }

  /**
   * Permanent erasure. Files go first, so an interrupted run can be repeated. Applications stay as
   * anonymous rows, which keeps each organization's counts right without keeping the person.
   */
  async erase(userId: string, options: { deleteIdentity: boolean } = { deleteIdentity: true }): Promise<void> {
    const id = oid(userId);
    const user = await UserModel.findById(id);
    if (!user || user.status === 'deleted') return;
    for (const f of await FileAssetModel.find({ ownerId: id, status: { $ne: 'deleted' } })) {
      await this.d.storage.delete(f.storageKey);
      f.set({ status: 'deleted', deletedAt: new Date(), filename: 'deleted', sha256: null });
      await f.save();
    }
    if (options.deleteIdentity) await this.d.identity.deleteUser(user.externalId);
    const all = { crossTenant: 'data subject erasure' };
    await inTransaction(async (session) => {
      const o = { session, ...all };
      await CandidateProfileModel.deleteOne({ userId: id }, { session });
      await ResumeModel.deleteMany({ userId: id }, { session });
      await ResumeAnalysisModel.deleteMany({ candidateId: id }, o);
      await SavedJobModel.deleteMany({ userId: id }, { session });
      await SavedSearchModel.deleteMany({ createdBy: id }, o);
      await NotificationModel.deleteMany({ userId: id }, { session });
      await CandidateMessageModel.deleteMany({ candidateId: id }, o);
      await InvitationModel.deleteMany({ email: user.email }, { session });
      await InterviewModel.updateMany(
        { candidateId: id },
        { $set: { candidateName: 'Deleted candidate' }, $unset: { notes: 1 } },
        o,
      );
      await ApplicationModel.updateMany({ candidateId: id }, anonymize(), o);
      await MembershipModel.updateMany({ userId: id }, { $set: { status: 'removed' } }, { session });
      user.set({
        externalId: `deleted_${userId}`,
        email: `deleted+${userId}@invalid.example`,
        name: 'Deleted user',
        imageUrl: undefined,
        platformRole: null,
        status: 'deleted',
        notificationPreferences: {},
        deletionScheduledFor: null,
      });
      await user.save({ session });
    });
    await this.audit.record(null, { action: 'user.erased', targetType: 'user', targetId: userId });
  }
}

export const anonymize = () => ({
  $set: {
    'candidate.name': 'Deleted candidate',
    'candidate.email': 'deleted@invalid.example',
    'candidate.skills': [],
    'candidate.skillsLower': [],
    'candidate.experience': [],
    'candidate.education': [],
    'candidate.certifications': [],
    'candidate.projects': [],
    resumeId: null,
    resumeFileId: null,
    supportingFileIds: [],
    anonymizedAt: new Date(),
  },
  $unset: {
    'candidate.phone': 1,
    'candidate.location': 1,
    'candidate.headline': 1,
    'candidate.summary': 1,
    'candidate.portfolioUrl': 1,
    'candidate.githubUrl': 1,
    'candidate.linkedinUrl': 1,
    coverLetter: 1,
  },
});
