import type { ExtractedResume, FormattingObservation, ResumeDto } from '@talentflow/shared-types';
import type { Deps } from '../deps';
import { BadRequestError, ConflictError, NotFoundError, PermanentJobError } from '../lib/errors';
import { iso, oid } from '../lib/util';
import {
  CandidateProfileModel,
  FileAssetModel,
  ResumeAnalysisModel,
  ResumeModel,
  UserModel,
  type FileAssetDoc,
  type ResumeDoc,
} from '../models';
import type { Actor } from '../policies';
import { extractText } from '../resume/document';
import { verifyEvidence } from '../resume/evidence';
import { observeFormatting } from '../resume/keywords';
import { redactForAi, stripInstructions } from '../resume/privacy';
import type { AiService } from './ai.service';
import { toFileDto, type FileService } from './file.service';
import type { NotificationService } from './notification.service';

const toDto = (r: ResumeDoc, file: FileAssetDoc): ResumeDto => ({
  id: String(r._id),
  label: r.label,
  isPrimary: r.isPrimary,
  status: r.status,
  statusReason: r.statusReason ?? undefined,
  file: toFileDto(file),
  extracted: (r.extracted ?? null) as ExtractedResume | null,
  observations: (r.observations ?? []) as FormattingObservation[],
  droppedClaims: r.droppedClaims,
  aiProvider: r.aiProvider ?? null,
  correctedAt: r.correctedAt ? iso(r.correctedAt) : null,
  createdAt: iso(r.createdAt),
});

export class ResumeService {
  constructor(
    private readonly d: Deps,
    private readonly files: FileService,
    private readonly ai: AiService,
    private readonly notifications: NotificationService,
  ) {}

