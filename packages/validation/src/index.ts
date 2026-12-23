import {
  ALL_PERMISSIONS,
  AVAILABILITIES,
  EMPLOYMENT_TYPES,
  FEEDBACK_RECOMMENDATIONS,
  FILE_KINDS,
  INTERVIEW_TYPES,
  NOTIFICATION_CATEGORIES,
  ORG_ROLES,
  STAGES,
  WORK_MODELS,
  type Permission,
} from '@talentflow/shared-types';
import { z } from 'zod';

/* ------------------------------------------------------------------ primitives */

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Not a valid id');
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`);
const required = (max: number, label = 'This field') => text(max).min(1, `${label} is required`);
/** Empty form inputs mean "not provided". */
const optionalText = (max: number) =>
  text(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** Only http(s) links are stored, so a profile can never carry a javascript: or data: URL. */
export const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  }, 'Enter a full link starting with https://');
const optionalUrl = z
  .union([z.literal(''), httpUrl])
  .optional()
  .transform((v) => (v ? v : undefined));
const skillList = (max: number) =>
  z
    .array(required(60, 'Skill'))
    .max(max)
    .transform((list) => {
      const seen = new Set<string>();
      return list.filter((s) => !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
    });
const isoDate = z.iso.datetime({ offset: true });
const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).max(20)).optional();

export const timeZone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');

export const pagination = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export const idParams = z.object({ id: objectId });

/* ------------------------------------------------------------------ profile */

const experienceItem = z.object({
  title: required(120, 'Title'),
  company: required(120, 'Company'),
  startDate: optionalText(20),
  endDate: optionalText(20),
  description: optionalText(3000),
});
const educationItem = z.object({
  institution: required(160, 'Institution'),
  degree: optionalText(120),
  field: optionalText(120),
  endYear: optionalText(10),
});
const projectItem = z.object({
  name: required(120, 'Name'),
  description: optionalText(2000),
  url: optionalUrl,
});
const certificationItem = z.object({ name: required(160, 'Name'), issuer: optionalText(120) });

export const candidateProfileSchema = z.object({
  fullName: required(120, 'Your name'),
  phone: optionalText(30),
  location: optionalText(120),
  headline: optionalText(160),
  summary: optionalText(3000),
  skills: skillList(80),
  yearsExperience: z.coerce.number().min(0).max(60),
  experience: z.array(experienceItem).max(30),
  education: z.array(educationItem).max(15),
  certifications: z.array(certificationItem).max(30),
  projects: z.array(projectItem).max(30),
  portfolioUrl: optionalUrl,
  githubUrl: optionalUrl,
  linkedinUrl: optionalUrl,
  availability: z.enum(AVAILABILITIES),
  preferences: z.object({
    titles: z.array(required(80)).max(10),
    locations: z.array(required(80)).max(10),
    employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)),
    workModels: z.array(z.enum(WORK_MODELS)),
  }),
});
export type CandidateProfileInput = z.output<typeof candidateProfileSchema>;
export type CandidateProfileForm = z.input<typeof candidateProfileSchema>;

/* ------------------------------------------------------------------ jobs */

const jobFields = z.object({
  title: required(140, 'Job title'),
  department: required(80, 'Department'),
  descriptionHtml: required(30_000, 'Description'),
  responsibilities: z.array(required(400, 'Responsibility')).max(25),
  requiredSkills: skillList(30),
  preferredSkills: skillList(30),
  minExperience: z.coerce.number().min(0).max(50),
  maxExperience: z.coerce.number().min(0).max(50).nullish(),
  education: optionalText(300),
  location: required(120, 'Location'),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  workModel: z.enum(WORK_MODELS),
  compensation: z
    .object({
      min: z.coerce.number().min(0).optional(),
      max: z.coerce.number().min(0).optional(),
      currency: z.string().length(3).toUpperCase(),
      period: z.enum(['year', 'month', 'hour']),
    })
    .refine((c) => c.min === undefined || c.max === undefined || c.max >= c.min, {
      path: ['max'],
      message: 'Maximum must be at least the minimum',
    })
    .nullish(),
  deadline: isoDate.nullish(),
  recruiterIds: z.array(objectId).max(20).default([]),
  hiringManagerIds: z.array(objectId).max(20).default([]),
});
const experienceRange = {
  check: (j: { minExperience: number; maxExperience?: number | null }) =>
    j.maxExperience === null || j.maxExperience === undefined || j.maxExperience >= j.minExperience,
  error: { path: ['maxExperience'], message: 'Maximum must be at least the minimum' },
};
export const jobSchema = jobFields.refine(experienceRange.check, experienceRange.error);
export const jobUpdateSchema = jobFields
  .extend({ version: z.number().int().min(0) })
  .refine(experienceRange.check, experienceRange.error);
export type JobInput = z.output<typeof jobSchema>;
export type JobForm = z.input<typeof jobSchema>;

export const jobStatusSchema = z.object({ status: z.enum(['published', 'closed', 'archived']) });
export const jobSearchSchema = pagination.extend({
  q: optionalText(100),
  location: optionalText(100),
  maxYears: z.coerce.number().min(0).max(50).optional(),
  employmentTypes: csv(z.enum(EMPLOYMENT_TYPES)),
  workModels: csv(z.enum(WORK_MODELS)),
  skills: csv(z.string().max(60)),
  sort: z.enum(['newest', 'deadline']).default('newest'),
});
export const orgJobListSchema = pagination.extend({
  q: optionalText(100),
  status: z.enum(['draft', 'published', 'closed', 'archived']).optional(),
});
export const jobCriteriaSchema = z.object({
  criteria: z
    .array(
      z.object({
        skill: required(60, 'Skill'),
        requirement: z.enum(['required', 'preferred']),
        aliases: z.array(required(60)).max(10).default([]),
      }),
    )
    .max(60),
});

/* ------------------------------------------------------------------ applications */

export const applySchema = z.object({
  jobId: objectId,
  resumeId: objectId,
  supportingFileIds: z.array(objectId).max(5).default([]),
  coverLetter: optionalText(5000),
  aiNoticeAcknowledged: z.literal(true, { error: 'Confirm that you have read the AI notice' }),
});
export const moveStageSchema = z.object({
  stage: z.enum(STAGES),
  expectedVersion: z.number().int().min(0),
  reason: optionalText(1000),
  /** Must be true for offer, hire and reject. A person has to confirm these explicitly. */
  confirm: z.boolean().default(false),
});
export const bulkMoveSchema = z.object({
  items: z
    .array(z.object({ id: objectId, expectedVersion: z.number().int().min(0) }))
    .min(1)
    .max(100),
  stage: z.enum(STAGES),
});
export const assignRecruiterSchema = z.object({ recruiterId: objectId.nullable() });
export const noteSchema = z.object({ body: required(5000, 'Note') });
export const messageSchema = z.object({ subject: required(150, 'Subject'), body: required(5000, 'Message') });
export const recommendationSchema = z.object({
  value: z.enum(FEEDBACK_RECOMMENDATIONS),
  rationale: required(2000, 'Rationale'),
});
export const withdrawSchema = z.object({ reason: optionalText(500) });

export const applicationFilterSchema = z.object({
  q: optionalText(100),
  jobId: objectId.optional(),
  stages: csv(z.enum(STAGES)),
  skills: csv(z.string().max(60)),
  minYears: z.coerce.number().min(0).max(60).optional(),
  maxYears: z.coerce.number().min(0).max(60).optional(),
  availability: csv(z.enum(AVAILABILITIES)),
  recruiterId: objectId.optional(),
});
export const applicationListSchema = applicationFilterSchema.extend({
  ...pagination.shape,
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sort: z.enum(['newest', 'oldest', 'name', 'experience']).default('newest'),
});
export type ApplicationListQuery = z.output<typeof applicationListSchema>;
export const savedSearchSchema = z.object({
  name: required(80, 'Name'),
  filters: applicationFilterSchema,
});

/* ------------------------------------------------------------------ files, resumes, analysis */

export const fileIntentSchema = z.object({
  kind: z.enum(FILE_KINDS),
  filename: required(200, 'File name'),
  mimeType: z.enum(['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  size: z.number().int().positive(),
});
export const uploadKindSchema = z.object({ kind: z.enum(FILE_KINDS) });
export const fileUrlQuery = z.object({ disposition: z.enum(['inline', 'attachment']).default('inline') });

export const createResumeSchema = z.object({
  fileId: objectId,
  label: optionalText(80),
  replaceResumeId: objectId.optional(),
});
const evidence = text(600).default('');
export const extractedResumeSchema = z.object({
  skills: z.array(z.object({ value: required(80), evidence })).max(120),
  employment: z.array(experienceItem.extend({ evidence })).max(40),
  education: z.array(educationItem.extend({ evidence })).max(20),
  certifications: z.array(certificationItem.extend({ evidence })).max(40),
  projects: z.array(projectItem.extend({ evidence })).max(40),
  accomplishments: z.array(z.object({ value: required(500), evidence })).max(40),
  statedExperienceYears: z.object({ years: z.number().min(0).max(60), evidence }).nullable(),
});
export const correctResumeSchema = z.object({
  extracted: extractedResumeSchema,
  applyToProfile: z.boolean().default(false),
});
export const createAnalysisSchema = z.object({ resumeId: objectId, jobId: objectId });
export const analysisOverrideSchema = z.object({
  skill: required(60),
  evidenceStatus: z.enum(['supported', 'needs_verification', 'not_found']),
  note: required(500, 'Note'),
});

/* ------------------------------------------------------------------ interviews */

const interviewCore = {
  startsAt: isoDate,
  durationMinutes: z.coerce.number().int().min(15).max(480),
  timeZone,
  meetingUrl: optionalUrl,
};
export const interviewSchema = z.object({
  applicationId: objectId,
  type: z.enum(INTERVIEW_TYPES),
  ...interviewCore,
  interviewerIds: z.array(objectId).min(1, 'Choose at least one interviewer').max(10),
  notes: optionalText(2000),
});
export type InterviewInput = z.output<typeof interviewSchema>;
export type InterviewForm = z.input<typeof interviewSchema>;
export const rescheduleSchema = z.object({
  ...interviewCore,
  reason: optionalText(500),
  version: z.number().int().min(0),
});
export const cancelInterviewSchema = z.object({ reason: required(500, 'Reason') });
export const interviewListSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  applicationId: objectId.optional(),
});
export const feedbackSchema = z.object({
  ratings: z
    .array(
      z.object({
        criterion: required(80, 'Criterion'),
        score: z.coerce.number().int().min(1).max(5),
        note: optionalText(500),
      }),
    )
    .min(1)
    .max(12),
  strengths: required(2000, 'Strengths'),
  concerns: required(2000, 'Concerns'),
  recommendation: z.enum(FEEDBACK_RECOMMENDATIONS),
});
export type FeedbackForm = z.input<typeof feedbackSchema>;

/* ------------------------------------------------------------------ organizations */

export const createOrgSchema = z.object({ name: required(100, 'Organization name') });
export const orgSettingsSchema = z.object({
  name: required(100, 'Organization name'),
  website: optionalUrl,
  about: optionalText(2000),
  settings: z.object({
    retentionDays: z.coerce.number().int().min(30, 'At least 30 days').max(3650),
    aiAnalysisEnabled: z.boolean(),
    defaultTimeZone: timeZone,
  }),
});
export type OrgSettingsForm = z.input<typeof orgSettingsSchema>;
const permissionEnum = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);
export const rolePermissionsSchema = z.object({
  recruiter: z.array(permissionEnum),
  hiring_manager: z.array(permissionEnum),
});
export const inviteSchema = z.object({ email: z.email('Enter a valid email').toLowerCase(), role: z.enum(ORG_ROLES) });
export const memberRoleSchema = z.object({ role: z.enum(ORG_ROLES) });

/* ------------------------------------------------------------------ notifications, analytics, admin */

export const notificationListSchema = pagination.extend({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
const channel = z.object({ inApp: z.boolean(), email: z.boolean() });
export const notificationPreferencesSchema = z.object(
  Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, channel])) as Record<
    (typeof NOTIFICATION_CATEGORIES)[number],
    typeof channel
  >,
);
export const analyticsQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional(), jobId: objectId.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: 'End must be after start' });
export const reportParams = z.object({
  type: z.enum(['applications', 'jobs', 'interviews', 'workload']),
});
export const auditQuerySchema = pagination.extend({ action: optionalText(60) });
export const adminOrgListSchema = pagination.extend({ q: optionalText(100) });
export const adminStatusSchema = z.object({ status: z.enum(['active', 'suspended']), reason: required(500, 'Reason') });
export const platformSettingsSchema = z.object({
  aiEnabled: z.boolean(),
  aiDailyLimitPerOrg: z.coerce.number().int().min(0).max(100_000),
  aiDailyLimitPerCandidate: z.coerce.number().int().min(0).max(1000),
  maxUploadMb: z.coerce.number().int().min(1).max(50),
  orgCreationEnabled: z.boolean(),
});
export type PlatformSettings = z.output<typeof platformSettingsSchema>;

export const devLoginSchema = z.object({ email: z.email().toLowerCase() });
export const devSignUpSchema = z.object({
  email: z.email('Enter a valid email').toLowerCase(),
  name: required(120, 'Your name'),
});
