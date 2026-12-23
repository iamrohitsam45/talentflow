import type { FileAssetDto, FileKind } from '@talentflow/shared-types';
import { Badge, Button, Dialog, Progress, SkeletonRows, cn, toast, type BadgeTone } from '@talentflow/ui';
import { Download, Eye, FileText, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import { ACCEPT, uploadFile, type UploadResult } from '@/lib/upload';

const STATUS: Record<FileAssetDto['status'], { label: string; tone: BadgeTone }> = {
  pending_upload: { label: 'Uploading', tone: 'neutral' },
  quarantined: { label: 'Security check in progress', tone: 'warn' },
  clean: { label: 'Checked', tone: 'good' },
  infected: { label: 'Blocked by security check', tone: 'bad' },
  rejected: { label: 'Rejected', tone: 'bad' },
  deleted: { label: 'Deleted', tone: 'outline' },
};
export const FileStatusBadge = ({ status }: { status: FileAssetDto['status'] }) => (
  <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
);

export function FileDrop({
  kind,
  label,
  onUploaded,
}: {
  kind: FileKind;
  label: string;
  onUploaded: (r: UploadResult) => Promise<unknown> | void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const start = async (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setError('');
    setProgress(0);
    abort.current = new AbortController();
    try {
      const result = await uploadFile(f, kind, setProgress, abort.current.signal);
      if (result.duplicate) toast.info('You already uploaded this file, so the existing copy is used.');
      await onUploaded(result);
      setFile(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };
  const busy = progress !== null;
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!busy) void start(e.dataTransfer.files[0]);
      }}
      className={cn(
        'rounded-lg border border-dashed border-line-strong bg-surface p-6',
        over && 'border-brand bg-brand-soft',
      )}
    >
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label={label}
        onChange={(e) => void start(e.target.files?.[0])}
      />
      <div className="flex flex-wrap items-center gap-4">
        <Upload className="size-6 text-muted" aria-hidden />
        <div className="min-w-48 flex-1">
          <p className="font-semibold">{label}</p>
          <p className="text-sm text-muted">
            Drop a PDF or DOCX here, or choose one. Every file is security-checked before anyone can open it.
          </p>
        </div>
        {busy ? (
          <Button variant="secondary" onClick={() => abort.current?.abort()}>
            Cancel
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => input.current?.click()}>
            Choose file
          </Button>
        )}
      </div>
      <div aria-live="polite">
        {busy && file && (
          <div className="mt-4 grid gap-1.5 text-sm">
            <span>
              {file.name}, {formatBytes(file.size)}: {progress}%
            </span>
            <Progress value={progress} label={`Uploading ${file.name}`} />
          </div>
        )}
        {error && (
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm font-semibold text-bad">
            {error}
            {file && (
              <Button variant="secondary" size="sm" onClick={() => void start(file)}>
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type Link = { url: string; filename: string };
/** Links last about two minutes, so one is requested only when a person opens the file. */
export function FileActions({ file, staff = false }: { file: FileAssetDto; staff?: boolean }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<Link | null>(null);
  const fetchLink = (disposition: 'inline' | 'attachment') =>
    api.get<Link>(`/files/${file.id}/${staff ? 'staff-url' : 'url'}?disposition=${disposition}`);
  const ready = file.status === 'clean';
  const preview = async () => {
    setLink(null);
    setOpen(true);
    try {
      setLink(await fetchLink('inline'));
    } catch (e) {
      setOpen(false);
      toast.error(errorMessage(e));
    }
  };
  const download = async () => {
    try {
      window.location.assign((await fetchLink('attachment')).url);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <>
      {file.mimeType === 'application/pdf' && (
        <Button variant="secondary" size="sm" disabled={!ready} onClick={() => void preview()}>
          <Eye aria-hidden /> Preview
        </Button>
      )}
      <Button variant="secondary" size="sm" disabled={!ready} onClick={() => void download()}>
        <Download aria-hidden /> Download
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={file.filename} size="lg">
        {link ? (
          <iframe
            title={`Preview of ${file.filename}`}
            src={link.url}
            className="h-[70dvh] w-full rounded border border-line bg-white"
          />
        ) : (
          <SkeletonRows />
        )}
      </Dialog>
    </>
  );
}
export const FileLine = ({ file, staff }: { file: FileAssetDto; staff?: boolean }) => (
  <div className="flex flex-wrap items-center gap-3">
    <FileText className="size-5 text-muted" aria-hidden />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-semibold">{file.filename}</span>
      <span className="text-xs text-muted">{formatBytes(file.size)}</span>
    </span>
    <FileStatusBadge status={file.status} />
    <FileActions file={file} staff={staff} />
  </div>
);
