import {
  DECISION_STAGES,
  STAGE_LABELS,
  STAGE_TRANSITIONS,
  TERMINAL_STAGES,
  canTransition,
  type ApplicationCard,
  type ApplicationDetail,
  type CandidateApplicationDto,
  type FeedbackRecommendation,
  type Stage,
  type TimelineEntry,
} from '@talentflow/shared-types';
import type { ApplicationListQuery, applySchema } from '@talentflow/validation';
import type { ClientSession } from 'mongoose';
import type { z } from 'zod';
import type { Deps } from '../deps';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  isDuplicateKeyError,
} from '../lib/errors';
import { escapeRegex, inTransaction, iso, oid, pageMeta } from '../lib/util';
import {
  ApplicationModel,
  CandidateProfileModel,
  FileAssetModel,
  JobModel,
  OrganizationModel,
  UserModel,
  type ApplicationDoc,
} from '../models';
import { applicationScope, assertCan, can, type Actor, type OrgActor } from '../policies';
import { applications, interviews, memberships, messages, notes, savedSearches, stageHistory } from '../repositories';
import type { AnalysisService } from './analysis.service';
import type { AuditService } from './audit.service';
import { toFileDto, type FileService } from './file.service';
import type { NotificationInput, NotificationService } from './notification.service';
import type { ResumeService } from './resume.service';

const own = { crossTenant: 'candidate-owned application' };
const plain = <T>(v: unknown) => JSON.parse(JSON.stringify(v ?? null)) as T;
const SORT: Record<ApplicationListQuery['sort'], Record<string, 1 | -1>> = {
  newest: { submittedAt: -1, _id: -1 },
  oldest: { submittedAt: 1, _id: 1 },
  name: { 'candidate.name': 1, _id: 1 },
  experience: { 'candidate.yearsExperience': -1, _id: 1 },
};
/** What the candidate reads. Reasons recorded by staff stay internal. */
const candidateText = (stage: Stage, job: string): string =>
  ({
    applied: `We received your application for ${job}.`,
    under_review: `Your application for ${job} is being reviewed.`,
    shortlisted: `You have been shortlisted for ${job}.`,
    technical_interview: `Your application for ${job} moved to the technical interview stage.`,
    managerial_interview: `Your application for ${job} moved to the managerial interview stage.`,
    hr_interview: `Your application for ${job} moved to the HR interview stage.`,
    offer_extended: `Good news: the team is making you an offer for ${job}. They will contact you with details.`,
    hired: `Congratulations. You have been hired for ${job}.`,
    rejected: `The team has decided not to move forward with your application for ${job}. Thank you for applying.`,
    withdrawn: `You withdrew your application for ${job}.`,
  })[stage];

