import { createAiProvider } from './adapters/ai/providers';
import { MemoryCache, RedisCache } from './adapters/cache';
import { createEmail } from './adapters/email';
import { createIdentity } from './adapters/identity';
import { BullQueue, createRedis, MemoryQueue, SqsQueue, type JobHandlers } from './adapters/queue';
import type { RealtimePublisher } from './adapters/realtime';
import { createScanner } from './adapters/scanner';
import { createStorage } from './adapters/storage';
import type { Env } from './config/env';
import type { Deps } from './deps';
import type { Logger } from './lib/logger';
import { AdminService } from './services/admin.service';
import { AiService } from './services/ai.service';
import { AnalysisService } from './services/analysis.service';
import { AnalyticsService } from './services/analytics.service';
import { ApplicationService } from './services/application.service';
import { AuditService } from './services/audit.service';
import { FileService } from './services/file.service';
import { InterviewService } from './services/interview.service';
import { JobService } from './services/job.service';
import { MaintenanceService } from './services/maintenance.service';
import { NotificationService } from './services/notification.service';
import { OrganizationService } from './services/organization.service';
import { ResumeService } from './services/resume.service';
import { SettingsService } from './services/settings.service';
import { UserService } from './services/user.service';
import { WebhookService } from './services/webhook.service';

/** Manual wiring. Reading this file shows the whole dependency graph, with no container library. */
export function createServices(d: Deps) {
  const audit = new AuditService();
  const settings = new SettingsService(d);
  const notifications = new NotificationService(d);
  const users = new UserService(d, audit);
  const organizations = new OrganizationService(d, audit, notifications, settings);
  const ai = new AiService(d, settings);
  const jobs = new JobService(d, audit, organizations, ai);
  const files = new FileService(d, settings);
  const resumes = new ResumeService(d, files, ai, notifications);
  const analysis = new AnalysisService(d, audit, jobs, resumes, ai, notifications);
  const applications = new ApplicationService(d, audit, files, resumes, analysis, notifications);
  const interviews = new InterviewService(d, audit, organizations, applications, notifications);
  return {
    audit,
    settings,
    notifications,
    users,
    organizations,
    ai,
    jobs,
    files,
    resumes,
    analysis,
    applications,
    interviews,
    analytics: new AnalyticsService(audit),
    admin: new AdminService(d, audit, settings),
    webhooks: new WebhookService(d, users, organizations),
    maintenance: new MaintenanceService(d, audit, users, interviews, notifications),
  };
}
export type Services = ReturnType<typeof createServices>;

export const createJobHandlers = (s: Services): JobHandlers => ({
  'file.scan': ({ fileId }) => s.files.scan(fileId),
  'resume.process': ({ resumeId }) => s.resumes.process(resumeId),
  'analysis.run': ({ analysisId }) => s.analysis.run(analysisId),
  'email.send': ({ notificationId }) => s.notifications.sendEmail(notificationId),
});

/** Build real adapters from configuration. */
export function createDeps(env: Env, logger: Logger, realtime: RealtimePublisher) {
  const redis = env.REDIS_URL ? createRedis(env.REDIS_URL, logger, 'cache and queue') : null;
  const deps: Deps = {
    env,
    logger,
    realtime,
    storage: createStorage(env),
    email: createEmail(env, logger),
    queue:
      env.QUEUE_DRIVER === 'sqs'
        ? new SqsQueue(env.AWS_REGION, env.SQS_QUEUE_URL!)
        : env.QUEUE_DRIVER === 'bullmq'
          ? new BullQueue(redis!, logger)
          : new MemoryQueue(),
    cache: redis ? new RedisCache(redis) : new MemoryCache(),
    scanner: createScanner(env),
    ai: createAiProvider(env),
    identity: createIdentity(env),
  };
  return { deps, redis };
}
