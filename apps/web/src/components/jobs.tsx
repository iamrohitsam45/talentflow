import {
  EMPLOYMENT_LABELS,
  EMPLOYMENT_TYPES,
  WORK_MODEL_LABELS,
  WORK_MODELS,
  type JobDto,
} from '@talentflow/shared-types';
import { Badge, Button, Card, Checkbox, Field, Input, Pagination, TagInput, toast } from '@talentflow/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage, query } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { experienceRange, formatDate, formatPay, timeAgo } from '@/lib/format';
import { FilterPanel, QueryView, useDebounced } from './common';

export function SaveJobButton({ job }: { job: JobDto }) {
  const { status } = useAuth();
  const client = useQueryClient();
  const [saved, setSaved] = useState(job.saved ?? false);
  useEffect(() => setSaved(job.saved ?? false), [job.saved]);
  const toggle = useMutation({
    mutationFn: (next: boolean) => (next ? api.put(`/jobs/${job.id}/saved`) : api.delete(`/jobs/${job.id}/saved`)),
    onMutate: setSaved,
    onError: (e, next) => {
      setSaved(!next);
      toast.error(errorMessage(e));
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['jobs'] }),
  });
  if (status !== 'signed-in') return null;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={saved}
      aria-label={saved ? `Remove ${job.title} from saved jobs` : `Save ${job.title}`}
      onClick={() => toggle.mutate(!saved)}
    >
      {saved ? <BookmarkCheck className="text-brand" aria-hidden /> : <Bookmark aria-hidden />}
    </Button>
  );
}
export function JobRow({ job, base }: { job: JobDto; base: string }) {
  const pay = formatPay(job.compensation);
  return (
    <li className="flex gap-3 border-b border-line px-5 py-4 last:border-0">
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-bold">
          <Link to={`${base}/${job.id}`} className="hover:text-brand hover:underline">
            {job.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">
          {job.organizationName}, {job.location} ({WORK_MODEL_LABELS[job.workModel].toLowerCase()})
        </p>
        <p className="mt-1 text-sm">
          {EMPLOYMENT_LABELS[job.employmentType]}, {experienceRange(job)}
          {pay && `, ${pay}`}
        </p>
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Required skills">
          {job.requiredSkills.slice(0, 6).map((s) => (
            <li key={s}>
              <Badge>{s}</Badge>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted">
        <SaveJobButton job={job} />
        {job.applied && <Badge tone="good">Applied</Badge>}
        {job.status === 'closed' && <Badge tone="outline">Closed</Badge>}
        {job.publishedAt && <span>{timeAgo(job.publishedAt)}</span>}
        {job.deadline && <span>Closes {formatDate(job.deadline)}</span>}
      </div>
    </li>
  );
}

const list = (v: string | null) => (v ? v.split(',') : []);
/** Filters live in the URL, so a search can be bookmarked, shared and reopened with the back button. */
export function JobBrowser({ base }: { base: string }) {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (values: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries({ page: '', ...values })) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );
  const [text, setText] = useState({ q: get('q'), location: get('location') });
  const debounced = useDebounced(text);
  useEffect(() => {
    if (debounced.q !== get('q') || debounced.location !== get('location')) set(debounced);
    // Only typing should trigger this. URL changes are read directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const toggle = (key: string, value: string, on: boolean) =>
    set({ [key]: (on ? [...list(get(key)), value] : list(get(key)).filter((v) => v !== value)).join(',') });
  const { status } = useAuth();
  const filters = {
    q: get('q'),
    location: get('location'),
    maxYears: get('maxYears'),
    employmentTypes: get('employmentTypes'),
    workModels: get('workModels'),
    skills: get('skills'),
    page: get('page'),
  };
  const jobs = useQuery({
    queryKey: ['jobs', 'search', filters, status],
    queryFn: () => api.page<JobDto>(`/jobs${query({ ...filters, pageSize: 10 })}`),
    placeholderData: keepPreviousData,
    enabled: status !== 'loading',
  });
  const active = Object.entries(filters).some(([k, v]) => k !== 'page' && v);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[16rem_1fr]">
      <FilterPanel label="Job filters" active={active}>
        <Field label="Keyword" required>
          <Input
            type="search"
            placeholder="Title, team or skill"
            value={text.q}
            onChange={(e) => setText({ ...text, q: e.target.value })}
          />
        </Field>
        <Field label="Location" required>
          <Input
            value={text.location}
            placeholder="City or remote"
            onChange={(e) => setText({ ...text, location: e.target.value })}
          />
        </Field>
        <Field label="Skills" required>
          <TagInput
            value={list(get('skills'))}
            onChange={(v) => set({ skills: v.join(',') })}
            placeholder="Add a skill"
          />
        </Field>
        <Field label="Your years of experience" required>
          <Input
            type="number"
            min={0}
            max={50}
            value={get('maxYears')}
            onChange={(e) => set({ maxYears: e.target.value })}
          />
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold">Employment type</legend>
          {EMPLOYMENT_TYPES.map((t) => (
            <Checkbox
              key={t}
              label={EMPLOYMENT_LABELS[t]}
              checked={list(get('employmentTypes')).includes(t)}
              onCheckedChange={(on) => toggle('employmentTypes', t, on === true)}
            />
          ))}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-semibold">Work model</legend>
          {WORK_MODELS.map((t) => (
            <Checkbox
              key={t}
              label={WORK_MODEL_LABELS[t]}
              checked={list(get('workModels')).includes(t)}
              onCheckedChange={(on) => toggle('workModels', t, on === true)}
            />
          ))}
        </fieldset>
        {active && (
          <Button
            variant="secondary"
            onClick={() => {
              setText({ q: '', location: '' });
              setParams({}, { replace: true });
            }}
          >
            Clear filters
          </Button>
        )}
      </FilterPanel>
      <Card aria-busy={jobs.isFetching}>
        <QueryView
          query={jobs}
          empty={{
            when: (d) => d.meta.total === 0,
            title: 'No jobs match these filters',
            body: active
              ? 'Remove a filter or try a broader keyword.'
              : 'There are no open jobs right now. Check again soon.',
          }}
        >
          {(d) => (
            <>
              <h2 className="sr-only">Results</h2>
              <ul>
                {d.items.map((j) => (
                  <JobRow key={j.id} job={j} base={base} />
                ))}
              </ul>
              <Pagination {...d.meta} onPage={(page) => set({ page: String(page) })} />
            </>
          )}
        </QueryView>
      </Card>
    </div>
  );
}
