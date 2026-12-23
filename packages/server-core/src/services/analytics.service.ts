import {
  FUNNEL_STAGES,
  INTERVIEW_TYPE_LABELS,
  STAGE_LABELS,
  STAGES,
  TERMINAL_STAGES,
  type AnalyticsDto,
  type Stage,
} from '@talentflow/shared-types';
import PDFDocument from 'pdfkit';
import { toCsv } from '../lib/csv';
import { DAY, iso, oid } from '../lib/util';
import { OrganizationModel, UserModel } from '../models';
import { assertCan, type OrgActor } from '../policies';
import { applications, interviews, jobs, stageHistory } from '../repositories';
import type { AuditService } from './audit.service';

export interface AnalyticsQuery {
  from?: string;
  to?: string;
  jobId?: string;
}
export type ReportType = 'applications' | 'jobs' | 'interviews' | 'workload';
const MAX_EXPORT_ROWS = 10_000;
/** MongoDB 7+ computes medians natively, so no list of raw values leaves the database. */
const median = (input: unknown) => ({ $median: { input, method: 'approximate' as const } });
const week = (field: string) => ({
  $dateToString: { format: '%Y-%m-%d', date: { $dateTrunc: { date: field, unit: 'week', startOfWeek: 'monday' } } },
});
const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

export class AnalyticsService {
  constructor(private readonly audit: AuditService) {}

