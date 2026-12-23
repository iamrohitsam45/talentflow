import {
  INTERVIEW_TYPE_LABELS,
  TERMINAL_STAGES,
  type FeedbackDto,
  type InterviewDto,
  type PersonRef,
} from '@talentflow/shared-types';
import type { InterviewInput, feedbackSchema } from '@talentflow/validation';
import { DateTime } from 'luxon';
import type { ClientSession } from 'mongoose';
import type { z } from 'zod';
import type { Deps } from '../deps';
import { BadRequestError, ConflictError, NotFoundError, isDuplicateKeyError } from '../lib/errors';
import { buildIcs } from '../lib/ics';
import { inTransaction, iso, oid } from '../lib/util';
import { InterviewFeedbackModel, InterviewModel, OrganizationModel, UserModel, type InterviewDoc } from '../models';
import { assertCan, can, interviewScope, type Actor, type OrgActor } from '../policies';
import { applications, feedback, interviews, memberships } from '../repositories';
import type { ApplicationService } from './application.service';
import type { AuditService } from './audit.service';
import type { NotificationInput, NotificationService } from './notification.service';
import type { OrganizationService } from './organization.service';

const own = { crossTenant: 'candidate-owned interview' };
const REMINDER_HOURS = [24, 1] as const;
const emailOf = (from: string) => /<(.+)>/.exec(from)?.[1] ?? from;
const when = (i: Pick<InterviewDoc, 'startsAt' | 'timeZone'>) =>
  DateTime.fromJSDate(i.startsAt, { zone: i.timeZone }).toFormat("cccc, d LLLL yyyy 'at' HH:mm (ZZZZ)");

