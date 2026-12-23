import {
  ACTIVE_STAGES,
  AVAILABILITIES,
  AVAILABILITY_LABELS,
  INTERVIEW_TYPE_LABELS,
  JOB_STATUSES,
  STAGES,
  STAGE_LABELS,
  type AnalyticsDto,
  type ApplicationCard,
  type InterviewDto,
  type JobDto,
  type JobStatus,
} from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Pagination,
  Select,
  SkeletonRows,
  Table,
  TagInput,
  Td,
  Th,
  cn,
  toast,
  type BadgeTone,
} from '@talentflow/ui';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Copy, Ellipsis, ExternalLink, Pencil, SquareKanban } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { setFilters, useAppDispatch } from '@/app/store';
import { FilterPanel, PageHeader, QueryView, StageBadge, Stat, StatStrip, useDebounced } from '@/components/common';
import { api, errorMessage, query, type Page } from '@/lib/api';
import { formatDate, formatDateTime, formatHours, plural, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';

const CandidateRow = ({ a }: { a: ApplicationCard }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line px-5 py-3">
    <div className="min-w-0">
      <Link to={`/recruiter/applications/${a.id}`} className="font-semibold hover:text-brand hover:underline">
        {a.candidate.name}
      </Link>
      <p className="truncate text-sm text-muted">
        {a.jobTitle}, {timeAgo(a.submittedAt)}
      </p>
    </div>
    <StageBadge stage={a.stage} />
  </li>
);

export function RecruiterDashboard() {
  const { session, can } = useSession();
  const analytics = useQuery({
    queryKey: ['applications', 'analytics', 'dashboard'],
    queryFn: () => api.get<AnalyticsDto>('/analytics'),
    enabled: can('analytics.read'),
  });
  const waiting = useQuery({
    queryKey: ['applications', 'waiting', can('analytics.read')],
    queryFn: () =>
      api.page<ApplicationCard>(
        `/applications${query({ stages: can('applications.read_all') ? ['applied'] : [...ACTIVE_STAGES], sort: 'oldest', pageSize: 6 })}`,
      ),
    enabled: can('applications.read_all', 'applications.read_assigned'),
  });
  const [from] = useState(() => new Date(Date.now() - 14 * 86_400_000).toISOString());
  const interviews = useQuery({
    queryKey: ['interviews', 'dashboard'],
    queryFn: () => api.get<InterviewDto[]>(`/interviews${query({ from })}`),
  });
  const now = Date.now();
  const upcoming =
    interviews.data?.filter((i) => i.status === 'scheduled' && new Date(i.endsAt).getTime() > now).slice(0, 5) ?? [];
  const due =
    interviews.data?.filter(
      (i) =>
        i.status !== 'cancelled' &&
        new Date(i.startsAt).getTime() < now &&
        !i.myFeedbackSubmitted &&
        i.interviewers.some((p) => p.id === session?.user.id),
    ) ?? [];
  const totals = analytics.data?.totals;
  const stages = analytics.data?.stageDistribution.filter((s) => ACTIVE_STAGES.includes(s.stage)) ?? [];
  const most = Math.max(1, ...stages.map((s) => s.count));
  return (
    <>
      <PageHeader
        title={`Hello, ${session?.user.name.split(' ')[0] ?? ''}`}
        actions={
          can('jobs.write') && (
            <Button asChild>
              <Link to="/recruiter/jobs/new">Create job</Link>
            </Button>
          )
        }
      />
      <div className="grid gap-6">
        {can('analytics.read') &&
          (analytics.isError ? (
            <ErrorState message={errorMessage(analytics.error)} onRetry={() => void analytics.refetch()} />
          ) : !totals ? (
            <SkeletonRows rows={1} />
          ) : (
            <StatStrip>
              <Stat label="Active jobs" value={totals.activeJobs} />
              <Stat label="Applications" value={totals.applications} note="Last 90 days" />
              <Stat label="Interviews scheduled" value={totals.interviewsScheduled} />
              <Stat
                label="Median time to first review"
                value={formatHours(totals.medianHoursToReview)}
                note="Last 90 days"
              />
            </StatStrip>
          ))}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              title={can('applications.read_all') ? 'Waiting for a first review' : 'Assigned to you'}
              description="Oldest first"
              action={
                <Link className="text-sm font-semibold text-brand hover:underline" to="/recruiter/pipeline">
                  Open pipeline
                </Link>
              }
            />
            <QueryView
              query={waiting}
              rows={4}
              empty={{
                when: (d) => d.meta.total === 0,
                title: 'Nothing is waiting',
                body: can('applications.read_all')
                  ? 'Every application has had a first look.'
                  : 'Applications show here when a recruiter assigns you to a job or interview.',
              }}
            >
              {(d) => (
                <ul>
                  {d.items.map((a) => (
                    <CandidateRow key={a.id} a={a} />
                  ))}
                </ul>
              )}
            </QueryView>
          </Card>
          <Card>
            <CardHeader
              title="Upcoming interviews"
              action={
                <Link className="text-sm font-semibold text-brand hover:underline" to="/recruiter/interviews">
                  Open calendar
                </Link>
              }
            />
            <QueryView query={interviews} rows={3}>
              {() => (
                <>
                  {due.length > 0 && (
                    <ul className="border-t border-line bg-warn-soft px-5 py-3 text-sm">
                      {due.map((i) => (
                        <li key={i.id}>
                          <Link className="font-semibold underline" to={`/recruiter/interviews?id=${i.id}`}>
                            Write your feedback on {i.candidate.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {upcoming.length ? (
                    <ul>
                      {upcoming.map((i) => (
                        <li key={i.id} className="border-t border-line px-5 py-3">
                          <Link
                            to={`/recruiter/interviews?id=${i.id}`}
                            className="font-semibold hover:text-brand hover:underline"
                          >
                            {i.candidate.name}
                          </Link>
                          <p className="text-sm text-muted">
                            {INTERVIEW_TYPE_LABELS[i.type]}, {formatDateTime(i.startsAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState title="No upcoming interviews" />
                  )}
                </>
              )}
            </QueryView>
          </Card>
          {can('analytics.read') && stages.length > 0 && (
            <Card className="lg:col-span-2">
              <CardHeader
                title="Open applications by stage"
                description="Received in the last 90 days"
                action={
                  <Link className="text-sm font-semibold text-brand hover:underline" to="/recruiter/analytics">
                    All analytics
                  </Link>
                }
              />
              <dl className="grid gap-2.5 px-5 pb-5">
                {stages.map((s) => (
                  <div key={s.stage} className="grid grid-cols-[9.5rem_1fr] items-center gap-3 text-sm">
                    <dt>{STAGE_LABELS[s.stage]}</dt>
                    <dd className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="h-4 rounded-r-[4px] bg-[var(--chart-1)]"
                        style={{ width: `${(s.count / most) * 85}%`, minWidth: s.count ? 4 : 0 }}
                      />
                      <span className="tabular-nums">{s.count}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

const JOB_TONE: Record<JobStatus, BadgeTone> = {
  draft: 'neutral',
  published: 'good',
  closed: 'warn',
  archived: 'outline',
};
const JOB_LABEL: Record<JobStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  closed: 'Closed',
  archived: 'Archived',
};
export function ManageJobs() {
  const { can } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text);
  const [page, setPage] = useState(1);
  const status = params.get('status') ?? '';
  const jobs = useQuery({
    queryKey: ['org-jobs', { q, status, page }],
    queryFn: () => api.page<JobDto>(`/jobs/manage${query({ q, status, page })}`),
    placeholderData: keepPreviousData,
  });
  const done = (message: string) => {
    toast.success(message);
    void client.invalidateQueries({ queryKey: ['org-jobs'] });
    void client.invalidateQueries({ queryKey: ['jobs'] });
  };
  const onError = (e: Error) => void toast.error(errorMessage(e));
  const setStatus = useMutation({
    mutationFn: ({ id, next }: { id: string; next: JobStatus }) =>
      api.post(`/jobs/manage/${id}/status`, { status: next }),
    onSuccess: (_d, v) => done(`Job ${JOB_LABEL[v.next].toLowerCase()}`),
    onError,
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => api.post<JobDto>(`/jobs/manage/${id}/duplicate`),
    onSuccess: (j) => {
      done('Job duplicated');
      void navigate(`/recruiter/jobs/${j.id}`);
    },
    onError,
  });
  const board = (id: string) => {
    dispatch(setFilters({ jobId: id, q: '', recruiterId: '' }));
    void navigate('/recruiter/pipeline');
  };
  return (
    <>
      <PageHeader
        title="Jobs"
        actions={
          can('jobs.write') && (
            <Button asChild>
              <Link to="/recruiter/jobs/new">Create job</Link>
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap gap-3 p-4">
          <Input
            type="search"
            aria-label="Search jobs by title"
            placeholder="Search by title"
            className="max-w-xs"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPage(1);
            }}
          />
          <Select
            aria-label="Status"
            className="w-auto"
            value={status}
            onChange={(e) => {
              setParams(e.target.value ? { status: e.target.value } : {});
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {JOB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {JOB_LABEL[s]}
              </option>
            ))}
          </Select>
        </div>
        <QueryView
          query={jobs}
          empty={{
            when: (d) => d.meta.total === 0,
            title: q || status ? 'No jobs match' : 'No jobs yet',
            body:
              q || status
                ? 'Change the search or status.'
                : 'Create a job as a draft, then publish it when it is ready.',
          }}
        >
          {(d) => (
            <>
              <Table label="Jobs">
                <thead>
                  <tr>
                    <Th>Job</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Applications</Th>
                    <Th>Published</Th>
                    <Th>Deadline</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {d.items.map((j) => (
                    <tr key={j.id}>
                      <Td>
                        <Link to={`/recruiter/jobs/${j.id}`} className="font-semibold hover:text-brand hover:underline">
                          {j.title}
                        </Link>
                        <p className="text-muted">
                          {j.department}, {j.location}
                        </p>
                      </Td>
                      <Td>
                        <Badge tone={JOB_TONE[j.status]}>{JOB_LABEL[j.status]}</Badge>
                      </Td>
                      <Td className="text-right">{j.applicationCount}</Td>
                      <Td className="whitespace-nowrap">{j.publishedAt ? formatDate(j.publishedAt) : 'Not yet'}</Td>
                      <Td className="whitespace-nowrap">{j.deadline ? formatDate(j.deadline) : 'None'}</Td>
                      <Td className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={`Actions for ${j.title}`}>
                              <Ellipsis aria-hidden />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => board(j.id)}>
                              <SquareKanban aria-hidden /> Open pipeline
                            </DropdownMenuItem>
                            {can('jobs.write') && j.status !== 'archived' && (
                              <DropdownMenuItem onSelect={() => void navigate(`/recruiter/jobs/${j.id}`)}>
                                <Pencil aria-hidden /> Edit
                              </DropdownMenuItem>
                            )}
                            {can('jobs.write') && (
                              <DropdownMenuItem onSelect={() => duplicate.mutate(j.id)}>
                                <Copy aria-hidden /> Duplicate
                              </DropdownMenuItem>
                            )}
                            {j.status === 'published' && (
                              <DropdownMenuItem onSelect={() => window.open(`/jobs/${j.id}`, '_blank', 'noopener')}>
                                <ExternalLink aria-hidden /> View public page
                              </DropdownMenuItem>
                            )}
                            {can('jobs.publish') && j.status !== 'archived' && (
                              <>
                                <DropdownMenuSeparator />
                                {(j.status === 'draft' || j.status === 'closed') && (
                                  <DropdownMenuItem onSelect={() => setStatus.mutate({ id: j.id, next: 'published' })}>
                                    {j.status === 'closed' ? 'Publish again' : 'Publish'}
                                  </DropdownMenuItem>
                                )}
                                {j.status === 'published' && (
                                  <DropdownMenuItem onSelect={() => setStatus.mutate({ id: j.id, next: 'closed' })}>
                                    Close to applications
                                  </DropdownMenuItem>
                                )}
                                {(j.status === 'draft' || j.status === 'closed') && (
                                  <DropdownMenuItem onSelect={() => setStatus.mutate({ id: j.id, next: 'archived' })}>
                                    Archive
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination {...d.meta} onPage={setPage} />
            </>
          )}
        </QueryView>
      </Card>
    </>
  );
}

const FILTER_KEYS = ['q', 'jobId', 'stages', 'skills', 'minYears', 'maxYears', 'availability', 'sort'] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;
export function CandidateSearch() {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ''])) as Filters;
  const set = (patch: Partial<Filters>) =>
    setParams(Object.fromEntries(Object.entries({ ...filters, ...patch }).filter(([, v]) => v)), { replace: true });
  const [text, setText] = useState(filters.q);
  const q = useDebounced(text);
  useEffect(() => {
    if (q !== filters.q) set({ q });
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const jobs = useQuery({
    queryKey: ['org-jobs', 'options'],
    queryFn: () => api.page<JobDto>('/jobs/manage?pageSize=100'),
  });
  const results = useInfiniteQuery({
    queryKey: ['applications', 'search', filters],
    queryFn: ({ pageParam }) =>
      api.page<ApplicationCard>(`/candidates${query({ ...filters, page: pageParam, pageSize: 50 })}`),
    initialPageParam: 1,
    getNextPageParam: (last: Page<ApplicationCard>) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    placeholderData: keepPreviousData,
  });
  const active = FILTER_KEYS.some((k) => k !== 'sort' && filters[k]);
  return (
    <>
      <PageHeader
        title="Candidates"
        description="Everyone who has applied to your organization. One row for each application."
      />
      <SavedSearches
        filters={filters}
        canSave={active}
        onOpen={(f) => {
          const next = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));
          setText(next.q ?? '');
          setParams(next);
        }}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[16rem_1fr]">
        <FilterPanel label="Candidate filters" active={active}>
          <Field label="Name, headline or skill" required>
            <Input type="search" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label="Has all of these skills" required>
            <TagInput
              value={filters.skills ? filters.skills.split(',') : []}
              onChange={(v) => set({ skills: v.join(',') })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Min years" required>
              <Input
                type="number"
                min={0}
                max={60}
                value={filters.minYears}
                onChange={(e) => set({ minYears: e.target.value })}
              />
            </Field>
            <Field label="Max years" required>
              <Input
                type="number"
                min={0}
                max={60}
                value={filters.maxYears}
                onChange={(e) => set({ maxYears: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Job" required>
            <Select value={filters.jobId} onChange={(e) => set({ jobId: e.target.value })}>
              <option value="">Any job</option>
              {jobs.data?.items.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Stage" required>
            <Select value={filters.stages} onChange={(e) => set({ stages: e.target.value })}>
              <option value="">Any stage</option>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABELS[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Availability" required>
            <Select value={filters.availability} onChange={(e) => set({ availability: e.target.value })}>
              <option value="">Any</option>
              {AVAILABILITIES.map((s) => (
                <option key={s} value={s}>
                  {AVAILABILITY_LABELS[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sort by" required>
            <Select value={filters.sort} onChange={(e) => set({ sort: e.target.value })}>
              <option value="">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Name</option>
              <option value="experience">Most experience</option>
            </Select>
          </Field>
          {active && (
            <Button
              variant="secondary"
              onClick={() => {
                setText('');
                setParams({});
              }}
            >
              Clear filters
            </Button>
          )}
        </FilterPanel>
        <Card aria-busy={results.isFetching}>
          {results.isPending ? (
            <SkeletonRows />
          ) : results.isError ? (
            <ErrorState message={errorMessage(results.error)} onRetry={() => void results.refetch()} />
          ) : results.data.pages[0]!.meta.total === 0 ? (
            <EmptyState title="No candidates match">
              {active
                ? 'Remove a filter to see more people.'
                : 'People show here after they apply to one of your jobs.'}
            </EmptyState>
          ) : (
            <VirtualList
              items={results.data.pages.flatMap((p) => p.items)}
              total={results.data.pages[0]!.meta.total}
              hasMore={results.hasNextPage}
              loading={results.isFetchingNextPage}
              loadMore={() => void results.fetchNextPage()}
            />
          )}
        </Card>
      </div>
    </>
  );
}
/** Only rows near the viewport are in the page, so thousands of results stay quick to scroll. */
function VirtualList({
  items,
  total,
  hasMore,
  loading,
  loadMore,
}: {
  items: ApplicationCard[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  loadMore: () => void;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => setOffset(ref.current?.offsetTop ?? 0), []);
  const v = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => 92,
    overscan: 8,
    scrollMargin: offset,
    getItemKey: (i) => items[i]!.id,
  });
  const rows = v.getVirtualItems();
  const last = rows.at(-1)?.index ?? 0;
  useEffect(() => {
    if (hasMore && !loading && last >= items.length - 10) loadMore();
  }, [last, hasMore, loading, items.length, loadMore]);
  return (
    <>
      <p className="border-b border-line px-5 py-3 text-sm text-muted" role="status">
        {plural(total, 'application')}
      </p>
      <ul ref={ref} className="relative" style={{ height: v.getTotalSize() }}>
        {rows.map((r) => {
          const a = items[r.index]!;
          return (
            <li
              key={r.key}
              ref={v.measureElement}
              data-index={r.index}
              aria-setsize={total}
              aria-posinset={r.index + 1}
              className="absolute inset-x-0 top-0 grid gap-x-4 gap-y-1 border-b border-line px-5 py-3.5 sm:grid-cols-[1fr_auto]"
              style={{ transform: `translateY(${r.start - offset}px)` }}
            >
              <div className="min-w-0">
                <Link to={`/recruiter/applications/${a.id}`} className="font-semibold hover:text-brand hover:underline">
                  {a.candidate.name}
                </Link>
                <span className="text-sm text-muted">
                  {' '}
                  {[a.candidate.headline, `${a.candidate.yearsExperience} years`, a.candidate.location]
                    .filter(Boolean)
                    .join(', ')}
                </span>
                <p className="truncate text-sm">{a.candidate.skills.slice(0, 8).join(', ')}</p>
              </div>
              <div className="flex items-center gap-3 text-sm sm:flex-col sm:items-end sm:gap-1">
                <StageBadge stage={a.stage} />
                <span className="text-muted">{a.jobTitle}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {loading && <SkeletonRows rows={2} />}
    </>
  );
}
interface SavedSearch {
  id: string;
  name: string;
  filters: Record<string, unknown>;
}
function SavedSearches({
  filters,
  canSave,
  onOpen,
}: {
  filters: Filters;
  canSave: boolean;
  onOpen: (f: Record<string, unknown>) => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['saved-searches'],
    queryFn: () => api.get<SavedSearch[]>('/candidates/saved-searches'),
  });
  const done = () => {
    setName(null);
    void client.invalidateQueries({ queryKey: ['saved-searches'] });
  };
  const onError = (e: Error) => void toast.error(errorMessage(e));
  const save = useMutation({
    mutationFn: () =>
      api.post('/candidates/saved-searches', {
        name,
        filters: Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && k !== 'sort')),
      }),
    onSuccess: done,
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/candidates/saved-searches/${id}`),
    onSuccess: done,
    onError,
  });
  if (!q.data?.length && !canSave) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
      {Boolean(q.data?.length) && <span className="text-muted">Saved searches:</span>}
      {q.data?.map((s) => (
        <span key={s.id} className="inline-flex items-center rounded-md border border-line-strong bg-surface">
          <button
            type="button"
            className="cursor-pointer px-3 py-1.5 font-semibold hover:text-brand"
            onClick={() => onOpen(s.filters)}
          >
            {s.name}
          </button>
          <button
            type="button"
            className={cn('cursor-pointer border-l border-line px-2 py-1.5 text-muted hover:text-bad')}
            aria-label={`Delete saved search ${s.name}`}
            onClick={() => remove.mutate(s.id)}
          >
            ×
          </button>
        </span>
      ))}
      {canSave &&
        (name === null ? (
          <Button size="sm" variant="secondary" onClick={() => setName('')}>
            Save this search
          </Button>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Input
              autoFocus
              aria-label="Search name"
              placeholder="Name this search"
              className="h-8 w-48"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
            <Button size="sm" type="submit" loading={save.isPending} disabled={!name.trim()}>
              Save search
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setName(null)}>
              Cancel
            </Button>
          </form>
        ))}
    </div>
  );
}