  private range(q: AnalyticsQuery) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 90 * DAY);
    // Bounded so one request cannot scan years of history.
    return { from: from.getTime() < to.getTime() - 731 * DAY ? new Date(to.getTime() - 731 * DAY) : from, to };
  }

  async overview(actor: OrgActor, q: AnalyticsQuery): Promise<AnalyticsDto> {
    assertCan(actor, 'analytics.read');
    const org = actor.organizationId;
    const { from, to } = this.range(q);
    const byJob = q.jobId ? { jobId: oid(q.jobId) } : {};
    const cohort = { ...byJob, submittedAt: { $gte: from, $lte: to } };

    const [
      activeJobs,
      total,
      daily,
      stages,
      perJob,
      review,
      reviewOverall,
      reached,
      meetings,
      upcoming,
      inStage,
      workload,
    ] = await Promise.all([
      jobs.count(org, { status: 'published', ...(q.jobId ? { _id: oid(q.jobId) } : {}) }),
      applications.count(org, cohort),
      applications.aggregate<{ _id: string; count: number }>(org, cohort, [
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$submittedAt' } }, count: { $sum: 1 } } },
      ]),
      applications.aggregate<{ _id: Stage; count: number }>(org, cohort, [
        { $group: { _id: '$stage', count: { $sum: 1 } } },
      ]),
      applications.aggregate<{ _id: unknown; title: string; count: number; hired: number; ids: unknown[] }>(
        org,
        cohort,
        [
          {
            $group: {
              _id: '$jobId',
              title: { $last: '$jobTitle' },
              count: { $sum: 1 },
              hired: { $sum: { $cond: [{ $eq: ['$stage', 'hired'] }, 1, 0] } },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 12 },
        ],
      ),
      applications.aggregate<{ _id: string; ms: number; count: number }>(
        org,
        { ...cohort, firstReviewedAt: { $ne: null } },
        [
          {
            $group: {
              _id: week('$submittedAt'),
              ms: median({ $subtract: ['$firstReviewedAt', '$submittedAt'] }),
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
      ),
      applications.aggregate<{ ms: number }>(org, { ...cohort, firstReviewedAt: { $ne: null } }, [
        { $group: { _id: null, ms: median({ $subtract: ['$firstReviewedAt', '$submittedAt'] }) } },
      ]),
      // Furthest funnel stage each application in the cohort ever reached.
      applications.aggregate<{ _id: { jobId: unknown; furthest: number }; count: number }>(org, cohort, [
        {
          $lookup: {
            from: 'applicationstagehistories',
            localField: '_id',
            foreignField: 'applicationId',
            as: 'h',
            pipeline: [{ $project: { to: 1 } }],
          },
        },
        {
          $project: {
            jobId: 1,
            furthest: { $max: { $map: { input: '$h.to', in: { $indexOfArray: [[...FUNNEL_STAGES], '$$this'] } } } },
          },
        },
        { $group: { _id: { jobId: '$jobId', furthest: '$furthest' }, count: { $sum: 1 } } },
      ]),
      interviews.aggregate<{ _id: { week: string; status: string }; count: number }>(
        org,
        { ...byJob, startsAt: { $gte: from, $lte: to } },
        [{ $group: { _id: { week: week('$startsAt'), status: '$status' }, count: { $sum: 1 } } }],
      ),
      interviews.count(org, { ...byJob, status: 'scheduled', startsAt: { $gte: new Date() } }),
      stageHistory.aggregate<{ _id: Stage; ms: number; count: number }>(
        org,
        { ...byJob, createdAt: { $gte: from, $lte: to }, from: { $ne: null } },
        [{ $group: { _id: '$from', ms: median('$msInPrevious'), count: { $sum: 1 } } }],
      ),
      applications.aggregate<{ _id: unknown; active: number; closed: number }>(
        org,
        { ...cohort, assignedRecruiterId: { $ne: null } },
        [
          {
            $group: {
              _id: '$assignedRecruiterId',
              active: { $sum: { $cond: [{ $in: ['$stage', [...TERMINAL_STAGES]] }, 0, 1] } },
              closed: { $sum: { $cond: [{ $in: ['$stage', [...TERMINAL_STAGES]] }, 1, 0] } },
            },
          },
          { $sort: { active: -1 } },
        ],
      ),
    ]);

    const interviewIndex = FUNNEL_STAGES.indexOf('technical_interview');
    const reachedAtLeast = (i: number, jobId?: string) =>
      reached
        .filter((r) => r._id.furthest >= i && (!jobId || String(r._id.jobId) === jobId))
        .reduce((n, r) => n + r.count, 0);
    const people = await UserModel.find({ _id: { $in: workload.map((w) => w._id) } })
      .select('name email')
      .lean();
    const perDay = new Map(daily.map((d) => [d._id, d.count]));
    const dates: string[] = [];
    for (let t = Math.floor(from.getTime() / DAY) * DAY; t <= to.getTime(); t += DAY)
      dates.push(new Date(t).toISOString().slice(0, 10));
    const weeks = [...new Set(meetings.map((m) => m._id.week))].sort();
    const inWeek = (w: string, s: string) => meetings.find((m) => m._id.week === w && m._id.status === s)?.count ?? 0;

    return {
      range: { from: iso(from), to: iso(to) },
      totals: {
        activeJobs,
        applications: total,
        interviewsScheduled: upcoming,
        hires: stages.find((s) => s._id === 'hired')?.count ?? 0,
        medianHoursToReview: reviewOverall[0] ? round(reviewOverall[0].ms / 3_600_000) : null,
      },
      applicationsOverTime: dates.map((date) => ({ date, count: perDay.get(date) ?? 0 })),
      funnel: FUNNEL_STAGES.map((stage, i) => {
        const now = reachedAtLeast(i);
        const before = i ? reachedAtLeast(i - 1) : 0;
        return { stage, reached: now, conversionFromPrevious: i && before ? round((now / before) * 100, 0) : null };
      }),
      stageDistribution: STAGES.map((stage) => ({ stage, count: stages.find((s) => s._id === stage)?.count ?? 0 })),
      applicationsPerJob: perJob.map((j) => ({
        jobId: String(j._id),
        title: j.title,
        count: j.count,
        hired: j.hired,
        interviewed: reachedAtLeast(interviewIndex, String(j._id)),
      })),
      timeToReview: review.map((r) => ({ week: r._id, medianHours: round(r.ms / 3_600_000), count: r.count })),
      interviewTrend: weeks.map((w) => ({
        week: w,
        completed: inWeek(w, 'completed'),
        cancelled: inWeek(w, 'cancelled'),
        scheduled: inWeek(w, 'scheduled'),
      })),
      timeInStage: STAGES.flatMap((stage) => {
        const s = inStage.find((x) => x._id === stage);
        return s ? [{ stage, medianDays: round(s.ms / DAY), count: s.count }] : [];
      }),
      recruiterWorkload: workload.map((w) => {
        const p = people.find((u) => String(u._id) === String(w._id));
        return {
          recruiterId: String(w._id),
          name: p?.name || p?.email || 'Former member',
          active: w.active,
          closed: w.closed,
        };
      }),
    };
  }

  async exportCsv(
    actor: OrgActor,
    type: ReportType,
    q: AnalyticsQuery,
  ): Promise<{ filename: string; content: string }> {
    assertCan(actor, 'reports.export');
    const { from, to } = this.range(q);
    const byJob = q.jobId ? { jobId: oid(q.jobId) } : {};
    let content: string;
    if (type === 'applications') {
      const docs = await applications.find(
        actor.organizationId,
        { ...byJob, submittedAt: { $gte: from, $lte: to } },
        { sort: { submittedAt: -1 }, limit: MAX_EXPORT_ROWS },
      );
      content = toCsv(
        [
          'Candidate',
          'Email',
          'Job',
          'Stage',
          'Applied at',
          'Stage changed at',
          'Years of experience',
          'Skills',
          'Location',
        ],
        docs.map((a) => [
          a.candidate!.name,
          a.candidate!.email,
          a.jobTitle,
          STAGE_LABELS[a.stage],
          a.submittedAt,
          a.stageChangedAt,
          a.candidate!.yearsExperience,
          a.candidate!.skills.join('; '),
          a.candidate!.location,
        ]),
      );
    } else if (type === 'interviews') {
      const docs = await interviews.find(
        actor.organizationId,
        { ...byJob, startsAt: { $gte: from, $lte: to } },
        { sort: { startsAt: -1 }, limit: MAX_EXPORT_ROWS },
      );
      content = toCsv(
        ['Candidate', 'Job', 'Type', 'Status', 'Starts at (UTC)', 'Minutes', 'Time zone', 'Interviewers'],
        docs.map((i) => [
          i.candidateName,
          i.jobTitle,
          INTERVIEW_TYPE_LABELS[i.type],
          i.status,
          i.startsAt,
          (i.endsAt.getTime() - i.startsAt.getTime()) / 60_000,
          i.timeZone,
          i.interviewerIds.length,
        ]),
      );
    } else {
      const data = await this.overview({ ...actor, permissions: new Set([...actor.permissions, 'analytics.read']) }, q);
      content =
        type === 'jobs'
          ? toCsv(
              ['Job', 'Applications', 'Reached interview', 'Hired'],
              data.applicationsPerJob.map((j) => [j.title, j.count, j.interviewed, j.hired]),
            )
          : toCsv(
              ['Recruiter', 'Active applications', 'Closed applications'],
              data.recruiterWorkload.map((w) => [w.name, w.active, w.closed]),
            );
    }
    await this.recordExport(actor, type, 'csv');
    return { filename: `talentflow-${type}-${iso(to).slice(0, 10)}.csv`, content };
  }

  async exportPdf(actor: OrgActor, q: AnalyticsQuery): Promise<{ filename: string; content: Buffer }> {
    assertCan(actor, 'reports.export');
    const [data, org] = await Promise.all([
      this.overview(actor, q),
      OrganizationModel.findById(actor.organizationId).select('name').lean(),
    ]);
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: 'Recruitment summary' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((r) => doc.on('end', () => r()));
    const heading = (t: string) =>
      doc.moveDown(1).font('Helvetica-Bold').fontSize(13).fillColor('#7A2148').text(t).moveDown(0.4);
    const rows = (items: [string, string | number][]) => {
      doc.font('Helvetica').fontSize(10).fillColor('#221A20');
      for (const [label, value] of items) {
        if (doc.y > 760) doc.addPage();
        const { y } = doc;
        doc.text(label, 50, y, { width: 340, lineBreak: false, ellipsis: true });
        doc.text(String(value), 400, y, { width: 145, align: 'right' });
        doc.x = 50;
        doc.moveDown(0.35);
      }
    };
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#221A20').text('Recruitment summary');
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#6B6168')
      .text(`${org?.name ?? ''}, ${data.range.from.slice(0, 10)} to ${data.range.to.slice(0, 10)}`);
    heading('Totals');
    rows([
      ['Active jobs', data.totals.activeJobs],
      ['Applications', data.totals.applications],
      ['Upcoming interviews', data.totals.interviewsScheduled],
      ['Hires', data.totals.hires],
      [
        'Median time to first review',
        data.totals.medianHoursToReview === null ? 'No data' : `${data.totals.medianHoursToReview} h`,
      ],
    ]);
    heading('Funnel');
    rows(
      data.funnel.map((f) => [
        STAGE_LABELS[f.stage],
        f.conversionFromPrevious === null ? f.reached : `${f.reached}  (${f.conversionFromPrevious}% of previous)`,
      ]),
    );
    heading('Applications per job');
    rows(data.applicationsPerJob.map((j) => [j.title, j.count]));
    heading('Recruiter workload');
    rows(data.recruiterWorkload.map((w) => [w.name, `${w.active} active, ${w.closed} closed`]));
    doc.end();
    await done;
    await this.recordExport(actor, 'summary', 'pdf');
    return { filename: `talentflow-summary-${data.range.to.slice(0, 10)}.pdf`, content: Buffer.concat(chunks) };
  }
  private recordExport(actor: OrgActor, type: string, format: string) {
    return this.audit.record(actor, {
      organizationId: actor.organizationId,
      action: 'report.exported',
      targetType: 'report',
      targetId: type,
      metadata: { format },
    });
  }
}
