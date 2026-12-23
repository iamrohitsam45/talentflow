import {
  ANALYSIS_STATUSES,
  AVAILABILITIES,
  EMPLOYMENT_TYPES,
  FEEDBACK_RECOMMENDATIONS,
  FILE_KINDS,
  FILE_STATUSES,
  INTERVIEW_STATUSES,
  INTERVIEW_TYPES,
  JOB_STATUSES,
  NOTIFICATION_CATEGORIES,
  ORG_ROLES,
  RESUME_STATUSES,
  STAGES,
  WORK_MODELS,
  type ExtractedResume,
  type FormattingObservation,
  type KeywordResult,
  type NotificationPreferences,
  type RolePermissionOverrides,
} from '@talentflow/shared-types';
import mongoose, { Schema, type HydratedDocument, type InferSchemaType, type Model } from 'mongoose';
import { tenantGuard } from './tenant-guard';

const Id = Schema.Types.ObjectId;
const base = { timestamps: true, strict: 'throw', strictQuery: 'throw', minimize: false } as const;
const ref = (name: string) => ({ type: Id, ref: name, required: true }) as const;
const optRef = (name: string) => ({ type: Id, ref: name, default: null }) as const;
const orgRef = ref('Organization');
const short = { type: String, trim: true, maxlength: 300 } as const;
const long = { type: String, maxlength: 30_000 } as const;

/* ---------------------------------------------------------------- identity */

const userSchema = new Schema(
  {
    /** Clerk user id, or `dev_…` in development mode. */
    externalId: { type: String, required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, default: '' },
    imageUrl: String,
    /** Only set from Clerk public metadata (server-writable) or the seed script. */
    platformRole: { type: String, enum: ['platform_admin', null], default: null },
    status: { type: String, enum: ['active', 'suspended', 'deleted'], default: 'active' },
    notificationPreferences: { type: Schema.Types.Mixed, default: {} as Partial<NotificationPreferences> },
    /** Clerk `updated_at`, used to ignore webhooks that arrive out of order. */
    externalUpdatedAt: { type: Number, default: 0 },
    deletionRequestedAt: { type: Date, default: null },
    deletionScheduledFor: { type: Date, default: null },
  },
  base,
);
userSchema.index({ email: 1 });
userSchema.index({ deletionScheduledFor: 1 }, { sparse: true });

const organizationSchema = new Schema(
  {
    externalId: { type: String, required: true, unique: true },
    name: { ...short, required: true },
    slug: { type: String, required: true, unique: true },
    website: String,
    about: { type: String, maxlength: 2000 },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    settings: {
      retentionDays: { type: Number, default: 730, min: 30 },
      aiAnalysisEnabled: { type: Boolean, default: true },
      defaultTimeZone: { type: String, default: 'Asia/Kolkata' },
    },
    rolePermissions: { type: Schema.Types.Mixed, default: {} as RolePermissionOverrides },
    createdBy: optRef('User'),
    externalUpdatedAt: { type: Number, default: 0 },
  },
  base,
);

const membershipSchema = new Schema(
  {
    organizationId: orgRef,
    userId: ref('User'),
    externalId: { type: String, sparse: true, unique: true },
    role: { type: String, enum: ORG_ROLES, required: true },
    status: { type: String, enum: ['active', 'removed'], default: 'active' },
    /** Bumped while scheduling, so two overlapping bookings for one interviewer conflict in the database. */
    scheduleVersion: { type: Number, default: 0 },
    externalUpdatedAt: { type: Number, default: 0 },
  },
  base,
);
membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, status: 1 });