export class InterviewService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly organizations: OrganizationService,
    private readonly applicationService: ApplicationService,
    private readonly notifications: NotificationService,
  ) {}

  async schedule(actor: OrgActor, input: InterviewInput): Promise<InterviewDto> {
    assertCan(actor, 'interviews.schedule');
    const app = await this.applicationService.load(actor, input.applicationId);
    if (TERMINAL_STAGES.includes(app.stage)) throw new ConflictError('This application is closed');
    const interviewerIds = [...new Set(input.interviewerIds)];
    await this.organizations.assertMembers(actor.organizationId, interviewerIds);
    const { startsAt, endsAt } = this.slot(input.startsAt, input.durationMinutes);
    const doc = await this.guardDuplicate(() =>
      inTransaction(async (session) => {
        await this.lockAndCheck(
          actor.organizationId,
          { startsAt, endsAt, interviewerIds, candidateId: String(app.candidateId) },
          session,
        );
        const created = await interviews.create(
          actor.organizationId,
          {
            applicationId: app._id,
            jobId: app.jobId,
            jobTitle: app.jobTitle,
            candidateId: app.candidateId,
            candidateName: app.candidate!.name,
            type: input.type,
            startsAt,
            endsAt,
            timeZone: input.timeZone,
            meetingUrl: input.meetingUrl,
            notes: input.notes,
            interviewerIds: interviewerIds.map(oid),
            createdBy: oid(actor.userId),
            history: [{ action: 'scheduled', at: new Date(), startsAt, byId: oid(actor.userId) }],
          },
          session,
        );
        // Interviewers can open the application they are interviewing for.
        await applications.updateOne(
          actor.organizationId,
          { _id: app._id },
          { $addToSet: { reviewerIds: { $each: interviewerIds.map(oid) } } },
          session,
        );
        await this.record(actor, 'interview.scheduled', created, { startsAt: iso(startsAt) }, session);
        return created;
      }),
    );
    await this.announce(doc, 'interview_scheduled', 'Interview scheduled');
    return (await this.toDtos([doc], actor.userId))[0]!;
  }

  async reschedule(
    actor: OrgActor,
    id: string,
    input: {
      startsAt: string;
      durationMinutes: number;
      timeZone: string;
      meetingUrl?: string;
      reason?: string;
      version: number;
    },
  ): Promise<InterviewDto> {
    assertCan(actor, 'interviews.schedule');
    const current = await this.loadScheduled(actor, id);
    const { startsAt, endsAt } = this.slot(input.startsAt, input.durationMinutes);
    const doc = await this.guardDuplicate(() =>
      inTransaction(async (session) => {
        await this.lockAndCheck(
          actor.organizationId,
          {
            startsAt,
            endsAt,
            interviewerIds: current.interviewerIds.map(String),
            candidateId: String(current.candidateId),
            exclude: id,
          },
          session,
        );
        const updated = await interviews.updateOne(
          actor.organizationId,
          { _id: current._id, version: input.version, status: 'scheduled' },
          {
            $set: {
              startsAt,
              endsAt,
              timeZone: input.timeZone,
              meetingUrl: input.meetingUrl ?? null,
              remindersSent: [],
            },
            $push: {
              history: {
                action: 'rescheduled',
                at: new Date(),
                startsAt,
                reason: input.reason,
                byId: oid(actor.userId),
              },
            },
            $inc: { version: 1 },
          },
          session,
        );
        if (!updated)
          throw new ConflictError('Someone else changed this interview. Reload to see it.', 'STALE_VERSION');
        await this.record(
          actor,
          'interview.rescheduled',
          updated,
          { from: iso(current.startsAt), to: iso(startsAt) },
          session,
        );
        return updated;
      }),
    );
    await this.announce(doc, 'interview_rescheduled', 'Interview moved');
    return (await this.toDtos([doc], actor.userId))[0]!;
  }
  async cancel(actor: OrgActor, id: string, reason: string): Promise<InterviewDto> {
    assertCan(actor, 'interviews.schedule');
    await this.loadScheduled(actor, id);
    const doc = await inTransaction(async (session) => {
      const updated = await interviews.updateOne(
        actor.organizationId,
        { _id: oid(id), status: 'scheduled' },
        {
          $set: { status: 'cancelled', cancelReason: reason },
          $inc: { version: 1 },
          $push: { history: { action: 'cancelled', at: new Date(), reason, byId: oid(actor.userId) } },
        },
        session,
      );
      if (!updated) throw new ConflictError('This interview was already changed', 'STALE_VERSION');
      await this.record(actor, 'interview.cancelled', updated, {}, session);
      return updated;
    });
    await this.announce(doc, 'interview_cancelled', 'Interview cancelled');
    return (await this.toDtos([doc], actor.userId))[0]!;
  }
  async complete(actor: OrgActor, id: string): Promise<InterviewDto> {
    assertCan(actor, 'interviews.schedule');
    const doc = await this.loadScheduled(actor, id);
    if (doc.startsAt > new Date()) throw new ConflictError('This interview has not started yet');
    const updated = await this.markComplete(actor, doc);
    return (await this.toDtos([updated], actor.userId))[0]!;
  }
  private async markComplete(actor: OrgActor, doc: InterviewDoc): Promise<InterviewDoc> {
    const updated = await interviews.updateOne(
      actor.organizationId,
      { _id: doc._id, status: 'scheduled' },
      {
        $set: { status: 'completed' },
        $inc: { version: 1 },
        $push: { history: { action: 'completed', at: new Date(), byId: oid(actor.userId) } },
      },
    );
    if (updated) await this.record(actor, 'interview.completed', updated);
    return updated ?? doc;
  }

  /* ---------------------------------------------------------- reading */

  async list(actor: OrgActor, q: { from?: string; to?: string; applicationId?: string }): Promise<InterviewDto[]> {
    const { organizationId: _org, ...scope } = interviewScope(actor);
    const docs = await interviews.find(
      actor.organizationId,
      {
        ...scope,
        ...(q.applicationId ? { applicationId: oid(q.applicationId) } : {}),
        ...(q.from || q.to
          ? { startsAt: { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lt: new Date(q.to) } : {}) } }
          : {}),
      },
      { sort: { startsAt: 1 }, limit: 500 },
    );
    return this.toDtos(docs, actor.userId);
  }
  /** Candidates see the time, type, link and interviewer names. Internal notes are left out. */
  async listOwn(actor: Actor): Promise<InterviewDto[]> {
    const docs = await InterviewModel.find({ candidateId: oid(actor.userId) }, null, own)
      .sort({ startsAt: -1 })
      .limit(100);
    const orgs = await OrganizationModel.find({ _id: { $in: docs.map((i) => i.organizationId) } })
      .select('name')
      .lean();
    const names = new Map(orgs.map((o) => [String(o._id), o.name]));
    return (await this.toDtos(docs, actor.userId)).map((dto, n) => ({
      ...dto,
      notes: undefined,
      organizationName: names.get(String(docs[n]!.organizationId)),
      interviewers: dto.interviewers.map(({ id, name }) => ({ id, name: name.includes('@') ? 'Interviewer' : name })),
    }));
  }
  private async toDtos(docs: InterviewDoc[], viewerId: string): Promise<InterviewDto[]> {
    const [people, submitted] = await Promise.all([
      UserModel.find({ _id: { $in: docs.flatMap((i) => i.interviewerIds) } })
        .select('name email')
        .lean(),
      InterviewFeedbackModel.find(
        { interviewId: { $in: docs.map((i) => i._id) }, createdBy: oid(viewerId) },
        'interviewId',
        {
          crossTenant: 'own feedback',
        },
      ).lean(),
    ]);
    const byId = new Map(
      people.map((p) => [String(p._id), { id: String(p._id), name: p.name || p.email } satisfies PersonRef]),
    );
    const mine = new Set(submitted.map((f) => String(f.interviewId)));
    return docs.map((i) => ({
      id: String(i._id),
      applicationId: String(i.applicationId),
      jobTitle: i.jobTitle ?? '',
      candidate: { id: String(i.candidateId), name: i.candidateName ?? '' },
      type: i.type,
      status: i.status,
      startsAt: iso(i.startsAt),
      endsAt: iso(i.endsAt),
      durationMinutes: Math.round((i.endsAt.getTime() - i.startsAt.getTime()) / 60_000),
      timeZone: i.timeZone,
      meetingUrl: i.meetingUrl ?? undefined,
      notes: i.notes ?? undefined,
      interviewers: i.interviewerIds.map((p) => byId.get(String(p)) ?? { id: String(p), name: 'Former member' }),
      cancelReason: i.cancelReason ?? undefined,
      version: i.version,
      history: i.history.map((h) => ({
        action: h.action ?? '',
        at: iso(h.at ?? i.createdAt),
        startsAt: iso(h.startsAt ?? i.startsAt),
        reason: h.reason ?? undefined,
      })),
      myFeedbackSubmitted: mine.has(String(i._id)),
    }));
  }
  async calendarFile(
    viewer: { candidate: Actor } | { staff: OrgActor },
    id: string,
  ): Promise<{ filename: string; content: string }> {
    const doc =
      'staff' in viewer
        ? await interviews.findOne(viewer.staff.organizationId, { ...interviewScope(viewer.staff), _id: oid(id) })
        : await InterviewModel.findOne({ _id: oid(id), candidateId: oid(viewer.candidate.userId) }, null, own);
    if (!doc) throw new NotFoundError('Interview');
    return { filename: `interview-${id}.ics`, content: this.ics(doc) };
  }
  private ics(i: InterviewDoc): string {
    return buildIcs({
      uid: `${i._id}@talentflow.ai`,
      sequence: i.version,
      start: i.startsAt,
      end: i.endsAt,
      cancelled: i.status === 'cancelled',
      summary: `${INTERVIEW_TYPE_LABELS[i.type]} interview: ${i.jobTitle}`,
      description: i.meetingUrl ? `Join: ${i.meetingUrl}` : 'The recruiter will share how to join.',
      url: i.meetingUrl ?? undefined,
      organizerEmail: emailOf(this.d.env.EMAIL_FROM),
    });
  }

  /* ---------------------------------------------------------- feedback */

  async submitFeedback(actor: OrgActor, id: string, input: z.output<typeof feedbackSchema>): Promise<void> {
    assertCan(actor, 'interviews.feedback');
    const doc = await interviews.findOne(actor.organizationId, { _id: oid(id), interviewerIds: oid(actor.userId) });
    if (!doc) throw new NotFoundError('Interview');
    if (doc.status === 'cancelled') throw new ConflictError('This interview was cancelled');
    if (doc.startsAt > new Date()) throw new ConflictError('You can submit feedback once the interview has started');
    try {
      await feedback.create(actor.organizationId, {
        interviewId: doc._id,
        applicationId: doc.applicationId,
        createdBy: oid(actor.userId),
        ...input,
      });
    } catch (e) {
      if (isDuplicateKeyError(e)) throw new ConflictError('You already submitted feedback for this interview');
      throw e;
    }
    await this.record(actor, 'interview.feedback_submitted', doc);
    if (doc.status === 'scheduled') await this.markComplete(actor, doc);
    this.publish(doc);
  }
  /** Interviewers see others' feedback only after giving their own, so opinions stay independent. */
  async listFeedback(actor: OrgActor, id: string): Promise<{ hidden: boolean; items: FeedbackDto[] }> {
    const doc = await interviews.findOne(actor.organizationId, { ...interviewScope(actor), _id: oid(id) });
    if (!doc) throw new NotFoundError('Interview');
    const docs = await feedback.find(actor.organizationId, { interviewId: doc._id });
    const isInterviewer = doc.interviewerIds.some((i) => String(i) === actor.userId);
    const mine = docs.some((f) => String(f.createdBy) === actor.userId);
    if (isInterviewer && !mine && can(actor, 'interviews.feedback')) return { hidden: docs.length > 0, items: [] };
    const people = await UserModel.find({ _id: { $in: docs.map((f) => f.createdBy) } })
      .select('name email')
      .lean();
    return {
      hidden: false,
      items: docs.map((f) => {
        const p = people.find((u) => String(u._id) === String(f.createdBy));
        return {
          id: String(f._id),
          interviewer: { id: String(f.createdBy), name: p?.name || p?.email || 'Former member' },
          ratings: f.ratings.map((r) => ({
            criterion: r.criterion ?? '',
            score: r.score ?? 0,
            note: r.note ?? undefined,
          })),
          strengths: f.strengths,
          concerns: f.concerns,
          recommendation: f.recommendation,
          submittedAt: iso(f.createdAt),
        };
      }),
    };
  }

  /* ---------------------------------------------------------- reminders */

  /**
   * Runs every minute in the worker. `$addToSet` with a guard claims each reminder once, and the
   * notification's dedupe key covers a crash between the claim and the send.
   */
  async sendDueReminders(now = new Date()): Promise<number> {
    let sent = 0;
    for (const hours of REMINDER_HOURS) {
      const due = await InterviewModel.find(
        {
          status: 'scheduled',
          startsAt: { $gt: now, $lte: new Date(now.getTime() + hours * 3_600_000) },
          remindersSent: { $ne: hours },
        },
        null,
        { crossTenant: 'reminder sweep' },
      ).limit(200);
      for (const i of due) {
        const minutesLeft = (i.startsAt.getTime() - now.getTime()) / 60_000;
        // Booked at short notice: the shorter reminder is enough.
        const redundant = hours === 24 && minutesLeft <= 60;
        if (!redundant)
          await this.notifications.notify(
            this.recipients(i).map((r) => ({
              userId: r.userId,
              category: 'interview_reminder',
              title: `Interview ${hours === 1 ? 'within the hour' : 'coming up'}: ${i.jobTitle}`,
              body: `${INTERVIEW_TYPE_LABELS[i.type]} interview on ${when(i)}.${i.meetingUrl ? `\nJoin: ${i.meetingUrl}` : ''}`,
              link: r.link,
              dedupeKey: `reminder:${i._id}:${i.version}:${hours}:${r.userId}`,
              organizationId: String(i.organizationId),
            })),
          );
        const claimed = await InterviewModel.updateOne(
          { _id: i._id, organizationId: i.organizationId, remindersSent: { $ne: hours } },
          { $addToSet: { remindersSent: hours } },
        );
        if (claimed.modifiedCount && !redundant) sent++;
      }
    }
    return sent;
  }

  /* ---------------------------------------------------------- helpers */

  private slot(startsAt: string, minutes: number) {
    const start = new Date(startsAt);
    if (start.getTime() < Date.now()) throw new BadRequestError('Choose a time in the future');
    return { startsAt: start, endsAt: new Date(start.getTime() + minutes * 60_000) };
  }
  /**
   * Bumping a counter on each interviewer's membership makes two overlapping bookings write the same
   * document, so MongoDB aborts one and the retry then sees the other booking.
   */
  private async lockAndCheck(
    organizationId: string,
    s: { startsAt: Date; endsAt: Date; interviewerIds: string[]; candidateId: string; exclude?: string },
    session: ClientSession,
  ) {
    await memberships.updateMany(
      organizationId,
      { userId: { $in: s.interviewerIds.map(oid) } },
      { $inc: { scheduleVersion: 1 } },
      session,
    );
    const overlap = {
      status: 'scheduled',
      startsAt: { $lt: s.endsAt },
      endsAt: { $gt: s.startsAt },
      ...(s.exclude ? { _id: { $ne: oid(s.exclude) } } : {}),
    };
    const busy = await interviews.findOne(
      organizationId,
      { ...overlap, interviewerIds: { $in: s.interviewerIds.map(oid) } },
      session,
    );
    if (busy) {
      const who = busy.interviewerIds.find((i) => s.interviewerIds.includes(String(i)));
      const name = (await UserModel.findById(who).select('name').lean())?.name ?? 'An interviewer';
      throw new ConflictError(`${name} already has an interview at that time`, 'INTERVIEWER_BUSY');
    }
    // Only this organization's bookings are named. Other employers' interviews stay private.
    if (await interviews.findOne(organizationId, { ...overlap, candidateId: oid(s.candidateId) }, session))
      throw new ConflictError('The candidate already has an interview at that time', 'CANDIDATE_BUSY');
  }
  private async guardDuplicate<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (isDuplicateKeyError(e)) throw new ConflictError('This interview is already scheduled', 'DUPLICATE_INTERVIEW');
      throw e;
    }
  }
  private async loadScheduled(actor: OrgActor, id: string): Promise<InterviewDoc> {
    const doc = await interviews.findById(actor.organizationId, id);
    if (!doc) throw new NotFoundError('Interview');
    if (doc.status !== 'scheduled') throw new ConflictError(`This interview is already ${doc.status}`);
    return doc;
  }
  private recipients(i: InterviewDoc) {
    return [
      { userId: String(i.candidateId), link: '/candidate/interviews' },
      ...i.interviewerIds.map((id) => ({ userId: String(id), link: `/recruiter/interviews?id=${i._id}` })),
    ];
  }
  private async announce(i: InterviewDoc, category: NotificationInput['category'], title: string) {
    const ics = this.ics(i);
    await this.notifications.notify(
      this.recipients(i).map((r) => ({
        userId: r.userId,
        category,
        title: `${title}: ${i.jobTitle}`,
        body: `${INTERVIEW_TYPE_LABELS[i.type]} interview, ${when(i)}.${i.status !== 'cancelled' && i.meetingUrl ? `\nJoin: ${i.meetingUrl}` : ''}`,
        link: r.link,
        dedupeKey: `${category}:${i._id}:${i.version}:${r.userId}`,
        organizationId: String(i.organizationId),
        ics,
      })),
    );
    this.publish(i);
  }
  private publish(i: InterviewDoc) {
    const event = { type: 'interview.updated', interviewId: String(i._id) } as const;
    this.d.realtime.toRecruiting(String(i.organizationId), event);
    this.d.realtime.toUsers([String(i.candidateId), ...i.interviewerIds.map(String)], event);
  }
  private record(actor: OrgActor, action: string, i: InterviewDoc, metadata = {}, session?: ClientSession) {
    return this.audit.record(
      actor,
      {
        organizationId: actor.organizationId,
        action,
        targetType: 'interview',
        targetId: String(i._id),
        metadata: { applicationId: String(i.applicationId), ...metadata },
      },
      session,
    );
  }
}
