import { JOB_TRANSITIONS, type JobDto, type JobStatus } from '@talentflow/shared-types';
import type { JobInput, jobSearchSchema } from '@talentflow/validation';
import type { z } from 'zod';
import type { Deps } from '../deps';
import { BadRequestError, ConflictError, NotFoundError } from '../lib/errors';
import { htmlToText, sanitizeRichText } from '../lib/html';
import { escapeRegex, inTransaction, iso, oid, pageMeta, sha256 } from '../lib/util';
import { ApplicationModel, JobCriteriaModel, JobModel, OrganizationModel, SavedJobModel, type JobDoc } from '../models';
import { assertCan, can, type Actor, type OrgActor } from '../policies';
import { applications, jobCriteria, jobs } from '../repositories';
import { aliasesFor, canonicalSkill } from '../resume/skills';
import type { AiService } from './ai.service';
import type { AuditService } from './audit.service';
import type { OrganizationService } from './organization.service';

export const toJobDto = (j: JobDoc, extra: Partial<JobDto> = {}, internal = false): JobDto => ({
  id: String(j._id),
  organizationId: String(j.organizationId),
  title: j.title,
  department: j.department,
  descriptionHtml: j.descriptionHtml,
  responsibilities: [...j.responsibilities],
  requiredSkills: [...j.requiredSkills],
  preferredSkills: [...j.preferredSkills],
  minExperience: j.minExperience,
  maxExperience: j.maxExperience,
  education: j.education ?? undefined,
  location: j.location,
  employmentType: j.employmentType,
  workModel: j.workModel,
  compensation: j.compensation
    ? ({
        min: j.compensation.min ?? undefined,
        max: j.compensation.max ?? undefined,
        currency: j.compensation.currency ?? 'INR',
        period: j.compensation.period ?? 'year',
      } as JobDto['compensation'])
    : null,
  deadline: j.deadline ? iso(j.deadline) : null,
  status: j.status,
  publishedAt: j.publishedAt ? iso(j.publishedAt) : null,
  createdAt: iso(j.createdAt),
  updatedAt: iso(j.updatedAt),
  version: j.version,
  ...(internal ? { recruiterIds: j.recruiterIds.map(String), hiringManagerIds: j.hiringManagerIds.map(String) } : {}),
  ...extra,
});
const PUBLIC = { crossTenant: 'published jobs are public' };
type JobSearch = z.output<typeof jobSearchSchema>;

