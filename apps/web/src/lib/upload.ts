import type { FileAssetDto, FileKind, PresignedUpload } from '@talentflow/shared-types';
import { api, ApiError, authHeaders } from './api';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const ACCEPT = '.pdf,.docx';
/** Below this, one request through the API. Above it, the file goes straight to storage. */
export const DIRECT_THRESHOLD = 4 * 1024 * 1024;
export interface UploadResult {
  file: FileAssetDto;
  duplicate: boolean;
}

/** Quick checks for a faster answer. The server inspects the real content afterwards. */
export async function precheck(file: File): Promise<string | null> {
  if (file.size === 0) return 'This file is empty.';
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const text = String.fromCharCode(...head);
  if (!text.startsWith('%PDF-') && !text.startsWith('PK\u0003\u0004')) return 'Choose a PDF or DOCX file.';
  return null;
}
function xhr(
  method: string,
  url: string,
  body: XMLHttpRequestBodyInit,
  headers: Record<string, string>,
  onProgress: (p: number) => void,
  signal?: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    x.onload = () => {
      if (x.status < 300) return resolve(x.responseText);
      let message = 'The upload failed. Try again.';
      let code = 'UPLOAD_FAILED';
      try {
        ({ message, code } = (JSON.parse(x.responseText) as { error: { message: string; code: string } }).error);
      } catch {
        // Storage errors are not in our format. The default message covers them.
      }
      reject(new ApiError(x.status, code, message));
    };
    x.onerror = () => reject(new ApiError(0, 'OFFLINE', 'The connection dropped during the upload. Try again.'));
    x.onabort = () => reject(new ApiError(0, 'ABORTED', 'Upload cancelled.'));
    signal?.addEventListener('abort', () => x.abort());
    x.send(body);
  });
}
export async function uploadFile(
  file: File,
  kind: FileKind,
  onProgress: (p: number) => void,
  signal?: AbortSignal,
): Promise<UploadResult> {
  const problem = await precheck(file);
  if (problem) throw new ApiError(400, 'UNSUPPORTED_FILE', problem);
  if (file.size <= DIRECT_THRESHOLD) {
    const form = new FormData();
    form.set('kind', kind);
    form.set('file', file);
    const res = await xhr('POST', '/api/v1/files', form, await authHeaders(), onProgress, signal);
    return (JSON.parse(res) as { data: UploadResult }).data;
  }
  const mimeType = file.name.toLowerCase().endsWith('.docx') ? DOCX : PDF;
  const intent = await api.post<PresignedUpload>('/files/uploads', {
    kind,
    filename: file.name,
    mimeType,
    size: file.size,
  });
  await xhr(intent.upload.method, intent.upload.url, file, intent.upload.headers, onProgress, signal);
  return api.post<UploadResult>(`/files/uploads/${intent.file.id}/complete`);
}
