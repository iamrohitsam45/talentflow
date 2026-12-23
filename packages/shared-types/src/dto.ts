import type {
  AnalysisStatus,
  Availability,
  EmploymentType,
  EvidenceStatus,
  FeedbackRecommendation,
  FileKind,
  FileStatus,
  InterviewStatus,
  InterviewType,
  JobStatus,
  MatchStatus,
  NotificationCategory,
  ResumeStatus,
  Stage,
  WorkModel,
} from './domain';
import type { OrgRole, Permission, RolePermissionOverrides } from './roles';

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: PageMeta;
}
export interface ApiFailure {
  success: false;
  error: { code: string; message: string; details?: unknown; requestId?: string };
}
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  externalId: string;
  status: 'active' | 'suspended';
}
export interface SessionDto {
  user: { id: string; email: string; name: string; imageUrl?: string; platformRole: 'platform_admin' | null };
  organizations: OrgSummary[];
  activeOrganizationId: string | null;
  role: OrgRole | null;
  permissions: Permission[];
  deletionScheduledFor: string | null;
}
export interface PersonRef {
  id: string;
  name: string;
  email?: string;
}

export interface ExperienceItem {
  title: string;
  company: string;
  startDate?: string;
  endDate?: string;
  description?: string;
}
export interface EducationItem {
  institution: string;
  degree?: string;
  field?: string;
  endYear?: string;
}
export interface ProjectItem {
  name: string;
  description?: string;
  url?: string;
}
export interface CertificationItem {
  name: string;
  issuer?: string;
}
export interface CandidateProfileDto {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  headline?: string;
  summary?: string;
  skills: string[];
  yearsExperience: number;
  experience: ExperienceItem[];
  education: EducationItem[];
  certifications: CertificationItem[];
  projects: ProjectItem[];
  portfolioUrl?: string;
  githubUrl?: string;
  linkedinUrl?: string;
  availability: Availability;
  preferences: {
    titles: string[];
    locations: string[];
    employmentTypes: EmploymentType[];
    workModels: WorkModel[];
  };
  completion: { percent: number; missing: string[] };
}

export interface JobDto {
  id: string;
  organizationId: string;
  organizationName?: string;
  title: string;
  department: string;
  descriptionHtml: string;
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  minExperience: number;
  maxExperience?: number | null;
  education?: string;
  location: string;
  employmentType: EmploymentType;
  workModel: WorkModel;
  compensation?: { min?: number; max?: number; currency: string; period: 'year' | 'month' | 'hour' } | null;
  deadline?: string | null;
  status: JobStatus;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  recruiterIds?: string[];
  hiringManagerIds?: string[];
  applicationCount?: number;
  saved?: boolean;
  applied?: boolean;
}

export interface FileAssetDto {
  id: string;
  kind: FileKind;
  filename: string;
  mimeType: string;
  size: number;
  status: FileStatus;
  statusReason?: string;
  createdAt: string;
}
export interface PresignedUpload {
  file: FileAssetDto;
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresIn: number };
}

export interface EvidencedValue {
  value: string;
  evidence: string;
}
export interface ExtractedResume {
  skills: EvidencedValue[];
  employment: (ExperienceItem & { evidence: string })[];
  education: (EducationItem & { evidence: string })[];
  certifications: (CertificationItem & { evidence: string })[];
  projects: (ProjectItem & { evidence: string })[];
  accomplishments: EvidencedValue[];
  statedExperienceYears: { years: number; evidence: string } | null;
}
export interface FormattingObservation {
  severity: 'info' | 'warning';
  message: string;
}
export interface ResumeDto {
  id: string;
  label: string;
  isPrimary: boolean;
  status: ResumeStatus;
  statusReason?: string;
  file: FileAssetDto;
  extracted: ExtractedResume | null;
  observations: FormattingObservation[];
  droppedClaims: number;
  aiProvider: string | null;
  correctedAt: string | null;
  createdAt: string;
}

export interface KeywordResult {
  skill: string;
  requirement: 'required' | 'preferred';
  match: MatchStatus;
  matchedAs?: string;
  evidenceStatus: EvidenceStatus;
  evidence: string[];
  explanation: string;
  reviewerOverride?: { evidenceStatus: EvidenceStatus; note: string; byName: string; at: string } | null;
}
export interface AnalysisDto {
  id: string;
  resumeId: string;
  jobId: string;
  jobTitle: string;
  applicationId?: string | null;
  status: AnalysisStatus;
  statusReason?: string;
  keywords: KeywordResult[];
  coverage: { requiredFound: number; requiredTotal: number; preferredFound: number; preferredTotal: number };
  experience: { requiredMin: number; stated: number | null; explanation: string };
  observations: FormattingObservation[];
  recommendations: { text: string; basis: string }[];
  aiProvider: string;
  isMock: boolean;
  createdAt: string;
  completedAt?: string | null;
}

