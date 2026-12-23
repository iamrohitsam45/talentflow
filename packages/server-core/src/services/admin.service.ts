import type { PlatformSettings } from '@talentflow/validation';
import mongoose from 'mongoose';
import type { Deps } from '../deps';
import { BadRequestError, ForbiddenError, NotFoundError } from '../lib/errors';
import { DAY, escapeRegex, iso, oid, pageMeta, withTimeout } from '../lib/util';
import {
  AIUsageModel,
  ApplicationModel,
  FileAssetModel,
  HeartbeatModel,
  JobModel,
  MembershipModel,
  NotificationModel,
  OrganizationModel,
  UserModel,
  WebhookEventModel,
} from '../models';
import type { Actor } from '../policies';
import type { AuditService } from './audit.service';
import type { SettingsService } from './settings.service';

const counts = { crossTenant: 'platform totals, no record contents' };
const assertAdmin = (a: Actor) => {
  if (!a.isPlatformAdmin) throw new ForbiddenError();
};
type Page = { page: number; pageSize: number; q?: string };

/** Platform administrators manage accounts and see totals. They cannot read candidates or applications. */
export class AdminService {
  constructor(
    private readonly d: Deps,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async overview(actor: Actor) {
    assertAdmin(actor);
    const since = new Date(Date.now() - 30 * DAY);
    const [organizations, suspended, users, publishedJobs, totalApplications, storage, ai, byDay] = await Promise.all([
      OrganizationModel.countDocuments(),
      OrganizationModel.countDocuments({ status: 'suspended' }),
      UserModel.countDocuments({ status: 'active' }),
      JobModel.countDocuments({ status: 'published' }, counts),
      ApplicationModel.countDocuments({}, counts),
      FileAssetModel.aggregate<{ bytes: number; files: number }>([
        { $match: { status: 'clean' } },
        { $group: { _id: null, bytes: { $sum: '$size' }, files: { $sum: 1 } } },
      ]),
      AIUsageModel.aggregate<{
        _id: string;
        calls: number;
        failures: number;
        inputTokens: number;
        outputTokens: number;
        ms: number;
      }>([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: '$operation',
            calls: { $sum: 1 },
            failures: { $sum: { $cond: ['$success', 0, 1] } },
            inputTokens: { $sum: '$inputTokens' },
            outputTokens: { $sum: '$outputTokens' },
            ms: { $avg: '$latencyMs' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      AIUsageModel.aggregate<{ _id: string; calls: number }>([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, calls: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);
    return {
      organizations,
      suspendedOrganizations: suspended,
      users,
      publishedJobs,
      applications: totalApplications,
      storage: { bytes: storage[0]?.bytes ?? 0, files: storage[0]?.files ?? 0 },
      ai: {
        provider: this.d.ai.name,
        model: this.d.ai.model,
        operations: ai.map((a) => ({
          operation: a._id,
          calls: a.calls,
          failures: a.failures,
          inputTokens: a.inputTokens,
          outputTokens: a.outputTokens,
          averageMs: Math.round(a.ms),
        })),
        callsByDay: byDay.map((d) => ({ date: d._id, calls: d.calls })),
      },
    };
  }
  async organizations(actor: Actor, q: Page) {
    assertAdmin(actor);
    const filter = q.q ? { name: new RegExp(escapeRegex(q.q), 'i') } : {};
    const [docs, total] = await Promise.all([
      OrganizationModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .lean(),
      OrganizationModel.countDocuments(filter),
    ]);
    const ids = docs.map((o) => o._id);
    const group = [
      { $match: { organizationId: { $in: ids } } },
      { $group: { _id: '$organizationId', n: { $sum: 1 } } },
    ];
    const [members, jobs, apps] = await Promise.all([
      MembershipModel.aggregate<{ _id: unknown; n: number }>([
        { $match: { organizationId: { $in: ids }, status: 'active' } },
        { $group: { _id: '$organizationId', n: { $sum: 1 } } },
      ]),
      JobModel.aggregate<{ _id: unknown; n: number }>(group),
      ApplicationModel.aggregate<{ _id: unknown; n: number }>(group),
    ]);
    const n = (list: { _id: unknown; n: number }[], id: unknown) =>
      list.find((x) => String(x._id) === String(id))?.n ?? 0;
    return {
      items: docs.map((o) => ({
        id: String(o._id),
        name: o.name,
        slug: o.slug,
        status: o.status,
        createdAt: iso(o.createdAt),
        members: n(members, o._id),
        jobs: n(jobs, o._id),
        applications: n(apps, o._id),
      })),
      meta: pageMeta(q.page, q.pageSize, total),
    };
  }
  async setOrganizationStatus(actor: Actor, id: string, status: 'active' | 'suspended', reason: string) {
    assertAdmin(actor);
    const org = await OrganizationModel.findByIdAndUpdate(id, { $set: { status } });
    if (!org) throw new NotFoundError('Organization');
    await this.d.cache.increment('jobs-version');
    // Recorded at platform level and in the organization's own log, so its admins can see it too.
    for (const organizationId of [null, id])
      await this.audit.record(actor, {
        organizationId,
        action: `organization.${status}`,
        targetType: 'organization',
        targetId: id,
        metadata: { reason },
      });
  }
  async users(actor: Actor, q: Page) {
    assertAdmin(actor);
    const re = q.q ? new RegExp(escapeRegex(q.q), 'i') : null;
    const filter = { status: { $ne: 'deleted' as const }, ...(re ? { $or: [{ name: re }, { email: re }] } : {}) };
    const [docs, total] = await Promise.all([
      UserModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .lean(),
      UserModel.countDocuments(filter),
    ]);
    const memberships = await MembershipModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { userId: { $in: docs.map((u) => u._id) }, status: 'active' } },
      { $group: { _id: '$userId', n: { $sum: 1 } } },
    ]).option({ crossTenant: 'platform totals' } as never);
    return {
      items: docs.map((u) => ({
        id: String(u._id),
        name: u.name,
        email: u.email,
        status: u.status,
        platformRole: u.platformRole ?? null,
        createdAt: iso(u.createdAt),
        organizations: memberships.find((m) => String(m._id) === String(u._id))?.n ?? 0,
      })),
      meta: pageMeta(q.page, q.pageSize, total),
    };
  }
  async setUserStatus(actor: Actor, id: string, status: 'active' | 'suspended', reason: string) {
    assertAdmin(actor);
    if (id === actor.userId) throw new BadRequestError('You cannot suspend your own account');
    const user = await UserModel.findOneAndUpdate({ _id: oid(id), status: { $ne: 'deleted' } }, { $set: { status } });
    if (!user) throw new NotFoundError('User');
    await this.audit.record(actor, {
      action: `user.${status}`,
      targetType: 'user',
      targetId: id,
      metadata: { reason },
    });
  }
  async updateSettings(actor: Actor, value: PlatformSettings) {
    assertAdmin(actor);
    const before = await this.settings.get();
    const saved = await this.settings.update(value);
    const changed = Object.fromEntries(
      Object.entries(value)
        .filter(([k, v]) => before[k as keyof PlatformSettings] !== v)
        .map(([k, v]) => [k, { from: before[k as keyof PlatformSettings], to: v }]),
    );
    await this.audit.record(actor, {
      action: 'platform.settings_updated',
      targetType: 'platform',
      targetId: 'settings',
      metadata: changed,
    });
    return saved;
  }

  /** Every figure is measured when the page asks for it. */
  async health(actor: Actor) {
    assertAdmin(actor);
    const probe = async (name: string, detail: string, check: () => Promise<unknown>) => {
      const started = performance.now();
      try {
        await withTimeout(check(), 3000, name);
        return { name, detail, ok: true, latencyMs: Math.round(performance.now() - started) };
      } catch (e) {
        this.d.logger.warn({ service: name, reason: (e as Error).message }, 'health probe failed');
        return { name, detail, ok: false, latencyMs: null };
      }
    };
    const [services, queue, heartbeat, email, webhooks, quarantined] = await Promise.all([
      Promise.all([
        probe('Database', 'MongoDB', () => mongoose.connection.db!.admin().ping()),
        probe('Cache', this.d.env.REDIS_URL ? 'Redis' : 'In memory', () => this.d.cache.set('health', 1, 5)),
        probe('File storage', this.d.storage.name, () => this.d.storage.healthy()),
        probe('Queue', this.d.queue.name, () => this.d.queue.stats()),
      ]),
      this.d.queue.stats().catch(() => ({}) as Record<string, number>),
      HeartbeatModel.findOne({ service: 'worker' }).lean(),
      NotificationModel.aggregate<{ _id: string; n: number }>([
        { $match: { 'email.status': { $in: ['pending', 'sending', 'failed'] } } },
        { $group: { _id: '$email.status', n: { $sum: 1 } } },
      ]),
      WebhookEventModel.countDocuments({ status: 'failed' }),
      FileAssetModel.countDocuments({ status: 'quarantined' }),
    ]);
    const workerOk = Boolean(heartbeat && Date.now() - heartbeat.at.getTime() < 3 * 60_000);
    const emails = (s: string) => email.find((e) => e._id === s)?.n ?? 0;
    return {
      checkedAt: new Date().toISOString(),
      services: [
        ...services,
        {
          name: 'Background worker',
          detail: heartbeat ? `Last seen ${iso(heartbeat.at)}` : 'Never seen',
          ok: workerOk,
          latencyMs: null,
        },
      ],
      queue,
      backlog: {
        emailsPending: emails('pending') + emails('sending'),
        emailsFailed: emails('failed'),
        webhooksFailed: webhooks,
        filesInQuarantine: quarantined,
      },
      adapters: {
        auth: this.d.identity.name,
        storage: this.d.storage.name,
        email: this.d.email.name,
        scanner: this.d.scanner.name,
        ai: this.d.ai.name,
        queue: this.d.queue.name,
      },
    };
  }
}