const invitationSchema = new Schema(
  {
    organizationId: orgRef,
    email: { type: String, required: true, lowercase: true },
    role: { type: String, enum: ORG_ROLES, required: true },
    status: { type: String, enum: ['pending', 'accepted', 'revoked', 'expired'], default: 'pending' },
    externalId: { type: String, default: null },
    expiresAt: { type: Date, required: true },
    createdBy: ref('User'),
  },
  base,
);
invitationSchema.index(
  { organizationId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
invitationSchema.index({ email: 1, status: 1 });

/* ---------------------------------------------------------------- candidate */

const experience = { title: short, company: short, startDate: short, endDate: short, description: long, _id: false };
const education = { institution: short, degree: short, field: short, endYear: short, _id: false };
const project = { name: short, description: long, url: String, _id: false };
const certification = { name: short, issuer: short, _id: false };
const profileContent = {
  summary: long,
  experience: { type: [experience], default: [] },
  education: { type: [education], default: [] },
  certifications: { type: [certification], default: [] },
  projects: { type: [project], default: [] },
  portfolioUrl: String,
  githubUrl: String,
  linkedinUrl: String,
};

const candidateProfileSchema = new Schema(
  {
    userId: { ...ref('User'), unique: true },
    fullName: { ...short, default: '' },
    phone: short,
    location: short,
    headline: short,
    skills: { type: [String], default: [] },
    yearsExperience: { type: Number, default: 0, min: 0, max: 60 },
    ...profileContent,
    availability: { type: String, enum: AVAILABILITIES, default: 'one_month' },
    preferences: {
      titles: { type: [String], default: [] },
      locations: { type: [String], default: [] },
      employmentTypes: { type: [String], enum: EMPLOYMENT_TYPES, default: [] },
      workModels: { type: [String], enum: WORK_MODELS, default: [] },
    },
  },
  base,
);

/* ---------------------------------------------------------------- files and resumes */

const fileAssetSchema = new Schema(
  {
    ownerId: ref('User'),
    kind: { type: String, enum: FILE_KINDS, required: true },
    filename: { ...short, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
    sha256: { type: String, default: null },
    storageKey: { type: String, required: true, unique: true },
    status: { type: String, enum: FILE_STATUSES, required: true },
    statusReason: String,
    scannedAt: { type: Date, default: null },
    scanner: { type: String, default: null },
    deletedAt: { type: Date, default: null },
  },
  base,
);
fileAssetSchema.index({ ownerId: 1, kind: 1, createdAt: -1 });
fileAssetSchema.index(
  { ownerId: 1, kind: 1, sha256: 1 },
  { unique: true, partialFilterExpression: { sha256: { $type: 'string' }, status: { $in: ['quarantined', 'clean'] } } },
);
fileAssetSchema.index({ status: 1, updatedAt: 1 });

const resumeSchema = new Schema(
  {
    userId: ref('User'),
    fileId: ref('FileAsset'),
    label: { ...short, default: 'Resume' },
    isPrimary: { type: Boolean, default: false },
    status: { type: String, enum: RESUME_STATUSES, default: 'uploaded' },
    statusReason: String,
    /** Extracted text. Excluded from queries by default and never logged. */
    text: { type: String, select: false, maxlength: 200_000 },
    extracted: { type: Schema.Types.Mixed, default: null as ExtractedResume | null },
    observations: { type: Schema.Types.Mixed, default: [] as FormattingObservation[] },
    /** Claims the AI returned without matching evidence in the document. They are discarded, not shown. */
    droppedClaims: { type: Number, default: 0 },
    aiProvider: { type: String, default: null },
    correctedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  base,
);
resumeSchema.index({ userId: 1, deletedAt: 1, createdAt: -1 });
resumeSchema.index({ status: 1, updatedAt: 1 });

const resumeAnalysisSchema = new Schema(
  {
    /** Null when a candidate runs a private comparison. Set when it belongs to an application. */
    organizationId: { type: Id, ref: 'Organization', default: null },
    applicationId: optRef('Application'),
    candidateId: ref('User'),
    resumeId: ref('Resume'),
    jobId: ref('Job'),
    criteriaVersion: { type: Number, default: 0 },
    status: { type: String, enum: ANALYSIS_STATUSES, default: 'queued' },
    statusReason: String,
    keywords: { type: Schema.Types.Mixed, default: [] as KeywordResult[] },
    coverage: {
      requiredFound: { type: Number, default: 0 },
      requiredTotal: { type: Number, default: 0 },
      preferredFound: { type: Number, default: 0 },
      preferredTotal: { type: Number, default: 0 },
    },
    experience: { type: Schema.Types.Mixed, default: null },
    observations: { type: Schema.Types.Mixed, default: [] as FormattingObservation[] },
    recommendations: { type: Schema.Types.Mixed, default: [] as { text: string; basis: string }[] },
    aiProvider: { type: String, default: 'mock' },
    completedAt: { type: Date, default: null },
    createdBy: ref('User'),
  },
  base,
);
resumeAnalysisSchema.index({ candidateId: 1, createdAt: -1 });
resumeAnalysisSchema.index(
  { applicationId: 1 },
  { unique: true, partialFilterExpression: { applicationId: { $type: 'objectId' } } },
);
resumeAnalysisSchema.index({ organizationId: 1, jobId: 1 });
resumeAnalysisSchema.index({ status: 1, updatedAt: 1 });
tenantGuard(resumeAnalysisSchema);

/* ---------------------------------------------------------------- jobs */

const jobSchema = new Schema(
  {
    organizationId: orgRef,
    title: { ...short, required: true },
    department: { ...short, required: true },
    descriptionHtml: { ...long, required: true },
    responsibilities: { type: [String], default: [] },
    requiredSkills: { type: [String], default: [] },
    preferredSkills: { type: [String], default: [] },
    minExperience: { type: Number, default: 0, min: 0 },
    maxExperience: { type: Number, default: null },
    education: String,
    location: { ...short, required: true },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, required: true },
    workModel: { type: String, enum: WORK_MODELS, required: true },
    compensation: { type: { min: Number, max: Number, currency: String, period: String }, _id: false, default: null },
    deadline: { type: Date, default: null },
    status: { type: String, enum: JOB_STATUSES, default: 'draft' },
    publishedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    recruiterIds: { type: [{ type: Id, ref: 'User' }], default: [] },
    hiringManagerIds: { type: [{ type: Id, ref: 'User' }], default: [] },
    /** Application-managed optimistic concurrency counter. */
    version: { type: Number, default: 0 },
    createdBy: ref('User'),
  },
  base,
);
jobSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
jobSchema.index({ status: 1, publishedAt: -1 });
jobSchema.index({ status: 1, requiredSkills: 1 });
tenantGuard(jobSchema);

const jobCriteriaSchema = new Schema(
  {
    organizationId: orgRef,
    jobId: { ...ref('Job'), unique: true },
    version: { type: Number, default: 1 },
    criteria: {
      type: [
        {
          skill: { ...short, required: true },
          requirement: { type: String, enum: ['required', 'preferred'], required: true },
          aliases: { type: [String], default: [] },
          _id: false,
        },
      ],
      default: [],
    },
    createdBy: ref('User'),
  },
  base,
);
tenantGuard(jobCriteriaSchema);

/* ---------------------------------------------------------------- applications */

const applicationSchema = new Schema(
  {
    organizationId: orgRef,
    jobId: ref('Job'),
    jobTitle: { ...short, required: true },
    candidateId: ref('User'),
    resumeId: optRef('Resume'),
    resumeFileId: optRef('FileAsset'),
    supportingFileIds: { type: [{ type: Id, ref: 'FileAsset' }], default: [] },
    /**
     * What the candidate chose to share when applying. The organization searches and reads this
     * snapshot only, never the live profile, which keeps candidate search inside the tenant.
     */
    candidate: {
      name: { ...short, required: true },
      email: { type: String, required: true },
      phone: String,
      location: String,
      headline: String,
      skills: { type: [String], default: [] },
      skillsLower: { type: [String], default: [] },
      yearsExperience: { type: Number, default: 0 },
      availability: { type: String, enum: AVAILABILITIES, default: 'one_month' },
      ...profileContent,
    },
    coverLetter: { type: String, maxlength: 5000 },
    aiNoticeAcknowledgedAt: { type: Date, required: true },
    stage: { type: String, enum: STAGES, default: 'applied' },
    stageChangedAt: { type: Date, required: true },
    firstReviewedAt: { type: Date, default: null },
    submittedAt: { type: Date, required: true },
    assignedRecruiterId: optRef('User'),
    /** Hiring managers and interviewers who may see this application. */
    reviewerIds: { type: [{ type: Id, ref: 'User' }], default: [] },
    coverage: { type: { requiredFound: Number, requiredTotal: Number }, _id: false, default: null },
    recommendation: {
      type: {
        value: { type: String, enum: FEEDBACK_RECOMMENDATIONS },
        rationale: String,
        byId: { type: Id, ref: 'User' },
        byName: String,
        at: Date,
      },
      _id: false,
      default: null,
    },
    version: { type: Number, default: 0 },
    anonymizedAt: { type: Date, default: null },
  },
  base,
);
applicationSchema.index({ jobId: 1, candidateId: 1 }, { unique: true });
applicationSchema.index({ candidateId: 1, submittedAt: -1 });
applicationSchema.index({ organizationId: 1, submittedAt: -1 });
applicationSchema.index({ organizationId: 1, jobId: 1, stage: 1, stageChangedAt: -1 });
applicationSchema.index({ organizationId: 1, 'candidate.skillsLower': 1 });
applicationSchema.index({ organizationId: 1, 'candidate.yearsExperience': 1 });
applicationSchema.index({ organizationId: 1, 'candidate.name': 1 });
applicationSchema.index({ organizationId: 1, reviewerIds: 1 });
applicationSchema.index({ organizationId: 1, assignedRecruiterId: 1, stage: 1 });
tenantGuard(applicationSchema);

const stageHistorySchema = new Schema(
  {
    organizationId: orgRef,
    applicationId: ref('Application'),
    jobId: ref('Job'),
    from: { type: String, enum: [...STAGES, null], default: null },
    to: { type: String, enum: STAGES, required: true },
    reason: { type: String, maxlength: 1000 },
    /** Milliseconds spent in the previous stage. */
    msInPrevious: { type: Number, default: 0 },
    actorId: ref('User'),
    actorName: { type: String, default: '' },
  },
  base,
);
stageHistorySchema.index({ organizationId: 1, applicationId: 1, createdAt: 1 });
stageHistorySchema.index({ organizationId: 1, createdAt: 1, to: 1 });
tenantGuard(stageHistorySchema);

const recruiterNoteSchema = new Schema(
  {
    organizationId: orgRef,
    applicationId: ref('Application'),
    body: { type: String, required: true, maxlength: 5000 },
    createdBy: ref('User'),
    authorName: { type: String, default: '' },
  },
  base,
);
recruiterNoteSchema.index({ organizationId: 1, applicationId: 1, createdAt: -1 });
tenantGuard(recruiterNoteSchema);

const candidateMessageSchema = new Schema(
  {
    organizationId: orgRef,
    applicationId: ref('Application'),
    candidateId: ref('User'),
    subject: { ...short, required: true },
    body: { type: String, required: true, maxlength: 5000 },
    createdBy: ref('User'),
    authorName: { type: String, default: '' },
  },
  base,
);
candidateMessageSchema.index({ organizationId: 1, applicationId: 1, createdAt: -1 });
tenantGuard(candidateMessageSchema);

/* ---------------------------------------------------------------- interviews */

const interviewSchema = new Schema(
  {
    organizationId: orgRef,
    applicationId: ref('Application'),
    jobId: ref('Job'),
    jobTitle: short,
    candidateId: ref('User'),
    candidateName: short,
    type: { type: String, enum: INTERVIEW_TYPES, required: true },
    status: { type: String, enum: INTERVIEW_STATUSES, default: 'scheduled' },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    timeZone: { type: String, required: true },
    meetingUrl: String,
    notes: { type: String, maxlength: 2000 },
    interviewerIds: { type: [{ type: Id, ref: 'User' }], required: true },
    cancelReason: String,
    history: {
      type: [{ action: String, at: Date, startsAt: Date, reason: String, byId: { type: Id, ref: 'User' }, _id: false }],
      default: [],
    },
    /** Reminder offsets (hours before start) already sent. */
    remindersSent: { type: [Number], default: [] },
    version: { type: Number, default: 0 },
    createdBy: ref('User'),
  },
  base,
);
interviewSchema.index({ organizationId: 1, startsAt: 1 });
interviewSchema.index({ candidateId: 1, startsAt: 1 });
interviewSchema.index({ status: 1, startsAt: 1 });
interviewSchema.index({ organizationId: 1, interviewerIds: 1, startsAt: 1 });
interviewSchema.index(
  { applicationId: 1, startsAt: 1 },
  { unique: true, partialFilterExpression: { status: 'scheduled' } },
);
tenantGuard(interviewSchema);

const interviewFeedbackSchema = new Schema(
  {
    organizationId: orgRef,
    interviewId: ref('Interview'),
    applicationId: ref('Application'),
    createdBy: ref('User'),
    ratings: {
      type: [{ criterion: short, score: { type: Number, min: 1, max: 5 }, note: String, _id: false }],
      required: true,
    },
    strengths: { type: String, required: true },
    concerns: { type: String, required: true },
    recommendation: { type: String, enum: FEEDBACK_RECOMMENDATIONS, required: true },
  },
  base,
);
interviewFeedbackSchema.index({ interviewId: 1, createdBy: 1 }, { unique: true });
interviewFeedbackSchema.index({ organizationId: 1, applicationId: 1 });
tenantGuard(interviewFeedbackSchema);

/* ---------------------------------------------------------------- platform records */

const notificationSchema = new Schema(
  {
    organizationId: { type: Id, ref: 'Organization', default: null },
    userId: ref('User'),
    category: { type: String, enum: NOTIFICATION_CATEGORIES, required: true },
    title: { ...short, required: true },
    body: { type: String, default: '', maxlength: 1000 },
    link: String,
    /** The same event never notifies the same person twice. */
    dedupeKey: { type: String, required: true, unique: true },
    inApp: { type: Boolean, default: true },
    readAt: { type: Date, default: null },
    /** Acts as an outbox: a sweep re-enqueues emails still pending after a lost queue message. */
    email: {
      status: { type: String, enum: ['none', 'pending', 'sending', 'sent', 'failed'], default: 'none' },
      attempts: { type: Number, default: 0 },
      sentAt: { type: Date, default: null },
      claimedAt: { type: Date, default: null },
      ics: { type: String, default: null },
    },
  },
  base,
);
notificationSchema.index({ userId: 1, inApp: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, inApp: 1, readAt: 1 });
notificationSchema.index({ 'email.status': 1, updatedAt: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86_400 });

const auditLogSchema = new Schema(
  {
    organizationId: { type: Id, ref: 'Organization', default: null },
    actorId: optRef('User'),
    actorName: { type: String, default: 'System' },
    action: { type: String, required: true },
    targetType: { type: String, required: true },
    targetId: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    requestId: String,
  },
  { ...base, timestamps: { createdAt: true, updatedAt: false } },
);
auditLogSchema.index({ organizationId: 1, createdAt: -1 });
auditLogSchema.index({ organizationId: 1, action: 1, createdAt: -1 });
auditLogSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
  { query: true, document: false },
  () => {
    throw new Error('Audit logs are append-only');
  },
);

const aiUsageSchema = new Schema(
  {
    organizationId: { type: Id, ref: 'Organization', default: null },
    userId: optRef('User'),
    operation: { type: String, required: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    success: { type: Boolean, required: true },
    errorCode: String,
  },
  { ...base, suppressReservedKeysWarning: true },
);
aiUsageSchema.index({ organizationId: 1, createdAt: -1 });
aiUsageSchema.index({ userId: 1, createdAt: -1 });
aiUsageSchema.index({ createdAt: -1 });

const savedJobSchema = new Schema({ userId: ref('User'), jobId: ref('Job') }, base);
savedJobSchema.index({ userId: 1, jobId: 1 }, { unique: true });

const savedSearchSchema = new Schema(
  {
    organizationId: orgRef,
    createdBy: ref('User'),
    name: { ...short, required: true },
    filters: { type: Schema.Types.Mixed, required: true },
  },
  base,
);
savedSearchSchema.index({ organizationId: 1, createdBy: 1, name: 1 }, { unique: true });
tenantGuard(savedSearchSchema);

const webhookEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true },
    type: { type: String, required: true },
    status: { type: String, enum: ['processing', 'processed', 'failed'], default: 'processing' },
    attempts: { type: Number, default: 1 },
    error: String,
    processedAt: { type: Date, default: null },
  },
  base,
);
webhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86_400 });

const idempotencySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    fingerprint: { type: String, required: true },
    status: { type: Number, default: null },
    response: { type: Schema.Types.Mixed, default: null },
  },
  base,
);
idempotencySchema.index({ createdAt: 1 }, { expireAfterSeconds: 86_400 });

const platformSettingSchema = new Schema(
  { key: { type: String, required: true, unique: true }, value: { type: Schema.Types.Mixed, required: true } },
  base,
);
const heartbeatSchema = new Schema(
  { service: { type: String, required: true, unique: true }, at: { type: Date, required: true } },
  base,
);

/** Reuse compiled models across hot reloads and test files. */
function define<S extends Schema>(name: string, schema: S): Model<InferSchemaType<S>> {
  return (mongoose.models[name] ?? mongoose.model(name, schema)) as Model<InferSchemaType<S>>;
}

export const UserModel = define('User', userSchema);
export const OrganizationModel = define('Organization', organizationSchema);
export const MembershipModel = define('OrganizationMembership', membershipSchema);
export const InvitationModel = define('Invitation', invitationSchema);
export const CandidateProfileModel = define('CandidateProfile', candidateProfileSchema);
export const FileAssetModel = define('FileAsset', fileAssetSchema);
export const ResumeModel = define('Resume', resumeSchema);
export const ResumeAnalysisModel = define('ResumeAnalysis', resumeAnalysisSchema);
export const JobModel = define('Job', jobSchema);
export const JobCriteriaModel = define('JobCriteria', jobCriteriaSchema);
export const ApplicationModel = define('Application', applicationSchema);
export const StageHistoryModel = define('ApplicationStageHistory', stageHistorySchema);
export const RecruiterNoteModel = define('RecruiterNote', recruiterNoteSchema);
export const CandidateMessageModel = define('CandidateMessage', candidateMessageSchema);
export const InterviewModel = define('Interview', interviewSchema);
export const InterviewFeedbackModel = define('InterviewFeedback', interviewFeedbackSchema);
export const NotificationModel = define('Notification', notificationSchema);
export const AuditLogModel = define('AuditLog', auditLogSchema);
export const AIUsageModel = define('AIUsage', aiUsageSchema);
export const SavedJobModel = define('SavedJob', savedJobSchema);
export const SavedSearchModel = define('SavedSearch', savedSearchSchema);
export const WebhookEventModel = define('WebhookEvent', webhookEventSchema);
export const IdempotencyModel = define('IdempotencyRecord', idempotencySchema);
export const PlatformSettingModel = define('PlatformSetting', platformSettingSchema);
export const HeartbeatModel = define('Heartbeat', heartbeatSchema);