export interface ApplicationCandidate {
  id: string;
  name: string;
  email: string;
  phone?: string;
  location?: string;
  headline?: string;
  skills: string[];
  yearsExperience: number;
  availability: Availability;
}
export interface ApplicationCard {
  id: string;
  jobId: string;
  jobTitle: string;
  candidate: ApplicationCandidate;
  stage: Stage;
  version: number;
  submittedAt: string;
  stageChangedAt: string;
  assignedRecruiter: PersonRef | null;
  coverage: { requiredFound: number; requiredTotal: number } | null;
}
export interface TimelineEntry {
  id: string;
  type: 'stage' | 'note' | 'interview' | 'message' | 'decision' | 'assignment';
  title: string;
  body?: string;
  actor?: string;
  at: string;
}
export interface ApplicationDetail extends ApplicationCard {
  profile: Pick<
    CandidateProfileDto,
    | 'summary'
    | 'experience'
    | 'education'
    | 'certifications'
    | 'projects'
    | 'portfolioUrl'
    | 'githubUrl'
    | 'linkedinUrl'
  >;
  coverLetter?: string;
  resumeFile: FileAssetDto | null;
  supportingFiles: FileAssetDto[];
  timeline: TimelineEntry[];
  allowedTransitions: Stage[];
  recommendation: { value: FeedbackRecommendation; rationale: string; byName: string; at: string } | null;
}
export interface CandidateApplicationDto {
  id: string;
  job: { id: string; title: string; organizationName: string; location: string; status: JobStatus };
  stage: Stage;
  version: number;
  submittedAt: string;
  stageChangedAt: string;
  timeline: TimelineEntry[];
  messages: { id: string; subject: string; body: string; sentAt: string }[];
  coverLetter?: string;
  canWithdraw: boolean;
}

export interface FeedbackDto {
  id: string;
  interviewer: PersonRef;
  ratings: { criterion: string; score: number; note?: string }[];
  strengths: string;
  concerns: string;
  recommendation: FeedbackRecommendation;
  submittedAt: string;
}
export interface InterviewDto {
  id: string;
  applicationId: string;
  jobTitle: string;
  organizationName?: string;
  candidate: PersonRef;
  type: InterviewType;
  status: InterviewStatus;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  timeZone: string;
  meetingUrl?: string;
  notes?: string;
  interviewers: PersonRef[];
  cancelReason?: string;
  version: number;
  history: { action: string; at: string; startsAt: string; reason?: string }[];
  myFeedbackSubmitted: boolean;
}

export interface NotificationDto {
  id: string;
  category: NotificationCategory;
  title: string;
  body: string;
  link?: string;
  readAt: string | null;
  createdAt: string;
}
export type NotificationPreferences = Record<NotificationCategory, { inApp: boolean; email: boolean }>;

export interface MemberDto {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: OrgRole;
  joinedAt: string;
}
export interface InvitationDto {
  id: string;
  email: string;
  role: OrgRole;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  organizationName: string;
  expiresAt: string;
  createdAt: string;
}
export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  website?: string;
  about?: string;
  status: 'active' | 'suspended';
  settings: { retentionDays: number; aiAnalysisEnabled: boolean; defaultTimeZone: string };
  rolePermissions: RolePermissionOverrides;
}
export interface AuditLogDto {
  id: string;
  action: string;
  actor: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AnalyticsDto {
  range: { from: string; to: string };
  totals: {
    activeJobs: number;
    applications: number;
    interviewsScheduled: number;
    hires: number;
    medianHoursToReview: number | null;
  };
  applicationsOverTime: { date: string; count: number }[];
  funnel: { stage: Stage; reached: number; conversionFromPrevious: number | null }[];
  stageDistribution: { stage: Stage; count: number }[];
  applicationsPerJob: { jobId: string; title: string; count: number; interviewed: number; hired: number }[];
  timeToReview: { week: string; medianHours: number; count: number }[];
  interviewTrend: { week: string; completed: number; cancelled: number; scheduled: number }[];
  timeInStage: { stage: Stage; medianDays: number; count: number }[];
  recruiterWorkload: { recruiterId: string; name: string; active: number; closed: number }[];
}

export type RealtimeEvent =
  | { type: 'notification'; id: string }
  | { type: 'application.updated'; applicationId: string; jobId: string }
  | { type: 'resume.updated'; resumeId: string }
  | { type: 'file.updated'; fileId: string }
  | { type: 'analysis.updated'; analysisId: string }
  | { type: 'interview.updated'; interviewId: string };
