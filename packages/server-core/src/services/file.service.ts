import type { FileAssetDto, FileKind, PresignedUpload } from '@talentflow/shared-types';
import type { Deps } from '../deps';
import { BadRequestError, ConflictError, NotFoundError, PermanentJobError, isDuplicateKeyError } from '../lib/errors';
import { iso, oid, randomKey, sha256 } from '../lib/util';
import { ApplicationModel, FileAssetModel, ResumeModel, type FileAssetDoc } from '../models';
import { applicationScope, type Actor, type OrgActor } from '../policies';
import { applications } from '../repositories';
import { detectMime } from '../resume/document';
import type { SettingsService } from './settings.service';

export const toFileDto = (f: FileAssetDoc): FileAssetDto => ({
  id: String(f._id),
  kind: f.kind,
  filename: f.filename,
  mimeType: f.mimeType,
  size: f.size,
  status: f.status,
  statusReason: f.statusReason ?? undefined,
  createdAt: iso(f.createdAt),
});
const cleanKey = (id: string) => `files/${id}`;
const safeName = (name: string) =>
  (name.split(/[\\/]/).pop() ?? 'file').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(-150) || 'file';

export class FileService {
  constructor(
    private readonly d: Deps,
    private readonly settings: SettingsService,
  ) {}

  /** Small files that came through Multer. The buffer is already size-bounded by the middleware. */
  async uploadDirect(actor: Actor, kind: FileKind, file: { buffer: Buffer; originalname: string }) {
    const mimeType = this.assertSignature(file.buffer);
    const digest = sha256(file.buffer);
    const existing = await this.findDuplicate(actor.userId, kind, digest);
    if (existing) return { file: toFileDto(existing), duplicate: true };
    const storageKey = `quarantine/${actor.userId}/${randomKey()}`;
    await this.d.storage.put(storageKey, file.buffer, mimeType);
    try {
      const doc = await FileAssetModel.create({
        ownerId: oid(actor.userId),
        kind,
        filename: safeName(file.originalname),
        mimeType,
        size: file.buffer.length,
        sha256: digest,
        storageKey,
        status: 'quarantined',
      });
      await this.d.queue.enqueue('file.scan', { fileId: String(doc._id) });
      return { file: toFileDto(doc), duplicate: false };
    } catch (e) {
      await this.d.storage.delete(storageKey);
      if (!isDuplicateKeyError(e)) throw e;
      return { file: toFileDto((await this.findDuplicate(actor.userId, kind, digest))!), duplicate: true };
    }
  }

  /** Step 1 of a large upload: reserve a key and hand back a short-lived signed URL. */
  async createIntent(
    actor: Actor,
    input: { kind: FileKind; filename: string; mimeType: string; size: number },
  ): Promise<PresignedUpload> {
    const { maxUploadMb } = await this.settings.get();
    if (input.size > maxUploadMb * 1024 * 1024)
      throw new BadRequestError(`Files can be up to ${maxUploadMb} MB`, undefined, 'FILE_TOO_LARGE');
    const storageKey = `quarantine/${actor.userId}/${randomKey()}`;
    const doc = await FileAssetModel.create({
      ownerId: oid(actor.userId),
      kind: input.kind,
      filename: safeName(input.filename),
      mimeType: input.mimeType,
      size: input.size,
      storageKey,
      status: 'pending_upload',
    });
    const upload = await this.d.storage.presignUpload(storageKey, input.mimeType, input.size);
    return { file: toFileDto(doc), upload: { ...upload, method: 'PUT' } };
  }
  /** Step 2: the browser says it is done. Check what actually arrived. */
  async completeUpload(actor: Actor, id: string) {
    const doc = await this.owned(actor.userId, id);
    if (doc.status !== 'pending_upload') return { file: toFileDto(doc), duplicate: false };
    const size = await this.d.storage.size(doc.storageKey);
    if (size === null) throw new ConflictError('The upload has not arrived yet. Try again.', 'UPLOAD_INCOMPLETE');
    const reject = async (reason: string): Promise<never> => {
      await this.d.storage.delete(doc.storageKey);
      doc.set({ status: 'rejected', statusReason: reason });
      await doc.save();
      throw new BadRequestError(reason, undefined, 'FILE_REJECTED');
    };
    if (size !== doc.size) return reject('The uploaded file does not match its declared size');
    const bytes = await this.d.storage.get(doc.storageKey);
    if (detectMime(bytes) !== doc.mimeType) return reject('The file content does not match its type');
    const digest = sha256(bytes);
    const existing = await this.findDuplicate(actor.userId, doc.kind, digest);
    if (existing) {
      await this.d.storage.delete(doc.storageKey);
      await doc.deleteOne();
      return { file: toFileDto(existing), duplicate: true };
    }
    doc.set({ status: 'quarantined', sha256: digest });
    await doc.save();
    await this.d.queue.enqueue('file.scan', { fileId: id });
    return { file: toFileDto(doc), duplicate: false };
  }

