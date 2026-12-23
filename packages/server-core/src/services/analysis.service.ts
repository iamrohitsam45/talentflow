import type {
  AnalysisDto,
  EvidenceStatus,
  ExtractedResume,
  FormattingObservation,
  KeywordResult,
} from '@talentflow/shared-types';
import type { ClientSession } from 'mongoose';
import type { Deps } from '../deps';
import { ConflictError, NotFoundError } from '../lib/errors';
import { iso, oid } from '../lib/util';
import {
  ApplicationModel,
  JobCriteriaModel,
  JobModel,
  OrganizationModel,
  ResumeAnalysisModel,
  ResumeModel,
  type ApplicationDoc,
  type ResumeAnalysisDoc,
} from '../models';
import { applicationScope, assertCan, type Actor, type OrgActor } from '../policies';
import { analyses, applications } from '../repositories';
import { compareKeywords, coverage, statedExperience } from '../resume/keywords';
import { aliasesFor } from '../resume/skills';
import type { AiService } from './ai.service';
import type { AuditService } from './audit.service';
import type { JobService } from './job.service';
import type { NotificationService } from './notification.service';
import type { ResumeService } from './resume.service';

const own = { crossTenant: 'candidate-owned analysis' };
const toDto = (a: ResumeAnalysisDoc, jobTitle: string): AnalysisDto => ({
  id: String(a._id),
  resumeId: String(a.resumeId),
  jobId: String(a.jobId),
  jobTitle,
  applicationId: a.applicationId ? String(a.applicationId) : null,
  status: a.status,
  statusReason: a.statusReason ?? undefined,
  keywords: (a.keywords ?? []) as KeywordResult[],
  coverage: {
    requiredFound: a.coverage!.requiredFound,
    requiredTotal: a.coverage!.requiredTotal,
    preferredFound: a.coverage!.preferredFound,
    preferredTotal: a.coverage!.preferredTotal,
  },
  experience: (a.experience ?? { requiredMin: 0, stated: null, explanation: '' }) as AnalysisDto['experience'],
  observations: (a.observations ?? []) as FormattingObservation[],
  recommendations: (a.recommendations ?? []) as AnalysisDto['recommendations'],
  aiProvider: a.aiProvider,
  isMock: a.aiProvider === 'mock',
  createdAt: iso(a.createdAt),
  completedAt: a.completedAt ? iso(a.completedAt) : null,
});