  async list(actor: Actor): Promise<ResumeDto[]> {
    const docs = await ResumeModel.find({ userId: oid(actor.userId), deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(50);
    const files = await FileAssetModel.find({ _id: { $in: docs.map((r) => r.fileId) } });
    const byId = new Map(files.map((f) => [String(f._id), f]));
    return docs.flatMap((r) => {
      const f = byId.get(String(r.fileId));
      return f ? [toDto(r, f)] : [];
    });
  }
  async get(actor: Actor, id: string): Promise<ResumeDto> {
    const r = await this.owned(actor.userId, id);
    return toDto(r, (await FileAssetModel.findById(r.fileId))!);
  }
  async create(actor: Actor, input: { fileId: string; label?: string; replaceResumeId?: string }): Promise<ResumeDto> {
    const file = await this.files.owned(actor.userId, input.fileId);
    if (file.kind !== 'resume' || !['quarantined', 'clean'].includes(file.status))
      throw new BadRequestError('Upload this resume again');
    const same = await ResumeModel.findOne({ userId: oid(actor.userId), fileId: file._id, deletedAt: null });
    if (same) return toDto(same, file);
    const replaced = input.replaceResumeId ? await this.owned(actor.userId, input.replaceResumeId) : null;
    const isPrimary =
      replaced?.isPrimary ?? !(await ResumeModel.exists({ userId: oid(actor.userId), deletedAt: null }));
    const doc = await ResumeModel.create({
      userId: oid(actor.userId),
      fileId: file._id,
      label: input.label ?? replaced?.label ?? file.filename,
      isPrimary,
    });
    if (replaced) await this.remove(replaced, true);
    if (file.status === 'clean') await this.d.queue.enqueue('resume.process', { resumeId: String(doc._id) });
    return toDto(doc, file);
  }
  async setPrimary(actor: Actor, id: string): Promise<void> {
    const r = await this.owned(actor.userId, id);
    await ResumeModel.updateMany({ userId: r.userId }, [{ $set: { isPrimary: { $eq: ['$_id', r._id] } } }], {
      updatePipeline: true,
    });
  }
  async delete(actor: Actor, id: string): Promise<void> {
    await this.remove(await this.owned(actor.userId, id), false);
  }
  /** When replacing, a file an employer already received is kept for them but no longer listed here. */
  private async remove(r: ResumeDoc, replacing: boolean) {
    const file = await FileAssetModel.findById(r.fileId);
    let keepFile = false;
    if (file)
      try {
        await this.files.assertUnused(file);
      } catch (e) {
        if (!replacing) throw e;
        keepFile = true;
      }
    r.set({ deletedAt: new Date(), isPrimary: false, ...(keepFile ? {} : { text: undefined, extracted: null }) });
    await r.save();
    if (file && !keepFile) await this.files.destroy(file);
  }
  async retry(actor: Actor, id: string): Promise<void> {
    const r = await this.owned(actor.userId, id);
    if (r.status !== 'failed') throw new ConflictError('Only a failed resume can be processed again');
    const file = await FileAssetModel.findById(r.fileId);
    if (file?.status !== 'clean') throw new ConflictError('Upload the file again');
    r.set({ status: 'uploaded', statusReason: undefined });
    await r.save();
    await this.d.queue.enqueue('resume.process', { resumeId: id });
  }

  /** Queue handler. Never overwrites a version the candidate has already corrected. */
  async process(resumeId: string): Promise<void> {
    const resume = await ResumeModel.findOneAndUpdate(
      { _id: oid(resumeId), deletedAt: null, status: { $in: ['uploaded', 'processing'] } },
      { $set: { status: 'processing' } },
      { returnDocument: 'after' },
    );
    if (!resume) return;
    const file = await FileAssetModel.findById(resume.fileId);
    if (file?.status !== 'clean') return;
    const userId = String(resume.userId);
    const finish = async (set: Record<string, unknown>) => {
      await ResumeModel.updateOne({ _id: resume._id, status: 'processing', deletedAt: null }, { $set: set });
      this.d.realtime.toUsers([userId], { type: 'resume.updated', resumeId });
      for (const a of await ResumeAnalysisModel.find({ resumeId: resume._id, status: 'queued' }, '_id', {
        crossTenant: 'resume ready',
      }).lean())
        await this.d.queue.enqueue('analysis.run', { analysisId: String(a._id) });
    };

    let text: string;
    let observations: FormattingObservation[];
    try {
      const read = await extractText(await this.d.storage.get(file.storageKey));
      if (read.text.length < 30)
        throw new PermanentJobError('No text could be read. If this is a scan, upload a text-based version.');
      const stripped = stripInstructions(read.text);
      text = stripped.text;
      observations = observeFormatting(text, read.pages);
      if (stripped.removed)
        observations.unshift({
          severity: 'warning',
          message: `${stripped.removed} line(s) read as instructions to an AI system and were ignored. Remove them, because employers see the original file.`,
        });
    } catch (e) {
      if (!(e instanceof PermanentJobError)) throw e;
      await finish({ status: 'failed', statusReason: e.message });
      return;
    }

    const user = await UserModel.findById(userId).select('name').lean();
    const safeText = redactForAi(text, user?.name ? [user.name] : []);
    try {
      const claims = await this.ai.extractResume(safeText, { userId });
      const { extracted, dropped } = verifyEvidence(claims, safeText);
      await finish({
        text,
        observations,
        extracted,
        droppedClaims: dropped,
        aiProvider: this.ai.provider,
        status: 'needs_review',
        statusReason: null,
      });
    } catch (e) {
      this.d.logger.warn({ resumeId, reason: (e as Error).name }, 'resume extraction failed');
      await finish({
        text,
        observations,
        status: 'failed',
        statusReason:
          'The document was read, but automatic extraction is unavailable. Try again later or fill in the details yourself.',
      });
      return;
    }
    await this.notifications.notify([
      {
        userId,
        category: 'resume_analysis_completed',
        title: 'Your resume is ready to review',
        body: `We read “${resume.label}”. Check the details and correct anything that is wrong.`,
        link: `/candidate/resumes/${resumeId}`,
        dedupeKey: `resume-ready:${resumeId}`,
      },
    ]);
  }

  /** The candidate's version replaces the extracted one and is what everything downstream uses. */
  async correct(
    actor: Actor,
    id: string,
    input: { extracted: ExtractedResume; applyToProfile: boolean },
  ): Promise<ResumeDto> {
    const r = await this.owned(actor.userId, id);
    if (!['needs_review', 'confirmed', 'failed'].includes(r.status))
      throw new ConflictError('This resume is still being processed');
    r.set({ extracted: input.extracted, correctedAt: new Date(), status: 'confirmed', statusReason: undefined });
    r.markModified('extracted');
    await r.save();
    if (input.applyToProfile) {
      const profile = await CandidateProfileModel.findOne({ userId: oid(actor.userId) });
      const have = new Set(profile?.skills.map((s) => s.toLowerCase()));
      const strip = <T extends { evidence: string }>(items: T[]) => items.map(({ evidence: _e, ...rest }) => rest);
      await CandidateProfileModel.updateOne(
        { userId: oid(actor.userId) },
        {
          $set: {
            skills: [
              ...(profile?.skills ?? []),
              ...input.extracted.skills.map((s) => s.value).filter((s) => !have.has(s.toLowerCase())),
            ].slice(0, 80),
            experience: strip(input.extracted.employment),
            education: strip(input.extracted.education),
            certifications: strip(input.extracted.certifications),
            projects: strip(input.extracted.projects),
            ...(input.extracted.statedExperienceYears
              ? { yearsExperience: input.extracted.statedExperienceYears.years }
              : {}),
          },
          $setOnInsert: { fullName: actor.name },
        },
        { upsert: true, setDefaultsOnInsert: true },
      );
    }
    return this.get(actor, id);
  }
  async owned(userId: string, id: string): Promise<ResumeDoc> {
    const r = await ResumeModel.findOne({ _id: oid(id), userId: oid(userId), deletedAt: null });
    if (!r) throw new NotFoundError('Resume');
    return r;
  }
}