  /** Queue handler. Safe to repeat: a crash after the move but before the save is detected and finished. */
  async scan(fileId: string): Promise<void> {
    const doc = await FileAssetModel.findById(fileId);
    if (!doc || doc.status !== 'quarantined') return;
    const target = cleanKey(fileId);
    const moved = doc.storageKey !== target && (await this.d.storage.size(doc.storageKey)) === null;
    if (moved && (await this.d.storage.size(target)) === null) {
      doc.set({ status: 'rejected', statusReason: 'The stored file is missing. Upload it again.' });
      await doc.save();
      throw new PermanentJobError('Quarantined object is missing');
    }
    const bytes = await this.d.storage.get(moved ? target : doc.storageKey);
    const result =
      sha256(bytes) === doc.sha256
        ? await this.d.scanner.scan(bytes)
        : { clean: false, reason: 'The file changed after upload' };
    if (result.clean) {
      if (!moved) await this.d.storage.move(doc.storageKey, target);
      doc.set({ status: 'clean', storageKey: target, scannedAt: new Date(), scanner: this.d.scanner.name });
    } else {
      await this.d.storage.delete(moved ? target : doc.storageKey);
      doc.set({ status: 'infected', statusReason: result.reason, scannedAt: new Date(), scanner: this.d.scanner.name });
    }
    await doc.save();
    this.d.realtime.toUsers([String(doc.ownerId)], { type: 'file.updated', fileId });
    const waiting = await ResumeModel.find({ fileId: doc._id, status: 'uploaded', deletedAt: null });
    for (const r of waiting) {
      if (result.clean) await this.d.queue.enqueue('resume.process', { resumeId: String(r._id) });
      else {
        r.set({ status: 'failed', statusReason: 'The file did not pass the security check' });
        await r.save();
        this.d.realtime.toUsers([String(r.userId)], { type: 'resume.updated', resumeId: String(r._id) });
      }
    }
  }

  async list(actor: Actor, kind?: FileKind): Promise<FileAssetDto[]> {
    const docs = await FileAssetModel.find({
      ownerId: oid(actor.userId),
      status: { $nin: ['deleted', 'pending_upload'] },
      ...(kind ? { kind } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(100);
    return docs.map(toFileDto);
  }
  async get(actor: Actor, id: string): Promise<FileAssetDto> {
    return toFileDto(await this.owned(actor.userId, id));
  }

  async ownerUrl(actor: Actor, id: string, disposition: 'inline' | 'attachment') {
    return this.sign(await this.owned(actor.userId, id), disposition);
  }
  /** Staff may open a file only through an application they can read that includes it. */
  async staffUrl(actor: OrgActor, id: string, disposition: 'inline' | 'attachment') {
    const linked = await applications.findOne(actor.organizationId, {
      ...applicationScope(actor),
      $or: [{ resumeFileId: oid(id) }, { supportingFileIds: oid(id) }],
    });
    const file = linked && (await FileAssetModel.findById(id));
    if (!file) throw new NotFoundError('File');
    return this.sign(file, disposition);
  }
  private async sign(file: FileAssetDoc, disposition: 'inline' | 'attachment') {
    if (file.status !== 'clean')
      throw new ConflictError('This file is not available until its security check passes', 'FILE_NOT_READY');
    // Browsers render PDF safely in a frame. Word files always download.
    const mode = file.mimeType === 'application/pdf' ? disposition : 'attachment';
    const url = await this.d.storage.presignDownload(file.storageKey, {
      filename: file.filename,
      mimeType: file.mimeType,
      disposition: mode,
    });
    return { url, expiresIn: this.d.env.DOWNLOAD_URL_TTL_SECONDS, filename: file.filename, mimeType: file.mimeType };
  }

  async delete(actor: Actor, id: string): Promise<void> {
    const doc = await this.owned(actor.userId, id);
    await this.assertUnused(doc);
    if (await ResumeModel.exists({ fileId: doc._id, deletedAt: null }))
      throw new ConflictError('Delete the resume that uses this file instead', 'FILE_IN_USE');
    await this.destroy(doc);
  }
  async assertUnused(doc: Pick<FileAssetDoc, '_id'>): Promise<void> {
    const inUse = await ApplicationModel.exists({
      $or: [{ resumeFileId: doc._id }, { supportingFileIds: doc._id }],
    }).setOptions({ crossTenant: 'own file usage' });
    if (inUse)
      throw new ConflictError(
        'This file is part of an application you sent, so the employer can still open it. Request account deletion to remove everything.',
        'FILE_IN_USE',
      );
  }
  async destroy(doc: FileAssetDoc): Promise<void> {
    await this.d.storage.delete(doc.storageKey);
    doc.set({ status: 'deleted', deletedAt: new Date(), sha256: null });
    await doc.save();
  }
  /** Ids from a client: must be the caller's own files and past the security check. */
  async assertOwnedClean(userId: string, ids: string[]): Promise<void> {
    const n = await FileAssetModel.countDocuments({
      _id: { $in: ids.map(oid) },
      ownerId: oid(userId),
      status: 'clean',
    });
    if (n !== new Set(ids).size) throw new BadRequestError('Some files are missing or still being checked');
  }
  async owned(userId: string, id: string): Promise<FileAssetDoc> {
    const doc = await FileAssetModel.findOne({ _id: oid(id), ownerId: oid(userId), status: { $ne: 'deleted' } });
    if (!doc) throw new NotFoundError('File');
    return doc;
  }
  private findDuplicate(userId: string, kind: FileKind, digest: string) {
    return FileAssetModel.findOne({
      ownerId: oid(userId),
      kind,
      sha256: digest,
      status: { $in: ['quarantined', 'clean'] },
    });
  }
  private assertSignature(buffer: Buffer): string {
    const mime = detectMime(buffer);
    if (!mime) throw new BadRequestError('Upload a PDF or DOCX file', undefined, 'UNSUPPORTED_FILE');
    return mime;
  }
}