export class JobService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly organizations: OrganizationService,
    private readonly ai: AiService,
  ) {}

  /* ---------------------------------------------------------- public */

  private openFilter() {
    return { status: 'published' as const, $or: [{ deadline: null }, { deadline: { $gt: new Date() } }] };
  }
  /** Job listings are the most repeated read, so pages are cached until any job changes. */
  async search(q: JobSearch, userId?: string) {
    const version = (await this.d.cache.get<number>('jobs-version')) ?? 0;
    const key = `jobs:${version}:${sha256(JSON.stringify(q))}`;
    let result = await this.d.cache.get<{ items: JobDto[]; meta: ReturnType<typeof pageMeta> }>(key);
    if (!result) {
      const and: object[] = [];
      if (q.q) {
        const re = new RegExp(escapeRegex(q.q), 'i');
        and.push({ $or: [{ title: re }, { department: re }, { requiredSkills: re }, { preferredSkills: re }] });
      }
      if (q.location) and.push({ location: new RegExp(escapeRegex(q.location), 'i') });
      if (q.maxYears !== undefined) and.push({ minExperience: { $lte: q.maxYears } });
      if (q.employmentTypes?.length) and.push({ employmentType: { $in: q.employmentTypes } });
      if (q.workModels?.length) and.push({ workModel: { $in: q.workModels } });
      for (const s of q.skills ?? []) {
        const re = new RegExp(`^${escapeRegex(s)}$`, 'i');
        and.push({ $or: [{ requiredSkills: re }, { preferredSkills: re }] });
      }
      const suspended = await OrganizationModel.find({ status: 'suspended' }).distinct('_id');
      if (suspended.length) and.push({ organizationId: { $nin: suspended } });
      const filter = { ...this.openFilter(), ...(and.length ? { $and: and } : {}) };
      const [docs, total] = await Promise.all([
        JobModel.find(filter, null, PUBLIC)
          .sort(q.sort === 'deadline' ? { deadline: 1, _id: 1 } : { publishedAt: -1, _id: -1 })
          .skip((q.page - 1) * q.pageSize)
          .limit(q.pageSize),
        JobModel.countDocuments(filter, PUBLIC),
      ]);
      const names = await this.orgNames(docs);
      result = {
        items: docs.map((j) => toJobDto(j, { organizationName: names.get(String(j.organizationId)) })),
        meta: pageMeta(q.page, q.pageSize, total),
      };
      await this.d.cache.set(key, result, 60);
    }
    return userId ? { ...result, items: await this.personalize(result.items, userId) } : result;
  }
  async getPublic(id: string, userId?: string): Promise<JobDto> {
    const job = await JobModel.findOne({ _id: oid(id), status: { $in: ['published', 'closed'] } }, null, PUBLIC);
    const org = job && (await OrganizationModel.findById(job.organizationId).select('name status').lean());
    if (!job || !org || org.status === 'suspended') throw new NotFoundError('Job');
    const dto = toJobDto(job, { organizationName: org.name });
    return userId ? (await this.personalize([dto], userId))[0]! : dto;
  }
  private async orgNames(docs: { organizationId: unknown }[]) {
    const orgs = await OrganizationModel.find({ _id: { $in: docs.map((j) => j.organizationId) } })
      .select('name')
      .lean();
    return new Map(orgs.map((o) => [String(o._id), o.name]));
  }
  private async personalize(items: JobDto[], userId: string): Promise<JobDto[]> {
    const ids = items.map((i) => oid(i.id));
    const [saved, applied] = await Promise.all([
      SavedJobModel.find({ userId: oid(userId), jobId: { $in: ids } })
        .select('jobId')
        .lean(),
      ApplicationModel.find({ candidateId: oid(userId), jobId: { $in: ids } }, 'jobId', {
        crossTenant: 'own applications',
      }).lean(),
    ]);
    const has = (list: { jobId: unknown }[], id: string) => list.some((x) => String(x.jobId) === id);
    return items.map((i) => ({ ...i, saved: has(saved, i.id), applied: has(applied, i.id) }));
  }
  async setSaved(actor: Actor, jobId: string, saved: boolean) {
    const key = { userId: oid(actor.userId), jobId: oid(jobId) };
    if (saved) {
      await this.getPublic(jobId);
      await SavedJobModel.updateOne(key, { $setOnInsert: key }, { upsert: true });
    } else await SavedJobModel.deleteOne(key);
    return { saved };
  }
  async listSaved(actor: Actor): Promise<JobDto[]> {
    const saved = await SavedJobModel.find({ userId: oid(actor.userId) })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const docs = await JobModel.find(
      { _id: { $in: saved.map((s) => s.jobId) }, status: { $in: ['published', 'closed'] } },
      null,
      PUBLIC,
    );
    const names = await this.orgNames(docs);
    const byId = new Map(docs.map((j) => [String(j._id), j]));
    return this.personalize(
      saved.flatMap((s) => {
        const j = byId.get(String(s.jobId));
        return j ? [toJobDto(j, { organizationName: names.get(String(j.organizationId)) })] : [];
      }),
      actor.userId,
    );
  }

  /* ---------------------------------------------------------- organization */

  async list(actor: OrgActor, q: { page: number; pageSize: number; q?: string; status?: JobStatus }) {
    assertCan(actor, 'jobs.read');
    const filter = {
      ...(can(actor, 'applications.read_all') ? {} : { hiringManagerIds: oid(actor.userId) }),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { title: new RegExp(escapeRegex(q.q), 'i') } : {}),
    };
    const [docs, total] = await Promise.all([
      jobs.find(actor.organizationId, filter, {
        sort: { createdAt: -1 },
        skip: (q.page - 1) * q.pageSize,
        limit: q.pageSize,
      }),
      jobs.count(actor.organizationId, filter),
    ]);
    const counts = await applications.aggregate<{ _id: unknown; n: number }>(
      actor.organizationId,
      { jobId: { $in: docs.map((j) => j._id) } },
      [{ $group: { _id: '$jobId', n: { $sum: 1 } } }],
    );
    const byJob = new Map(counts.map((c) => [String(c._id), c.n]));
    return {
      items: docs.map((j) => toJobDto(j, { applicationCount: byJob.get(String(j._id)) ?? 0 }, true)),
      meta: pageMeta(q.page, q.pageSize, total),
    };
  }
  async get(actor: OrgActor, id: string): Promise<JobDto> {
    assertCan(actor, 'jobs.read');
    const job = await this.load(actor, id);
    if (!can(actor, 'applications.read_all') && !job.hiringManagerIds.some((h) => String(h) === actor.userId))
      throw new NotFoundError('Job');
    return toJobDto(job, {}, true);
  }
  private async load(actor: OrgActor, id: string): Promise<JobDoc> {
    const job = await jobs.findById(actor.organizationId, id);
    if (!job) throw new NotFoundError('Job');
    return job;
  }
  private async prepare(actor: OrgActor, input: JobInput) {
    await this.organizations.assertMembers(actor.organizationId, [...input.recruiterIds, ...input.hiringManagerIds]);
    const descriptionHtml = sanitizeRichText(input.descriptionHtml);
    if (!htmlToText(descriptionHtml)) throw new BadRequestError('Add a job description');
    return {
      ...input,
      descriptionHtml,
      deadline: input.deadline ? new Date(input.deadline) : null,
      compensation: input.compensation ?? null,
      maxExperience: input.maxExperience ?? null,
      recruiterIds: input.recruiterIds.map(oid),
      hiringManagerIds: input.hiringManagerIds.map(oid),
    };
  }
  async create(actor: OrgActor, input: JobInput): Promise<JobDto> {
    assertCan(actor, 'jobs.write');
    const data = await this.prepare(actor, input);
    if (!data.recruiterIds.length) data.recruiterIds = [oid(actor.userId)];
    const job = await inTransaction(async (session) => {
      const doc = await jobs.create(actor.organizationId, { ...data, createdBy: oid(actor.userId) }, session);
      await this.record(actor, 'job.created', doc, {}, session);
      return doc;
    });
    await this.syncCriteria(actor, job);
    return toJobDto(job, {}, true);
  }
  async update(actor: OrgActor, id: string, { version, ...input }: JobInput & { version: number }): Promise<JobDto> {
    assertCan(actor, 'jobs.write');
    const current = await this.load(actor, id);
    if (current.status === 'archived') throw new ConflictError('Archived jobs cannot be edited');
    const data = await this.prepare(actor, input);
    const job = await inTransaction(async (session) => {
      const doc = await jobs.updateOne(
        actor.organizationId,
        { _id: oid(id), version },
        { $set: data, $inc: { version: 1 } },
        session,
      );
      if (!doc) throw new ConflictError('Someone else changed this job. Reload to see their version.', 'STALE_VERSION');
      // Reviewers assigned through the job gain or lose access to its applications immediately.
      const removed = current.hiringManagerIds.filter((h) => !data.hiringManagerIds.some((n) => n.equals(h)));
      const forJob = { jobId: doc._id };
      if (removed.length)
        await applications.updateMany(
          actor.organizationId,
          forJob,
          { $pull: { reviewerIds: { $in: removed } } } as never,
          session,
        );
      if (data.hiringManagerIds.length)
        await applications.updateMany(
          actor.organizationId,
          forJob,
          { $addToSet: { reviewerIds: { $each: data.hiringManagerIds } } } as never,
          session,
        );
      await this.record(actor, 'job.updated', doc, {}, session);
      return doc;
    });
    await this.syncCriteria(actor, job);
    await this.d.cache.increment('jobs-version');
    return toJobDto(job, {}, true);
  }
  async duplicate(actor: OrgActor, id: string): Promise<JobDto> {
    assertCan(actor, 'jobs.write');
    const { _id, createdAt, updatedAt, __v, ...copy } = (await this.load(actor, id)).toObject() as Record<
      string,
      unknown
    >;
    void [_id, createdAt, updatedAt, __v];
    const job = await jobs.create(actor.organizationId, {
      ...copy,
      title: `${String(copy.title)} (copy)`.slice(0, 140),
      status: 'draft',
      publishedAt: null,
      closedAt: null,
      deadline: null,
      version: 0,
      createdBy: oid(actor.userId),
    });
    await this.syncCriteria(actor, job);
    await this.record(actor, 'job.duplicated', job, { sourceJobId: id });
    return toJobDto(job, {}, true);
  }
  async setStatus(actor: OrgActor, id: string, status: Exclude<JobStatus, 'draft'>): Promise<JobDto> {
    assertCan(actor, 'jobs.publish');
    const job = await this.load(actor, id);
    if (!JOB_TRANSITIONS[job.status].includes(status))
      throw new ConflictError(`A ${job.status} job cannot become ${status}`, 'INVALID_TRANSITION');
    if (status === 'published' && job.deadline && job.deadline < new Date())
      throw new BadRequestError('The application deadline has passed. Set a new one before publishing.');
    if (status === 'published' && !job.requiredSkills.length)
      throw new BadRequestError('Add at least one required skill before publishing.');
    const updated = await inTransaction(async (session) => {
      const doc = await jobs.updateOne(
        actor.organizationId,
        { _id: job._id, status: job.status },
        {
          $set: {
            status,
            ...(status === 'published' ? { publishedAt: job.publishedAt ?? new Date(), closedAt: null } : {}),
            ...(status === 'closed' ? { closedAt: new Date() } : {}),
          },
          $inc: { version: 1 },
        },
        session,
      );
      if (!doc) throw new ConflictError('This job was just changed by someone else', 'STALE_VERSION');
      await this.record(actor, `job.${status}`, doc, { from: job.status }, session);
      return doc;
    });
    await this.d.cache.increment('jobs-version');
    return toJobDto(updated, {}, true);
  }

  /* ---------------------------------------------------------- criteria */

  /** Skills on the job form are the source. Aliases a recruiter added are kept. */
  private async syncCriteria(actor: OrgActor, job: JobDoc) {
    const existing = await jobCriteria.findOne(actor.organizationId, { jobId: job._id });
    const known = new Map(existing?.criteria.map((c) => [c.skill.toLowerCase(), [...c.aliases]]));
    const required = new Set(job.requiredSkills.map((s) => s.toLowerCase()));
    const build = (skill: string, requirement: 'required' | 'preferred') => ({
      skill,
      requirement,
      aliases: known.get(skill.toLowerCase()) ?? aliasesFor(skill),
    });
    const criteria = [
      ...job.requiredSkills.map((s) => build(s, 'required')),
      ...job.preferredSkills.filter((s) => !required.has(s.toLowerCase())).map((s) => build(s, 'preferred')),
    ];
    if (existing && JSON.stringify(existing.criteria) === JSON.stringify(criteria)) return;
    await JobCriteriaModel.updateOne(
      { organizationId: job.organizationId, jobId: job._id },
      { $set: { criteria }, $inc: { version: 1 }, $setOnInsert: { createdBy: oid(actor.userId) } },
      { upsert: true },
    );
  }
  async getCriteria(actor: OrgActor, jobId: string) {
    await this.get(actor, jobId);
    const doc = await jobCriteria.findOne(actor.organizationId, { jobId: oid(jobId) });
    return {
      version: doc?.version ?? 0,
      criteria: (doc?.criteria ?? []).map((c) => ({
        skill: c.skill,
        requirement: c.requirement,
        aliases: [...c.aliases],
      })),
    };
  }
  async setCriteria(
    actor: OrgActor,
    jobId: string,
    criteria: { skill: string; requirement: 'required' | 'preferred'; aliases: string[] }[],
  ) {
    assertCan(actor, 'jobs.write');
    const job = await this.load(actor, jobId);
    const pick = (r: string) => criteria.filter((c) => c.requirement === r).map((c) => c.skill);
    await inTransaction(async (session) => {
      await JobCriteriaModel.updateOne(
        { organizationId: job.organizationId, jobId: job._id },
        { $set: { criteria }, $inc: { version: 1 }, $setOnInsert: { createdBy: oid(actor.userId) } },
        { upsert: true, session },
      );
      await jobs.updateOne(
        actor.organizationId,
        { _id: job._id },
        { $set: { requiredSkills: pick('required'), preferredSkills: pick('preferred') }, $inc: { version: 1 } },
        session,
      );
      await this.record(actor, 'job.criteria_updated', job, { count: criteria.length }, session);
    });
    await this.d.cache.increment('jobs-version');
    return this.getCriteria(actor, jobId);
  }
  /** AI reads the description and proposes skills. Nothing changes until a recruiter saves them. */
  async suggestCriteria(actor: OrgActor, jobId: string) {
    assertCan(actor, 'jobs.write');
    const job = await this.load(actor, jobId);
    const org = await OrganizationModel.findById(actor.organizationId).select('settings').lean();
    if (!org?.settings?.aiAnalysisEnabled)
      throw new BadRequestError('AI assistance is turned off for this organization');
    const have = new Set([...job.requiredSkills, ...job.preferredSkills].map((s) => canonicalSkill(s).toLowerCase()));
    const text = [htmlToText(job.descriptionHtml), ...job.responsibilities].join('\n');
    const found = await this.ai.extractCriteria(text, { organizationId: actor.organizationId, userId: actor.userId });
    return {
      provider: this.ai.provider,
      suggestions: found.filter((f) => !have.has(canonicalSkill(f.skill).toLowerCase())),
    };
  }
  private record(
    actor: OrgActor,
    action: string,
    job: JobDoc,
    metadata = {},
    session?: Parameters<AuditService['record']>[2],
  ) {
    return this.audit.record(
      actor,
      { organizationId: actor.organizationId, action, targetType: 'job', targetId: String(job._id), metadata },
      session,
    );
  }
}