export class AnalysisService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly jobService: JobService,
    private readonly resumes: ResumeService,
    private readonly ai: AiService,
    private readonly notifications: NotificationService,
  ) {}

  /* ---- candidate's private comparison */
  async createPrivate(actor: Actor, input: { resumeId: string; jobId: string }): Promise<AnalysisDto> {
    const [job, resume] = [
      await this.jobService.getPublic(input.jobId),
      await this.resumes.owned(actor.userId, input.resumeId),
    ];
    if (resume.status === 'uploaded' || resume.status === 'processing')
      throw new ConflictError('This resume is still being processed');
    const doc = await ResumeAnalysisModel.create({
      candidateId: oid(actor.userId),
      resumeId: resume._id,
      jobId: oid(job.id),
      createdBy: oid(actor.userId),
      aiProvider: this.ai.provider,
    });
    await this.d.queue.enqueue('analysis.run', { analysisId: String(doc._id) });
    return toDto(doc, job.title);
  }
  async listPrivate(actor: Actor): Promise<AnalysisDto[]> {
    const docs = await ResumeAnalysisModel.find({ candidateId: oid(actor.userId), organizationId: null })
      .sort({ createdAt: -1 })
      .limit(50);
    const titles = await this.titles(docs);
    return docs.map((a) => toDto(a, titles.get(String(a.jobId)) ?? 'Removed job'));
  }
  async getPrivate(actor: Actor, id: string): Promise<AnalysisDto> {
    const a = await ResumeAnalysisModel.findOne({ _id: oid(id), candidateId: oid(actor.userId), organizationId: null });
    if (!a) throw new NotFoundError('Analysis');
    return toDto(a, (await this.titles([a])).get(String(a.jobId)) ?? 'Removed job');
  }
  private async titles(docs: ResumeAnalysisDoc[]) {
    const jobs = await JobModel.find({ _id: { $in: docs.map((a) => a.jobId) } }, 'title', own).lean();
    return new Map(jobs.map((j) => [String(j._id), j.title]));
  }

  /* ---- comparison attached to an application */
  async createForApplication(app: ApplicationDoc, session: ClientSession): Promise<string> {
    const [doc] = await ResumeAnalysisModel.create(
      [
        {
          organizationId: app.organizationId,
          applicationId: app._id,
          candidateId: app.candidateId,
          resumeId: app.resumeId!,
          jobId: app.jobId,
          createdBy: app.candidateId,
          aiProvider: this.ai.provider,
        },
      ],
      { session },
    );
    return String(doc!._id);
  }
  async getForApplication(actor: OrgActor, applicationId: string): Promise<AnalysisDto> {
    const app = await this.readable(actor, applicationId);
    const a = await analyses.findOne(actor.organizationId, { applicationId: app._id });
    if (!a) throw new NotFoundError('Analysis');
    return toDto(a, app.jobTitle);
  }
  async rerun(actor: OrgActor, applicationId: string): Promise<void> {
    assertCan(actor, 'notes.write');
    const app = await this.readable(actor, applicationId);
    const a = await analyses.updateOne(
      actor.organizationId,
      { applicationId: app._id, status: { $in: ['completed', 'failed'] } },
      { $set: { status: 'queued', statusReason: null } },
    );
    if (!a) throw new ConflictError('This analysis is already running');
    await this.d.queue.enqueue('analysis.run', { analysisId: String(a._id) });
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'analysis.rerun',
      targetType: 'application',
      targetId: applicationId,
    });
  }
  /** A reviewer's judgement sits on top of the automatic finding, with their name and reason. */
  async override(
    actor: OrgActor,
    applicationId: string,
    input: { skill: string; evidenceStatus: EvidenceStatus; note: string },
  ): Promise<AnalysisDto> {
    assertCan(actor, 'notes.write');
    const app = await this.readable(actor, applicationId);
    const a = await analyses.findOne(actor.organizationId, { applicationId: app._id, status: 'completed' });
    const keywords = (a?.keywords ?? []) as KeywordResult[];
    const target = keywords.find((k) => k.skill === input.skill);
    if (!a || !target) throw new NotFoundError('Skill');
    target.reviewerOverride = {
      evidenceStatus: input.evidenceStatus,
      note: input.note,
      byName: actor.name,
      at: new Date().toISOString(),
    };
    a.markModified('keywords');
    await a.save();
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'analysis.overridden',
      targetType: 'application',
      targetId: applicationId,
      metadata: { skill: input.skill, from: target.evidenceStatus, to: input.evidenceStatus },
    });
    return toDto(a, app.jobTitle);
  }
  private async readable(actor: OrgActor, applicationId: string): Promise<ApplicationDoc> {
    const app = await applications.findOne(actor.organizationId, {
      ...applicationScope(actor),
      _id: oid(applicationId),
    });
    if (!app) throw new NotFoundError('Application');
    return app;
  }

  /** Queue handler. Recomputes from stored inputs, so running it twice gives the same result. */
  async run(analysisId: string): Promise<void> {
    const a = await ResumeAnalysisModel.findOne(
      { _id: oid(analysisId), status: { $in: ['queued', 'processing'] } },
      null,
      own,
    );
    if (!a) return;
    const resume = await ResumeModel.findById(a.resumeId).select('+text');
    // Processing the resume enqueues this again when the text is ready.
    if (resume && !resume.text && ['uploaded', 'processing'].includes(resume.status)) return;
    const [job, criteria] = await Promise.all([
      JobModel.findOne({ _id: a.jobId }, null, own),
      JobCriteriaModel.findOne({ jobId: a.jobId }, null, own),
    ]);
    if (!resume?.text || !job) {
      a.set({
        status: 'failed',
        statusReason: resume ? 'The resume text could not be read' : 'The resume is no longer available',
      });
      await a.save();
      this.publish(a);
      return;
    }
    a.set({ status: 'processing' });
    await a.save();

    const extracted = resume.extracted as ExtractedResume | null;
    const overrides = new Map(((a.keywords ?? []) as KeywordResult[]).map((k) => [k.skill, k.reviewerOverride]));
    const results = compareKeywords(
      resume.text,
      (criteria?.criteria ?? []).map((c) => ({ skill: c.skill, requirement: c.requirement, aliases: [...c.aliases] })),
    )
      .map((k) => this.withCandidateCorrections(k, resume.correctedAt ? extracted : null))
      .map((k) => ({ ...k, reviewerOverride: overrides.get(k.skill) ?? null }));

    const stated = extracted?.statedExperienceYears ?? statedExperience(resume.text);
    const experience: AnalysisDto['experience'] = {
      requiredMin: job.minExperience,
      stated: stated?.years ?? null,
      explanation: stated
        ? `The resume states ${stated.years} years of experience. The job asks for at least ${job.minExperience}.`
        : 'The resume does not state a total. It is not estimated from dates, so check the work history yourself.',
    };
    const observations = (resume.observations ?? []) as FormattingObservation[];
    // Advice on improving a resume is for its owner, so employers do not get it.
    const recommendations = a.organizationId ? [] : await this.recommend(results, observations, String(a.candidateId));
    a.set({
      status: 'completed',
      statusReason: undefined,
      keywords: results,
      coverage: coverage(results),
      experience,
      observations,
      recommendations,
      criteriaVersion: criteria?.version ?? 0,
      completedAt: new Date(),
      aiProvider: resume.aiProvider ?? this.ai.provider,
    });
    a.markModified('keywords');
    await a.save();

    if (a.applicationId) {
      const { requiredFound, requiredTotal } = a.coverage!;
      await ApplicationModel.updateOne(
        { _id: a.applicationId, organizationId: a.organizationId! },
        { $set: { coverage: { requiredFound, requiredTotal } } },
      );
    } else {
      await this.notifications.notify([
        {
          userId: String(a.candidateId),
          category: 'resume_analysis_completed',
          title: 'Your resume comparison is ready',
          body: `See how your resume lines up with ${job.title}.`,
          link: `/candidate/analysis/${analysisId}`,
          dedupeKey: `analysis-ready:${analysisId}`,
        },
      ]);
    }
    this.publish(a);
  }
  private withCandidateCorrections(k: KeywordResult, corrected: ExtractedResume | null): KeywordResult {
    if (!corrected || k.evidenceStatus !== 'not_found') return k;
    const names = new Set([k.skill, ...aliasesFor(k.skill)].map((s) => s.toLowerCase()));
    if (!corrected.skills.some((s) => names.has(s.value.toLowerCase()))) return k;
    return {
      ...k,
      match: 'exact',
      evidenceStatus: 'needs_verification',
      explanation: `The candidate added “${k.skill}” when correcting their details. It is not in the document, so ask for an example.`,
    };
  }
  /** Suggestions are optional. The comparison stands on its own if the provider is down or over quota. */
  private async recommend(results: KeywordResult[], observations: FormattingObservation[], userId: string) {
    if (!(await this.ai.withinQuota({ userId }))) return [];
    return this.ai
      .recommend(
        {
          keywords: results.map(({ skill, evidenceStatus }) => ({ skill, evidenceStatus })),
          observations: observations.map((o) => o.message),
        },
        { userId },
      )
      .catch((e: Error) => {
        this.d.logger.warn({ reason: e.name }, 'recommendations unavailable');
        return [];
      });
  }
  private publish(a: ResumeAnalysisDoc) {
    const event = { type: 'analysis.updated', analysisId: String(a._id) } as const;
    if (!a.organizationId) this.d.realtime.toUsers([String(a.candidateId)], event);
    else
      this.d.realtime.toRecruiting(String(a.organizationId), {
        type: 'application.updated',
        applicationId: String(a.applicationId),
        jobId: String(a.jobId),
      });
  }
  async aiAllowed(organizationId: string): Promise<boolean> {
    const org = await OrganizationModel.findById(organizationId).select('settings').lean();
    return org?.settings?.aiAnalysisEnabled ?? true;
  }
}
