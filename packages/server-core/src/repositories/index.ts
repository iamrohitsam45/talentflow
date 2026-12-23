import {
  ApplicationModel,
  CandidateMessageModel,
  InterviewFeedbackModel,
  InterviewModel,
  InvitationModel,
  JobCriteriaModel,
  JobModel,
  MembershipModel,
  RecruiterNoteModel,
  ResumeAnalysisModel,
  SavedSearchModel,
  StageHistoryModel,
} from '../models';
import { TenantRepository } from './tenant-repository';

export const jobs = new TenantRepository(JobModel);
export const jobCriteria = new TenantRepository(JobCriteriaModel);
export const applications = new TenantRepository(ApplicationModel);
export const stageHistory = new TenantRepository(StageHistoryModel);
export const notes = new TenantRepository(RecruiterNoteModel);
export const messages = new TenantRepository(CandidateMessageModel);
export const interviews = new TenantRepository(InterviewModel);
export const feedback = new TenantRepository(InterviewFeedbackModel);
export const analyses = new TenantRepository(ResumeAnalysisModel);
export const savedSearches = new TenantRepository(SavedSearchModel);
export const memberships = new TenantRepository(MembershipModel);
export const invitations = new TenantRepository(InvitationModel);
