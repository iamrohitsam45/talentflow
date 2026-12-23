export const STAGES = [
  'applied',
  'under_review',
  'shortlisted',
  'technical_interview',
  'managerial_interview',
  'hr_interview',
  'offer_extended',
  'hired',
  'rejected',
  'withdrawn',
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  applied: 'Applied',
  under_review: 'Under review',
  shortlisted: 'Shortlisted',
  technical_interview: 'Technical interview',
  managerial_interview: 'Managerial interview',
  hr_interview: 'HR interview',
  offer_extended: 'Offer extended',
  hired: 'Hired',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/** Forward order of the funnel. Rejected and withdrawn are exits, not steps. */
export const FUNNEL_STAGES: readonly Stage[] = STAGES.slice(0, 8);
export const TERMINAL_STAGES: readonly Stage[] = ['hired', 'rejected', 'withdrawn'];
export const ACTIVE_STAGES: readonly Stage[] = STAGES.filter((s) => !TERMINAL_STAGES.includes(s));

/** Stages that record a hiring decision: need `applications.decide`, a reason and explicit confirmation. */
export const DECISION_STAGES: readonly Stage[] = ['offer_extended', 'hired', 'rejected'];

const IN_PROCESS: readonly Stage[] = [
  'applied',
  'under_review',
  'shortlisted',
  'technical_interview',
  'managerial_interview',
  'hr_interview',
];

/**
 * Allowed stage moves for staff. In-process stages may be reordered freely because real processes
 * skip and repeat rounds. An offer needs at least one interview stage first; hiring needs an offer.
 * Only the candidate can withdraw. A rejection can be reopened to review, which is audited.
 */
export const STAGE_TRANSITIONS: Record<Stage, readonly Stage[]> = {
  applied: ['under_review', 'shortlisted', 'rejected'],
  under_review: [...IN_PROCESS.filter((s) => s !== 'under_review'), 'rejected'],
  shortlisted: [...IN_PROCESS.filter((s) => s !== 'shortlisted'), 'rejected'],
  technical_interview: [...IN_PROCESS.filter((s) => s !== 'technical_interview'), 'offer_extended', 'rejected'],
  managerial_interview: [...IN_PROCESS.filter((s) => s !== 'managerial_interview'), 'offer_extended', 'rejected'],
  hr_interview: [...IN_PROCESS.filter((s) => s !== 'hr_interview'), 'offer_extended', 'rejected'],
  offer_extended: ['hired', 'rejected', 'hr_interview'],
  hired: [],
  rejected: ['under_review'],
  withdrawn: [],
};
export const canTransition = (from: Stage, to: Stage): boolean => STAGE_TRANSITIONS[from].includes(to);

export const JOB_STATUSES = ['draft', 'published', 'closed', 'archived'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  draft: ['published', 'archived'],
  published: ['closed'],
  closed: ['published', 'archived'],
  archived: [],
};

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
};
export const WORK_MODELS = ['onsite', 'hybrid', 'remote'] as const;
export type WorkModel = (typeof WORK_MODELS)[number];
export const WORK_MODEL_LABELS: Record<WorkModel, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' };

export const AVAILABILITIES = ['immediate', 'two_weeks', 'one_month', 'two_months_plus', 'not_looking'] as const;
export type Availability = (typeof AVAILABILITIES)[number];
export const AVAILABILITY_LABELS: Record<Availability, string> = {
  immediate: 'Immediately',
  two_weeks: 'Within 2 weeks',
  one_month: 'Within 1 month',
  two_months_plus: 'In 2 months or more',
  not_looking: 'Not looking right now',
};

export const INTERVIEW_TYPES = ['phone_screen', 'technical', 'managerial', 'hr', 'panel'] as const;
export type InterviewType = (typeof INTERVIEW_TYPES)[number];
export const INTERVIEW_TYPE_LABELS: Record<InterviewType, string> = {
  phone_screen: 'Phone screen',
  technical: 'Technical',
  managerial: 'Managerial',
  hr: 'HR',
  panel: 'Panel',
};
export const INTERVIEW_STATUSES = ['scheduled', 'completed', 'cancelled'] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const FEEDBACK_RECOMMENDATIONS = ['strong_yes', 'yes', 'no', 'strong_no'] as const;
export type FeedbackRecommendation = (typeof FEEDBACK_RECOMMENDATIONS)[number];
export const RECOMMENDATION_LABELS: Record<FeedbackRecommendation, string> = {
  strong_yes: 'Strong yes',
  yes: 'Yes',
  no: 'No',
  strong_no: 'Strong no',
};

export const NOTIFICATION_CATEGORIES = [
  'application_submitted',
  'application_status_changed',
  'resume_analysis_completed',
  'interview_scheduled',
  'interview_rescheduled',
  'interview_cancelled',
  'interview_reminder',
  'organization_invitation',
  'recruiter_assignment',
  'candidate_message',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const NOTIFICATION_LABELS: Record<NotificationCategory, string> = {
  application_submitted: 'Application submitted',
  application_status_changed: 'Application status changed',
  resume_analysis_completed: 'Resume analysis completed',
  interview_scheduled: 'Interview scheduled',
  interview_rescheduled: 'Interview rescheduled',
  interview_cancelled: 'Interview cancelled',
  interview_reminder: 'Interview reminder',
  organization_invitation: 'Organization invitation',
  recruiter_assignment: 'Recruiter assignment',
  candidate_message: 'Message from a recruiter',
};

/**
 * pending_upload -> quarantined -> clean | infected | rejected -> deleted.
 * Only `clean` files can be opened, and only by authorized users.
 */
export const FILE_STATUSES = ['pending_upload', 'quarantined', 'clean', 'infected', 'rejected', 'deleted'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];
export const FILE_KINDS = ['resume', 'supporting'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const RESUME_STATUSES = ['uploaded', 'processing', 'needs_review', 'confirmed', 'failed'] as const;
export type ResumeStatus = (typeof RESUME_STATUSES)[number];

export const ANALYSIS_STATUSES = ['queued', 'processing', 'completed', 'failed'] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

export type MatchStatus = 'exact' | 'variant' | 'missing';
export type EvidenceStatus = 'supported' | 'needs_verification' | 'not_found';