export class ApplicationService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly files: FileService,
    private readonly resumes: ResumeService,
    private readonly analysis: AnalysisService,
    private readonly notifications: NotificationService,
  ) {}

  /* ============================================================ candidate */

  async apply(actor: Actor, input: z.output<typeof applySchema>): Promise<CandidateApplicationDto> {
    const [job, resume, profile] = await Promise.all([
      JobModel.findOne({ _id: oid(input.jobId), status: 'published' }, null, {
        crossTenant: 'published jobs are public',
      }),
      this.resumes.owned(actor.userId, input.resumeId),
      CandidateProfileModel.findOne({ userId: oid(actor.userId) }),
    ]);
    if (!job) throw new NotFoundError('Job');
    if (job.deadline && job.deadline < new Date())
      throw new ConflictError('The deadline for this job has passed', 'DEADLINE_PASSED');
    const org = await OrganizationModel.findById(job.organizationId).select('status name').lean();
    if (org?.status !== 'active') throw new NotFoundError('Job');
    if (await memberships.findOne(job.organizationId, { userId: oid(actor.userId), status: 'active' }))
      throw new ForbiddenError('You cannot apply to your own organization');
    await this.files.assertOwnedClean(actor.userId, [String(resume.fileId), ...input.supportingFileIds]);
    if (!profile?.fullName)
      throw new BadRequestError('Add your name to your profile before applying', undefined, 'PROFILE_INCOMPLETE');

    const now = new Date();
    const p = profile.toObject();
    const withAnalysis = await this.analysis.aiAllowed(String(job.organizationId));
    const jobId = String(job._id);
    try {
      const { app, analysisId, notificationIds } = await inTransaction(async (session) => {
        const doc = await applications.create(
          job.organizationId,
          {
            jobId: job._id,
            jobTitle: job.title,
            candidateId: oid(actor.userId),
            resumeId: resume._id,
            resumeFileId: resume.fileId,
            supportingFileIds: input.supportingFileIds.map(oid),
            candidate: {
              name: p.fullName,
              email: actor.email,
              phone: p.phone,
              location: p.location,
              headline: p.headline,
              skills: p.skills,
              skillsLower: p.skills.map((s) => s.toLowerCase()),
              yearsExperience: p.yearsExperience,
              availability: p.availability,
              summary: p.summary,
              experience: p.experience,
              education: p.education,
              certifications: p.certifications,
              projects: p.projects,
              portfolioUrl: p.portfolioUrl,
              githubUrl: p.githubUrl,
              linkedinUrl: p.linkedinUrl,
            },
            coverLetter: input.coverLetter,
            aiNoticeAcknowledgedAt: now,
            stage: 'applied',
            stageChangedAt: now,
            submittedAt: now,
            assignedRecruiterId: job.recruiterIds[0] ?? null,
            reviewerIds: job.hiringManagerIds,
          },
          session,
        );
        await stageHistory.create(
          job.organizationId,
          {
            applicationId: doc._id,
            jobId: job._id,
            from: null,
            to: 'applied',
            actorId: oid(actor.userId),
            actorName: p.fullName,
          },
          session,
        );
        await this.audit.record(
          actor,
          {
            organizationId: String(job.organizationId),
            action: 'application.submitted',
            targetType: 'application',
            targetId: String(doc._id),
            metadata: { jobId },
          },
          session,
        );
        const created = await this.notifications.create(
          [
            {
              userId: actor.userId,
              category: 'application_submitted',
              title: `Application sent: ${job.title}`,
              body: `${org.name} received your application.`,
              link: `/candidate/applications/${doc._id}`,
              dedupeKey: `applied:${doc._id}:candidate`,
              organizationId: String(job.organizationId),
            },
            ...job.recruiterIds.map((r) => ({
              userId: String(r),
              category: 'application_submitted' as const,
              title: `New application: ${job.title}`,
              body: `${p.fullName} applied for ${job.title}.`,
              link: `/recruiter/applications/${doc._id}`,
              dedupeKey: `applied:${doc._id}:${r}`,
              organizationId: String(job.organizationId),
            })),
          ],
          session,
        );
        return {
          app: doc,
          notificationIds: created,
          analysisId: withAnalysis ? await this.analysis.createForApplication(doc, session) : null,
        };
      });
      if (analysisId) await this.d.queue.enqueue('analysis.run', { analysisId });
      await this.notifications.dispatch(notificationIds);
      this.publish(app, false);
      return this.getOwn(actor, String(app._id));
    } catch (e) {
      if (isDuplicateKeyError(e)) throw new ConflictError('You have already applied for this job', 'ALREADY_APPLIED');
      throw e;
    }
  }
  async listOwn(actor: Actor): Promise<CandidateApplicationDto[]> {
    const docs = await ApplicationModel.find({ candidateId: oid(actor.userId) }, null, own)
      .sort({ submittedAt: -1 })
      .limit(100);
    return Promise.all(docs.map((a) => this.toCandidateDto(a)));
  }
  async getOwn(actor: Actor, id: string): Promise<CandidateApplicationDto> {
    const app = await ApplicationModel.findOne({ _id: oid(id), candidateId: oid(actor.userId) }, null, own);
    if (!app) throw new NotFoundError('Application');
    return this.toCandidateDto(app);
  }
  private async toCandidateDto(a: ApplicationDoc): Promise<CandidateApplicationDto> {
    const [job, org, history, sent] = await Promise.all([
      JobModel.findOne({ _id: a.jobId, organizationId: a.organizationId }).select('title location status').lean(),
      OrganizationModel.findById(a.organizationId).select('name').lean(),
      stageHistory.find(a.organizationId, { applicationId: a._id }, { sort: { createdAt: 1 } }),
      messages.find(a.organizationId, { applicationId: a._id }, { sort: { createdAt: -1 }, limit: 100 }),
    ]);
    return {
      id: String(a._id),
      job: {
        id: String(a.jobId),
        title: a.jobTitle,
        organizationName: org?.name ?? '',
        location: job?.location ?? '',
        status: job?.status ?? 'archived',
      },
      stage: a.stage,
      version: a.version,
      submittedAt: iso(a.submittedAt),
      stageChangedAt: iso(a.stageChangedAt),
      timeline: history.map((h) => ({
        id: String(h._id),
        type: 'stage' as const,
        title: STAGE_LABELS[h.to],
        body: candidateText(h.to, a.jobTitle),
        at: iso(h.createdAt),
      })),
      messages: sent.map((m) => ({ id: String(m._id), subject: m.subject, body: m.body, sentAt: iso(m.createdAt) })),
      coverLetter: a.coverLetter ?? undefined,
      canWithdraw: !TERMINAL_STAGES.includes(a.stage),
    };
  }
  async withdraw(actor: Actor, id: string, reason?: string): Promise<CandidateApplicationDto> {
    const app = await ApplicationModel.findOne({ _id: oid(id), candidateId: oid(actor.userId) }, null, own);
    if (!app) throw new NotFoundError('Application');
    if (TERMINAL_STAGES.includes(app.stage))
      throw new ConflictError('This application is already closed', 'INVALID_TRANSITION');
    const { updated, notificationIds } = await inTransaction(async (session) => {
      const doc = await this.transition(actor, app, 'withdrawn', reason, session);
      await interviews.updateMany(
        app.organizationId,
        { applicationId: app._id, status: 'scheduled', startsAt: { $gt: new Date() } },
        { $set: { status: 'cancelled', cancelReason: 'The candidate withdrew' } },
        session,
      );
      const ids = app.assignedRecruiterId
        ? await this.notifications.create(
            [
              {
                userId: String(app.assignedRecruiterId),
                category: 'application_status_changed',
                title: `Application withdrawn: ${app.jobTitle}`,
                body: `${app.candidate!.name} withdrew.`,
                link: `/recruiter/applications/${id}`,
                dedupeKey: `withdrawn:${id}`,
                organizationId: String(app.organizationId),
              },
            ],
            session,
          )
        : [];
      return { updated: doc, notificationIds: ids };
    });
    await this.notifications.dispatch(notificationIds);
    this.publish(updated);
    return this.toCandidateDto(updated);
  }

  /* ============================================================ staff: reading */

  private buildFilter(actor: OrgActor, q: Partial<ApplicationListQuery>) {
    const { organizationId: _org, ...scope } = applicationScope(actor);
    const filter: Record<string, unknown> = { ...scope };
    if (q.q) {
      const re = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ 'candidate.name': re }, { 'candidate.headline': re }, { 'candidate.skills': re }];
    }
    if (q.jobId) filter.jobId = oid(q.jobId);
    if (q.stages?.length) filter.stage = { $in: q.stages };
    if (q.skills?.length) filter['candidate.skillsLower'] = { $all: q.skills.map((s) => s.toLowerCase()) };
    if (q.minYears !== undefined || q.maxYears !== undefined)
      filter['candidate.yearsExperience'] = {
        ...(q.minYears !== undefined ? { $gte: q.minYears } : {}),
        ...(q.maxYears !== undefined ? { $lte: q.maxYears } : {}),
      };
    if (q.availability?.length) filter['candidate.availability'] = { $in: q.availability };
    if (q.recruiterId) filter.assignedRecruiterId = oid(q.recruiterId);
    return filter;
  }
  async list(actor: OrgActor, q: ApplicationListQuery) {
    const filter = this.buildFilter(actor, q);
    const [docs, total] = await Promise.all([
      applications.find(actor.organizationId, filter, {
        sort: SORT[q.sort],
        skip: (q.page - 1) * q.pageSize,
        limit: q.pageSize,
        select:
          'jobId jobTitle candidateId stage version submittedAt stageChangedAt assignedRecruiterId coverage candidate.name candidate.email candidate.phone candidate.location candidate.headline candidate.skills candidate.yearsExperience candidate.availability',
      }),
      applications.count(actor.organizationId, filter),
    ]);
    return { items: await this.toCards(docs), meta: pageMeta(q.page, q.pageSize, total) };
  }
  private async toCards(docs: ApplicationDoc[]): Promise<ApplicationCard[]> {
    const recruiters = await UserModel.find({ _id: { $in: docs.flatMap((a) => a.assignedRecruiterId ?? []) } })
      .select('name email')
      .lean();
    const byId = new Map(recruiters.map((u) => [String(u._id), u]));
    return docs.map((a) => {
      const r = a.assignedRecruiterId && byId.get(String(a.assignedRecruiterId));
      const c = a.candidate!;
      return {
        id: String(a._id),
        jobId: String(a.jobId),
        jobTitle: a.jobTitle,
        candidate: {
          id: String(a.candidateId),
          name: c.name,
          email: c.email,
          phone: c.phone ?? undefined,
          location: c.location ?? undefined,
          headline: c.headline ?? undefined,
          skills: [...c.skills],
          yearsExperience: c.yearsExperience,
          availability: c.availability,
        },
        stage: a.stage,
        version: a.version,
        submittedAt: iso(a.submittedAt),
        stageChangedAt: iso(a.stageChangedAt),
        assignedRecruiter: r ? { id: String(r._id), name: r.name || r.email } : null,
        coverage: a.coverage
          ? { requiredFound: a.coverage.requiredFound ?? 0, requiredTotal: a.coverage.requiredTotal ?? 0 }
          : null,
      };
    });
  }
  async load(actor: OrgActor, id: string, session?: ClientSession): Promise<ApplicationDoc> {
    const app = await applications.findOne(actor.organizationId, { ...applicationScope(actor), _id: oid(id) }, session);
    if (!app) throw new NotFoundError('Application');
    return app;
  }
  async get(actor: OrgActor, id: string): Promise<ApplicationDetail> {
    const app = await this.load(actor, id);
    const forApp = { applicationId: app._id };
    const [card, history, noteDocs, sent, meetings, files] = await Promise.all([
      this.toCards([app]),
      stageHistory.find(actor.organizationId, forApp),
      notes.find(actor.organizationId, forApp),
      messages.find(actor.organizationId, forApp),
      interviews.find(actor.organizationId, forApp),
      FileAssetModel.find({ _id: { $in: [app.resumeFileId, ...app.supportingFileIds].filter((f) => f != null) } }),
    ]);
    const timeline: TimelineEntry[] = [
      ...history.map((h) => ({
        id: String(h._id),
        type: DECISION_STAGES.includes(h.to) ? ('decision' as const) : ('stage' as const),
        title: h.from ? `${STAGE_LABELS[h.from]} to ${STAGE_LABELS[h.to]}` : 'Applied',
        body: h.reason ?? undefined,
        actor: h.actorName,
        at: iso(h.createdAt),
      })),
      ...noteDocs.map((n) => ({
        id: String(n._id),
        type: 'note' as const,
        title: 'Internal note',
        body: n.body,
        actor: n.authorName,
        at: iso(n.createdAt),
      })),
      ...sent.map((m) => ({
        id: String(m._id),
        type: 'message' as const,
        title: `Message sent: ${m.subject}`,
        body: m.body,
        actor: m.authorName,
        at: iso(m.createdAt),
      })),
      ...meetings.flatMap((i) =>
        i.history.map((h, n) => ({
          id: `${i._id}:${n}`,
          type: 'interview' as const,
          title: `Interview ${h.action}`,
          body: h.reason ?? undefined,
          at: iso(h.at ?? i.createdAt),
        })),
      ),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const c = app.candidate!;
    const file = (fid: unknown) => files.find((f) => String(f._id) === String(fid) && f.status !== 'deleted');
    const resume = app.resumeFileId ? file(app.resumeFileId) : undefined;
    return {
      ...card[0]!,
      profile: {
        summary: c.summary ?? undefined,
        experience: plain(c.experience),
        education: plain(c.education),
        certifications: plain(c.certifications),
        projects: plain(c.projects),
        portfolioUrl: c.portfolioUrl ?? undefined,
        githubUrl: c.githubUrl ?? undefined,
        linkedinUrl: c.linkedinUrl ?? undefined,
      },
      coverLetter: app.coverLetter ?? undefined,
      resumeFile: resume ? toFileDto(resume) : null,
      supportingFiles: app.supportingFileIds.flatMap((s) => {
        const f = file(s);
        return f ? [toFileDto(f)] : [];
      }),
      timeline,
      allowedTransitions: STAGE_TRANSITIONS[app.stage].filter((s) => this.mayMoveTo(actor, s)),
      recommendation: app.recommendation
        ? {
            value: app.recommendation.value as FeedbackRecommendation,
            rationale: app.recommendation.rationale ?? '',
            byName: app.recommendation.byName ?? '',
            at: iso(app.recommendation.at ?? new Date()),
          }
        : null,
    };
  }

  /* ============================================================ staff: stages */

  private mayMoveTo(actor: OrgActor, stage: Stage): boolean {
    return can(actor, DECISION_STAGES.includes(stage) ? 'applications.decide' : 'applications.move');
  }
  async move(
    actor: OrgActor,
    id: string,
    input: { stage: Stage; expectedVersion: number; reason?: string; confirm: boolean },
  ): Promise<ApplicationDetail> {
    const app = await this.moveOne(actor, id, input);
    return this.get(actor, String(app._id));
  }
  private async moveOne(
    actor: OrgActor,
    id: string,
    input: { stage: Stage; expectedVersion: number; reason?: string; confirm: boolean },
  ) {
    if (!this.mayMoveTo(actor, input.stage)) throw new ForbiddenError();
    const app = await this.load(actor, id);
    if (app.version !== input.expectedVersion) throw this.stale(app);
    if (!canTransition(app.stage, input.stage))
      throw new ConflictError(
        `An application cannot move from ${STAGE_LABELS[app.stage]} to ${STAGE_LABELS[input.stage]}`,
        'INVALID_TRANSITION',
      );
    if (DECISION_STAGES.includes(input.stage)) {
      if (!input.confirm)
        throw new BadRequestError('A person must confirm this hiring decision', undefined, 'CONFIRMATION_REQUIRED');
      if (!input.reason) throw new BadRequestError('Record a reason for this decision', undefined, 'REASON_REQUIRED');
    }
    const { updated, ids } = await inTransaction(async (session) => {
      const doc = await this.transition(actor, app, input.stage, input.reason, session);
      const created = await this.notifications.create(
        [
          {
            userId: String(app.candidateId),
            category: 'application_status_changed',
            title: `Update on your application: ${app.jobTitle}`,
            body: candidateText(input.stage, app.jobTitle),
            link: `/candidate/applications/${id}`,
            dedupeKey: `stage:${id}:${doc.version}`,
            organizationId: actor.organizationId,
          },
        ],
        session,
      );
      return { updated: doc, ids: created };
    });
    await this.notifications.dispatch(ids);
    this.publish(updated);
    return updated;
  }
  /**
   * The write filters on the version that was read. If another recruiter saved first, nothing matches
   * and the whole transaction, including history and audit rows, is rolled back.
   */
  private async transition(
    actor: Actor,
    app: ApplicationDoc,
    to: Stage,
    reason: string | undefined,
    session: ClientSession,
  ): Promise<ApplicationDoc> {
    const now = new Date();
    const doc = await applications.updateOne(
      app.organizationId,
      { _id: app._id, version: app.version, stage: app.stage },
      {
        $set: {
          stage: to,
          stageChangedAt: now,
          ...(app.firstReviewedAt || to === 'withdrawn' ? {} : { firstReviewedAt: now }),
        },
        $inc: { version: 1 },
      },
      session,
    );
    if (!doc) throw this.stale((await applications.findById(app.organizationId, app._id)) ?? app);
    await stageHistory.create(
      app.organizationId,
      {
        applicationId: app._id,
        jobId: app.jobId,
        from: app.stage,
        to,
        reason,
        msInPrevious: now.getTime() - app.stageChangedAt.getTime(),
        actorId: oid(actor.userId),
        actorName: actor.name,
      },
      session,
    );
    await this.audit.record(
      actor,
      {
        organizationId: String(app.organizationId),
        action: 'application.stage_changed',
        targetType: 'application',
        targetId: String(app._id),
        metadata: { from: app.stage, to, humanConfirmed: DECISION_STAGES.includes(to) },
      },
      session,
    );
    return doc;
  }
  private stale(app: ApplicationDoc) {
    return new ConflictError(
      `Someone else updated this application. It is now in ${STAGE_LABELS[app.stage]}.`,
      'STALE_VERSION',
      { stage: app.stage, version: app.version },
    );
  }
  /** Each item succeeds or fails on its own. Hiring decisions are never made in bulk. */
  async bulkMove(actor: OrgActor, items: { id: string; expectedVersion: number }[], stage: Stage) {
    assertCan(actor, 'applications.bulk');
    if (DECISION_STAGES.includes(stage) || stage === 'withdrawn')
      throw new BadRequestError(
        'Offers, hires and rejections must be decided one candidate at a time',
        undefined,
        'BULK_DECISION_BLOCKED',
      );
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const item of items) {
      try {
        await this.moveOne(actor, item.id, { stage, expectedVersion: item.expectedVersion, confirm: false });
        results.push({ id: item.id, ok: true });
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        results.push({ id: item.id, ok: false, error: e.message });
      }
    }
    return { moved: results.filter((r) => r.ok).length, results };
  }

  /* ============================================================ staff: collaboration */

  async assign(actor: OrgActor, id: string, recruiterId: string | null): Promise<ApplicationDetail> {
    assertCan(actor, 'applications.assign');
    const app = await this.load(actor, id);
    if (recruiterId) {
      const member = await memberships.findOne(actor.organizationId, { userId: oid(recruiterId), status: 'active' });
      if (!member || member.role === 'hiring_manager')
        throw new BadRequestError('Choose a recruiter or admin from this organization');
    }
    const updated = await applications.updateOne(
      actor.organizationId,
      { _id: app._id },
      { $set: { assignedRecruiterId: recruiterId ? oid(recruiterId) : null } },
    );
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'application.assigned',
      targetType: 'application',
      targetId: id,
      metadata: { recruiterId },
    });
    if (recruiterId && recruiterId !== actor.userId)
      await this.notifications.notify([
        {
          userId: recruiterId,
          category: 'recruiter_assignment',
          title: `Assigned to you: ${app.candidate!.name}`,
          body: `${actor.name} assigned you the ${app.jobTitle} application.`,
          link: `/recruiter/applications/${id}`,
          dedupeKey: `assign:${id}:${recruiterId}:${Date.now()}`,
          organizationId: actor.organizationId,
        },
      ]);
    this.publish(updated!);
    return this.get(actor, id);
  }
  async addNote(actor: OrgActor, id: string, body: string): Promise<void> {
    assertCan(actor, 'notes.write');
    const app = await this.load(actor, id);
    const note = await notes.create(actor.organizationId, {
      applicationId: app._id,
      body,
      createdBy: oid(actor.userId),
      authorName: actor.name,
    });
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'application.note_added',
      targetType: 'application',
      targetId: id,
      metadata: { noteId: String(note._id) },
    });
    this.publish(app, false);
  }
  async sendMessage(actor: OrgActor, id: string, input: { subject: string; body: string }): Promise<void> {
    assertCan(actor, 'communications.send');
    const app = await this.load(actor, id);
    if (app.anonymizedAt) throw new ConflictError('This candidate deleted their account');
    const message = await messages.create(actor.organizationId, {
      applicationId: app._id,
      candidateId: app.candidateId,
      ...input,
      createdBy: oid(actor.userId),
      authorName: actor.name,
    });
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'application.message_sent',
      targetType: 'application',
      targetId: id,
      metadata: { messageId: String(message._id) },
    });
    await this.notifications.notify([
      {
        userId: String(app.candidateId),
        category: 'candidate_message',
        title: input.subject,
        body: input.body.slice(0, 1000),
        link: `/candidate/applications/${id}`,
        dedupeKey: `message:${message._id}`,
        organizationId: actor.organizationId,
      } satisfies NotificationInput,
    ]);
    this.publish(app);
  }
  /** A hiring manager's recommendation informs the decision. It does not move the application. */
  async recommend(
    actor: OrgActor,
    id: string,
    input: { value: FeedbackRecommendation; rationale: string },
  ): Promise<ApplicationDetail> {
    assertCan(actor, 'applications.decide');
    const app = await this.load(actor, id);
    const updated = await applications.updateOne(
      actor.organizationId,
      { _id: app._id },
      { $set: { recommendation: { ...input, byId: oid(actor.userId), byName: actor.name, at: new Date() } } },
    );
    await this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'application.recommendation_recorded',
      targetType: 'application',
      targetId: id,
      metadata: { value: input.value },
    });
    this.publish(updated!, false);
    return this.get(actor, id);
  }
  /** Other applications the same person made to this organization, within what the actor may see. */
  async related(actor: OrgActor, id: string): Promise<ApplicationCard[]> {
    const app = await this.load(actor, id);
    const { organizationId: _org, ...scope } = applicationScope(actor);
    return this.toCards(
      await applications.find(
        actor.organizationId,
        { ...scope, candidateId: app.candidateId, _id: { $ne: app._id } },
        { limit: 20 },
      ),
    );
  }

  /* ============================================================ saved searches */

  async savedSearches(actor: OrgActor) {
    assertCan(actor, 'candidates.search');
    const docs = await savedSearches.find(actor.organizationId, { createdBy: oid(actor.userId) }, { limit: 50 });
    return docs.map((s) => ({ id: String(s._id), name: s.name, filters: s.filters as Record<string, unknown> }));
  }
  async saveSearch(actor: OrgActor, input: { name: string; filters: object }) {
    assertCan(actor, 'candidates.search');
    try {
      const s = await savedSearches.create(actor.organizationId, { ...input, createdBy: oid(actor.userId) });
      return { id: String(s._id), name: s.name, filters: s.filters as Record<string, unknown> };
    } catch (e) {
      if (isDuplicateKeyError(e)) throw new ConflictError('You already have a search with this name');
      throw e;
    }
  }
  async deleteSearch(actor: OrgActor, id: string): Promise<void> {
    if (!(await savedSearches.deleteOne(actor.organizationId, { _id: oid(id), createdBy: oid(actor.userId) })))
      throw new NotFoundError('Saved search');
  }

  private publish(app: ApplicationDoc, includeCandidate = true) {
    const event = { type: 'application.updated', applicationId: String(app._id), jobId: String(app.jobId) } as const;
    this.d.realtime.toRecruiting(String(app.organizationId), event);
    this.d.realtime.toUsers(
      [...app.reviewerIds.map(String), ...(includeCandidate ? [String(app.candidateId)] : [])],
      event,
    );
  }
}
