import {
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  type NotificationDto,
  type NotificationPreferences,
  type PageMeta,
} from '@talentflow/shared-types';
import type { ClientSession } from 'mongoose';
import type { Deps } from '../deps';
import { NotFoundError } from '../lib/errors';
import { escapeHtml } from '../lib/html';
import { iso, oid, pageMeta } from '../lib/util';
import { NotificationModel, UserModel } from '../models';

export interface NotificationInput {
  userId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  link?: string;
  /** Identifies the event for this person. A repeated job or request cannot notify twice. */
  dedupeKey: string;
  organizationId?: string | null;
  ics?: string;
}
export const resolvePreferences = (stored: unknown): NotificationPreferences =>
  Object.fromEntries(
    NOTIFICATION_CATEGORIES.map((c) => [
      c,
      { inApp: true, email: true, ...((stored ?? {}) as Partial<NotificationPreferences>)[c] },
    ]),
  ) as NotificationPreferences;
const MAX_EMAIL_ATTEMPTS = 5;
const CLAIM_MS = 5 * 60_000;

export class NotificationService {
  constructor(private readonly d: Deps) {}

  /**
   * Write notifications, inside the caller's transaction when given one. Call `dispatch` with the
   * result after commit. If the process dies in between, `requeueStale` picks the emails up.
   */
  async create(inputs: NotificationInput[], session?: ClientSession): Promise<string[]> {
    if (!inputs.length) return [];
    const users = await UserModel.find({ _id: { $in: inputs.map((i) => oid(i.userId)) }, status: 'active' })
      .select('notificationPreferences')
      .session(session ?? null)
      .lean();
    const preferences = new Map(users.map((u) => [String(u._id), resolvePreferences(u.notificationPreferences)]));
    const now = new Date();
    const ops = inputs.flatMap((i) => {
      const pref = preferences.get(i.userId)?.[i.category];
      if (!pref || (!pref.inApp && !pref.email)) return [];
      return [
        {
          updateOne: {
            filter: { dedupeKey: i.dedupeKey },
            update: {
              $setOnInsert: {
                userId: oid(i.userId),
                organizationId: i.organizationId ? oid(i.organizationId) : null,
                category: i.category,
                title: i.title,
                body: i.body,
                link: i.link,
                inApp: pref.inApp,
                readAt: null,
                email: {
                  status: pref.email ? ('pending' as const) : ('none' as const),
                  attempts: 0,
                  sentAt: null,
                  claimedAt: null,
                  ics: i.ics ?? null,
                },
                createdAt: now,
                updatedAt: now,
              },
            },
            upsert: true,
            timestamps: false,
          },
        },
      ];
    });
    if (!ops.length) return [];
    const result = await NotificationModel.bulkWrite(ops, { session });
    return Object.values(result.upsertedIds).map(String);
  }

  async dispatch(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const docs = await NotificationModel.find({ _id: { $in: ids.map(oid) } })
      .select('userId inApp email.status')
      .lean();
    for (const n of docs) {
      if (n.inApp) this.d.realtime.toUsers([String(n.userId)], { type: 'notification', id: String(n._id) });
      if (n.email?.status === 'pending') await this.d.queue.enqueue('email.send', { notificationId: String(n._id) });
    }
  }
  async notify(inputs: NotificationInput[]): Promise<void> {
    await this.dispatch(await this.create(inputs));
  }

