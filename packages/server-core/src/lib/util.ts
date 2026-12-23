import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import type { PageMeta } from '@talentflow/shared-types';

export const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');
export const randomKey = (bytes = 16): string => randomBytes(bytes).toString('hex');
export const hmac = (secret: string, value: string): string =>
  createHmac('sha256', secret).update(value).digest('base64url');
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const pageMeta = (page: number, pageSize: number, total: number): PageMeta => ({
  page,
  pageSize,
  total,
  totalPages: Math.max(1, Math.ceil(total / pageSize)),
});
export const oid = (id: string | mongoose.Types.ObjectId): mongoose.Types.ObjectId =>
  typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id;
export const iso = (d: Date): string => d.toISOString();
export const DAY = 86_400_000;

/** Run work atomically. The driver retries transient transaction errors, so callbacks must be re-runnable. */
export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await mongoose.connection.transaction(async (session) => {
    result = await work(session);
  });
  return result as T;
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