type DocOf<M> = M extends Model<infer T> ? HydratedDocument<T> : never;
export type UserDoc = DocOf<typeof UserModel>;
export type OrganizationDoc = DocOf<typeof OrganizationModel>;
export type MembershipDoc = DocOf<typeof MembershipModel>;
export type InvitationDoc = DocOf<typeof InvitationModel>;
export type CandidateProfileDoc = DocOf<typeof CandidateProfileModel>;
export type FileAssetDoc = DocOf<typeof FileAssetModel>;
export type ResumeDoc = DocOf<typeof ResumeModel>;
export type ResumeAnalysisDoc = DocOf<typeof ResumeAnalysisModel>;
export type JobDoc = DocOf<typeof JobModel>;
export type ApplicationDoc = DocOf<typeof ApplicationModel>;
export type InterviewDoc = DocOf<typeof InterviewModel>;
export type NotificationDoc = DocOf<typeof NotificationModel>;

export async function connectDatabase(uri: string, maxPoolSize: number): Promise<void> {
  mongoose.set('strictQuery', 'throw');
  await mongoose.connect(uri, {
    maxPoolSize,
    serverSelectionTimeoutMS: 10_000,
    socketTimeoutMS: 45_000,
    autoIndex: false,
    // Otherwise a missing optional field is stored as null and fails validation when it is sent back.
    ignoreUndefined: true,
  });
  // A standalone server connects normally, then fails on the first transaction. Say so at startup.
  const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid')
    throw new Error(
      'MongoDB must be a replica set, because transactions need one. Run "npm run infra:up", or use Atlas.',
    );
}
/** Called on boot. Creating indexes that already exist is a no-op. */
export async function ensureIndexes(): Promise<void> {
  for (const model of Object.values(mongoose.models)) await model.createIndexes();
}
export const disconnectDatabase = (): Promise<void> => mongoose.disconnect();