  /** Queue handler. The atomic claim lets only one worker send a given email at a time. */
  async sendEmail(notificationId: string): Promise<void> {
    const stale = new Date(Date.now() - CLAIM_MS);
    const n = await NotificationModel.findOneAndUpdate(
      {
        _id: oid(notificationId),
        $or: [{ 'email.status': 'pending' }, { 'email.status': 'sending', 'email.claimedAt': { $lt: stale } }],
      },
      { $set: { 'email.status': 'sending', 'email.claimedAt': new Date() }, $inc: { 'email.attempts': 1 } },
      { returnDocument: 'after' },
    );
    if (!n?.email) return;
    const user = await UserModel.findById(n.userId).select('email status').lean();
    if (!user || user.status !== 'active') {
      await NotificationModel.updateOne({ _id: n._id }, { $set: { 'email.status': 'none' } });
      return;
    }
    const url = n.link ? new URL(n.link, this.d.env.WEB_ORIGIN).toString() : this.d.env.WEB_ORIGIN;
    try {
      await this.d.email.send({
        to: user.email,
        subject: n.title,
        text: `${n.body}\n\nOpen TalentFlow AI: ${url}\n\nChange which emails you get in your account settings.`,
        html: `<div style="font-family:sans-serif;max-width:560px;color:#221a20"><h2 style="font-size:18px">${escapeHtml(n.title)}</h2><p style="white-space:pre-line">${escapeHtml(n.body)}</p><p><a href="${escapeHtml(url)}" style="color:#7a2148">Open TalentFlow AI</a></p><p style="color:#6b6168;font-size:12px">Change which emails you get in your account settings.</p></div>`,
        attachments: n.email.ics
          ? [{ filename: 'interview.ics', contentType: 'text/calendar', content: n.email.ics }]
          : undefined,
      });
    } catch (e) {
      const final = n.email.attempts >= MAX_EMAIL_ATTEMPTS;
      await NotificationModel.updateOne({ _id: n._id }, { $set: { 'email.status': final ? 'failed' : 'pending' } });
      throw e;
    }
    await NotificationModel.updateOne({ _id: n._id }, { $set: { 'email.status': 'sent', 'email.sentAt': new Date() } });
  }
  async requeueStale(olderThanMs = CLAIM_MS): Promise<number> {
    const docs = await NotificationModel.find({
      'email.status': { $in: ['pending', 'sending'] },
      updatedAt: { $lt: new Date(Date.now() - olderThanMs) },
    })
      .select('_id')
      .limit(200)
      .lean();
    for (const n of docs) await this.d.queue.enqueue('email.send', { notificationId: String(n._id) });
    return docs.length;
  }

  async list(userId: string, q: { page: number; pageSize: number; unread?: boolean }) {
    const filter = { userId: oid(userId), inApp: true, ...(q.unread ? { readAt: null } : {}) };
    const [docs, total] = await Promise.all([
      NotificationModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .lean(),
      NotificationModel.countDocuments(filter),
    ]);
    const items: NotificationDto[] = docs.map((n) => ({
      id: String(n._id),
      category: n.category,
      title: n.title,
      body: n.body,
      link: n.link ?? undefined,
      readAt: n.readAt ? iso(n.readAt) : null,
      createdAt: iso(n.createdAt),
    }));
    return { items, meta: pageMeta(q.page, q.pageSize, total) satisfies PageMeta };
  }
  async unreadCount(userId: string) {
    return { count: await NotificationModel.countDocuments({ userId: oid(userId), inApp: true, readAt: null }) };
  }
  async markRead(userId: string, id: string) {
    const r = await NotificationModel.updateOne(
      { _id: oid(id), userId: oid(userId) },
      [{ $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] } } }],
      { updatePipeline: true },
    );
    if (!r.matchedCount) throw new NotFoundError('Notification');
  }
  async markAllRead(userId: string) {
    const r = await NotificationModel.updateMany(
      { userId: oid(userId), readAt: null },
      { $set: { readAt: new Date() } },
    );
    return { updated: r.modifiedCount };
  }
  async getPreferences(userId: string) {
    const u = await UserModel.findById(userId).select('notificationPreferences').lean();
    return resolvePreferences(u?.notificationPreferences);
  }
  async setPreferences(userId: string, value: NotificationPreferences) {
    await UserModel.updateOne({ _id: oid(userId) }, { $set: { notificationPreferences: value } });
    return value;
  }
}
