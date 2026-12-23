import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../config/env';
import { hmac, safeEqual } from '../../lib/util';

export interface SignedUpload {
  url: string;
  headers: Record<string, string>;
  expiresIn: number;
}
export interface DownloadOptions {
  filename: string;
  mimeType: string;
  disposition: 'inline' | 'attachment';
}
/** Private object storage. Callers must authorize before asking for any URL. */
export interface StorageAdapter {
  readonly name: string;
  put(key: string, body: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  size(key: string): Promise<number | null>;
  move(from: string, to: string): Promise<void>;
  delete(key: string): Promise<void>;
  presignUpload(key: string, mimeType: string, size: number): Promise<SignedUpload>;
  presignDownload(key: string, options: DownloadOptions): Promise<string>;
  healthy(): Promise<boolean>;
}
const UPLOAD_TTL = 600;
/** Strip anything that could break out of the header, and keep a UTF-8 version for real names. */
export const contentDisposition = (type: string, filename: string): string =>
  `${type}; filename="${filename.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;

export class S3Storage implements StorageAdapter {
  readonly name = 's3';
  private readonly client: S3Client;
  constructor(
    region: string,
    private readonly bucket: string,
    private readonly downloadTtl: number,
    private readonly kmsKeyId?: string,
  ) {
    // Credentials come from the ECS task role. Nothing here ever reaches a browser except signed URLs.
    this.client = new S3Client({ region, requestChecksumCalculation: 'WHEN_REQUIRED' });
  }
  private get sse() {
    return this.kmsKeyId
      ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: this.kmsKeyId }
      : { ServerSideEncryption: 'AES256' as const };
  }
  async put(Key: string, Body: Buffer, ContentType: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key, Body, ContentType, ...this.sse }));
  }
  async get(Key: string) {
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key }));
    if (!out.Body) throw new Error('Object has no body');
    return Buffer.from(await out.Body.transformToByteArray());
  }
  async size(Key: string) {
    try {
      return (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key }))).ContentLength ?? 0;
    } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }
  async move(from: string, to: string) {
    await this.client.send(
      new CopyObjectCommand({ Bucket: this.bucket, CopySource: `${this.bucket}/${from}`, Key: to, ...this.sse }),
    );
    await this.delete(from);
  }
  async delete(Key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key }));
  }
  async presignUpload(Key: string, ContentType: string, ContentLength: number) {
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key, ContentType, ContentLength }),
      { expiresIn: UPLOAD_TTL, signableHeaders: new Set(['content-type', 'content-length', 'host']) },
    );
    return { url, headers: { 'Content-Type': ContentType }, expiresIn: UPLOAD_TTL };
  }
  presignDownload(Key: string, o: DownloadOptions) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key,
        ResponseContentType: o.mimeType,
        ResponseContentDisposition: contentDisposition(o.disposition, o.filename),
        ResponseCacheControl: 'private, no-store',
      }),
      { expiresIn: this.downloadTtl },
    );
  }
  async healthy() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return true;
  }
}

/** The API and worker start in different folders but must share one local store. */
function projectRoot(from = process.cwd()): string {
  if (existsSync(path.join(from, 'package-lock.json'))) return from;
  const up = path.dirname(from);
  return up === from ? process.cwd() : projectRoot(up);
}

export type LocalToken =
  | { op: 'put'; key: string; mimeType: string; size: number; exp: number }
  | ({ op: 'get'; key: string; exp: number } & DownloadOptions);

/** Filesystem storage for development. It signs URLs the same way S3 does, so the client flow is identical. */
export class LocalStorage implements StorageAdapter {
  readonly name = 'local';
  private readonly root: string;
  constructor(
    dir: string,
    private readonly secret: string,
    private readonly publicUrl: string,
    private readonly downloadTtl: number,
  ) {
    this.root = path.resolve(projectRoot(), dir);
  }
  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }
  async put(key: string, body: Buffer) {
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }
  get(key: string) {
    return readFile(this.resolve(key));
  }
  async size(key: string) {
    return stat(this.resolve(key)).then(
      (s) => s.size,
      () => null,
    );
  }
  async move(from: string, to: string) {
    const target = this.resolve(to);
    await mkdir(path.dirname(target), { recursive: true });
    await rename(this.resolve(from), target);
  }
  async delete(key: string) {
    await rm(this.resolve(key), { force: true });
  }
  private sign(token: LocalToken): string {
    const payload = Buffer.from(JSON.stringify(token)).toString('base64url');
    return `${this.publicUrl}/api/v1/files/local/${payload}.${hmac(this.secret, payload)}`;
  }
  verify(token: string, op: LocalToken['op']): LocalToken | null {
    const [payload = '', signature = ''] = token.split('.');
    if (!safeEqual(hmac(this.secret, payload), signature)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString()) as LocalToken;
    return parsed.op === op && parsed.exp > Date.now() ? parsed : null;
  }
  async presignUpload(key: string, mimeType: string, size: number) {
    const url = this.sign({ op: 'put', key, mimeType, size, exp: Date.now() + UPLOAD_TTL * 1000 });
    return { url, headers: { 'Content-Type': mimeType }, expiresIn: UPLOAD_TTL };
  }
  async presignDownload(key: string, o: DownloadOptions) {
    return this.sign({ op: 'get', key, exp: Date.now() + this.downloadTtl * 1000, ...o });
  }
  async healthy() {
    await mkdir(this.root, { recursive: true });
    return true;
  }
}

export const createStorage = (env: Env): StorageAdapter =>
  env.STORAGE_DRIVER === 's3'
    ? new S3Storage(env.AWS_REGION, env.S3_BUCKET!, env.DOWNLOAD_URL_TTL_SECONDS, env.S3_KMS_KEY_ID)
    : new LocalStorage(env.LOCAL_STORAGE_DIR, env.SIGNING_SECRET, env.API_PUBLIC_URL, env.DOWNLOAD_URL_TTL_SECONDS);
