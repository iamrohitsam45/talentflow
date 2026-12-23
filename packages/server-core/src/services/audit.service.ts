import type { AuditLogDto, PageMeta } from '@talentflow/shared-types';
import type { ClientSession } from 'mongoose';
import { escapeRegex, iso, oid, pageMeta } from '../lib/util';
import { AuditLogModel } from '../models';
import type { Actor } from '../policies';

export interface AuditEntry {
  organizationId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  /** Ids, states and counts only. Never resume text, notes or contact details. */
  metadata?: Record<string, unknown>;
}
export class AuditService {
  async record(actor: Pick<Actor, 'userId' | 'name' | 'requestId'> | null, entry: AuditEntry, session?: ClientSession) {
    await AuditLogModel.create(
      [
        {
          organizationId: entry.organizationId ? oid(entry.organizationId) : null,
          actorId: actor ? oid(actor.userId) : null,
          actorName: actor?.name ?? 'System',
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          metadata: entry.metadata ?? {},
          requestId: actor?.requestId,
        },
      ],
      { session },
    );
  }
  /** `null` lists platform-level events. An organization's own events stay with that organization. */
  async list(
    organizationId: string | null,
    q: { page: number; pageSize: number; action?: string },
  ): Promise<{ items: AuditLogDto[]; meta: PageMeta }> {
    const filter = {
      organizationId: organizationId ? oid(organizationId) : null,
      ...(q.action ? { action: new RegExp(`^${escapeRegex(q.action)}`) } : {}),
    };
    const [docs, total] = await Promise.all([
      AuditLogModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .lean(),
      AuditLogModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => ({
        id: String(d._id),
        action: d.action,
        actor: d.actorName,
        targetType: d.targetType,
        targetId: d.targetId,
        metadata: (d.metadata ?? {}) as Record<string, unknown>,
        createdAt: iso(d.createdAt),
      })),
      meta: pageMeta(q.page, q.pageSize, total),
    };
  }
}
