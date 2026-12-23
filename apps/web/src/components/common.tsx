import { STAGE_LABELS, type Stage, type TimelineEntry } from '@talentflow/shared-types';
import { Badge, Button, EmptyState, ErrorState, SkeletonRows, cn } from '@talentflow/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import DOMPurify from 'dompurify';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { STAGE_TONES } from '@/app/store';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

export const Logo = ({ className }: { className?: string }) => (
  <span className={cn('inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight', className)}>
    <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
      <rect width="32" height="32" rx="6" fill="#7A2148" />
      <rect x="7" y="8" width="18" height="4" fill="#fff" />
      <rect x="13" y="14" width="12" height="4" fill="#F6EE8B" />
      <rect x="7" y="20" width="12" height="4" fill="#fff" />
    </svg>
    TalentFlow AI
  </span>
);

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | TalentFlow AI`;
  }, [title]);
}
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  useTitle(title);
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold sm:text-[28px]">{title}</h1>
        {description && <div className="mt-1 max-w-prose text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export const StageBadge = ({ stage }: { stage: Stage }) => (
  <Badge tone={STAGE_TONES[stage]}>{STAGE_LABELS[stage]}</Badge>
);

/** Loading, error and empty handling in one place, so no page forgets one of them. */
export function QueryView<T>({
  query,
  children,
  empty,
  rows,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
  empty?: { when: (d: T) => boolean; title: string; body?: ReactNode; action?: ReactNode };
  rows?: number;
}) {
  if (query.isPending) return <SkeletonRows rows={rows} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (empty?.when(query.data))
    return (
      <EmptyState title={empty.title} action={empty.action}>
        {empty.body}
      </EmptyState>
    );
  return <>{children(query.data)}</>;
}

/** The API sanitizes job text when it is saved. This is a second check at the point of use. */
export function SafeHtml({ html }: { html: string }) {
  const clean = useMemo(() => DOMPurify.sanitize(html, { USE_PROFILES: { html: true } }), [html]);
  return <div className="prose-job" dangerouslySetInnerHTML={{ __html: clean }} />;
}

export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  return (
    <ol className="relative ml-1.5 border-l border-line-strong">
      {entries.map((e, i) => (
        <li key={e.id} className="relative pb-5 pl-6 last:pb-0">
          <span
            aria-hidden
            className={cn(
              'absolute top-1.5 -left-[6.5px] size-3 rounded-full border-2 border-line-strong bg-surface',
              i === 0 && 'border-brand bg-brand',
            )}
          />
          <p className="text-sm font-semibold">{e.title}</p>
          {e.body && <p className="mt-0.5 max-w-prose text-sm whitespace-pre-line">{e.body}</p>}
          <p className="mt-0.5 text-xs text-muted">
            <time dateTime={e.at}>{formatDateTime(e.at)}</time>
            {e.actor && `, ${e.actor}`}
          </p>
        </li>
      ))}
    </ol>
  );
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Always open beside results on wide screens. On phones it folds, so results come first. */
export function FilterPanel({ label, active, children }: { label: string; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button variant="secondary" className="w-full lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide filters' : active ? 'Change filters' : 'Show filters'}
      </Button>
      <form
        role="search"
        aria-label={label}
        className={cn('grid gap-5 max-lg:mt-4', !open && 'max-lg:hidden')}
        onSubmit={(e) => e.preventDefault()}
      >
        {children}
      </form>
    </div>
  );
}

export const Stat = ({ label, value, note }: { label: string; value: ReactNode; note?: string }) => (
  <div className="px-5 py-4">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className="mt-1 font-display text-3xl font-bold tracking-tight">{value}</dd>
    {note && <dd className="mt-0.5 text-xs text-muted">{note}</dd>}
  </div>
);
/** One ruled strip instead of a row of floating cards. */
export const StatStrip = ({ children }: { children: ReactNode }) => (
  <dl className="grid grid-cols-2 divide-line overflow-hidden rounded-lg border border-line bg-surface lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none lg:divide-x max-lg:[&>*]:border-line max-lg:[&>*:nth-child(n+3)]:border-t">
    {children}
  </dl>
);
