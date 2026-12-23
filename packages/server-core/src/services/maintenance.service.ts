import type { Deps } from '../deps';
import { DAY, inTransaction } from '../lib/util';
import {
  ApplicationModel,
  CandidateMessageModel,
  FileAssetModel,
  HeartbeatModel,
  InterviewFeedbackModel,
  InterviewModel,
  OrganizationModel,
  RecruiterNoteModel,
  ResumeAnalysisModel,
  ResumeModel,
  StageHistoryModel,
  UserModel,
} from '../models';
import { TERMINAL_STAGES } from '@talentflow/shared-types';
import type { AuditService } from './audit.service';
import type { InterviewService } from './interview.service';
import type { NotificationService } from './notification.service';
import { anonymize, type UserService } from './user.service';

const STUCK_MS = 10 * 60_000;

/** Periodic work in the worker. Each step finds its work by state, so a missed or repeated run is harmless. */
export class MaintenanceService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly users: UserService,
    private readonly interviews: InterviewService,
    private readonly notifications: NotificationService,
  ) {}

  async everyMinute(): Promise<void> {
    await HeartbeatModel.updateOne({ service: 'worker' }, { $set: { at: new Date() } }, { upsert: true });
    await this.interviews.sendDueReminders();
    await this.notifications.requeueStale();
    await this.recoverStuckJobs();
  }
  /** Re-enqueue work whose queue message was lost, for example if Redis was wiped. */
  async recoverStuckJobs(olderThanMs = STUCK_MS): Promise<number> {
    const before = { $lt: new Date(Date.now() - olderThanMs) };
    const [files, resumes, analyses] = await Promise.all([
      FileAssetModel.find({ status: 'quarantined', updatedAt: before }).select('_id').limit(100).lean(),
      ResumeModel.find({ status: { $in: ['uploaded', 'processing'] }, deletedAt: null, updatedAt: before })
        .select('_id')
        .limit(100)
        .lean(),
      ResumeAnalysisModel.find({ status: { $in: ['queued', 'processing'] }, updatedAt: before }, '_id', {
        crossTenant: 'recovery sweep',
      })
        .limit(100)
        .lean(),
    ]);
    for (const f of files) await this.d.queue.enqueue('file.scan', { fileId: String(f._id) });
    for (const r of resumes) await this.d.queue.enqueue('resume.process', { resumeId: String(r._id) });
    for (const a of analyses) await this.d.queue.enqueue('analysis.run', { analysisId: String(a._id) });
    return files.length + resumes.length + analyses.length;
  }

  async daily(): Promise<void> {
    await this.eraseDueUsers();
    await this.removeAbandonedUploads();
    await this.applyRetention();
  }
  async eraseDueUsers(): Promise<number> {
    const due = await UserModel.find({
      status: { $ne: 'deleted' },
      deletionScheduledFor: { $ne: null, $lte: new Date() },
    })
      .select('_id')
      .limit(100);
    for (const u of due) await this.users.erase(String(u._id));
    return due.length;
  }
  private async removeAbandonedUploads(): Promise<void> {
    const old = await FileAssetModel.find({
      status: 'pending_upload',
      createdAt: { $lt: new Date(Date.now() - DAY) },
    }).limit(500);
    for (const f of old) {
      await this.d.storage.delete(f.storageKey);
      await f.deleteOne();
    }
  }
  /** Closed applications older than the organization's own limit lose their personal data. Counts survive. */
  async applyRetention(): Promise<number> {
    let total = 0;
    for await (const org of OrganizationModel.find().select('settings')) {
      const cutoff = new Date(Date.now() - org.settings!.retentionDays * DAY);
      const filter = {
        organizationId: org._id,
        stage: { $in: [...TERMINAL_STAGES] },
        stageChangedAt: { $lt: cutoff },
        anonymizedAt: null,
      };
      const ids = (await ApplicationModel.find(filter).select('_id').limit(1000).lean()).map((a) => a._id);
      if (!ids.length) continue;
      const linked = { organizationId: org._id, applicationId: { $in: ids } };
      await inTransaction(async (session) => {
        await ApplicationModel.updateMany({ organizationId: org._id, _id: { $in: ids } }, anonymize(), { session });
        await RecruiterNoteModel.deleteMany(linked, { session });
        await CandidateMessageModel.deleteMany(linked, { session });
        await InterviewFeedbackModel.deleteMany(linked, { session });
        await ResumeAnalysisModel.deleteMany(linked, { session });
        await StageHistoryModel.updateMany(linked, { $unset: { reason: 1 }, $set: { actorName: '' } }, { session });
        await InterviewModel.updateMany(
          linked,
          { $set: { candidateName: 'Removed candidate' }, $unset: { notes: 1 } },
          { session },
        );
        await this.audit.record(
          null,
          {
            organizationId: String(org._id),
            action: 'retention.applied',
            targetType: 'organization',
            targetId: String(org._id),
            metadata: { applications: ids.length },
          },
          session,
        );
      });
      total += ids.length;
    }
    return total;
  }
}
