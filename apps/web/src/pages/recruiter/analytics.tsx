import { STAGE_LABELS, type AnalyticsDto, type JobDto } from '@talentflow/shared-types';
import { Button, Card, CardBody, CardHeader, Field, Input, Select, toast } from '@talentflow/ui';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useState } from 'react';
import { ChartCard, HorizontalBars, StackedBars, TrendLine } from '@/components/charts';
import { PageHeader, QueryView, Stat, StatStrip } from '@/components/common';
import { api, errorMessage, query } from '@/lib/api';
import { formatHours } from '@/lib/format';
import { useSession } from '@/lib/session';

function useRange() {
  const [range, setRange] = useState(() => ({
    from: DateTime.now().minus({ days: 90 }).toISODate(),
    to: DateTime.now().toISODate(),
    jobId: '',
  }));
  const valid = range.from <= range.to;
  const params = {
    from: DateTime.fromISO(range.from).startOf('day').toUTC().toISO(),
    to: DateTime.fromISO(range.to).endOf('day').toUTC().toISO(),
    jobId: range.jobId,
  };
  return { range, setRange, params, valid };
}
function RangeFilters({ state }: { state: ReturnType<typeof useRange> }) {
  const { session } = useSession();
  const { range, setRange, valid } = state;
  const jobs = useQuery({
    queryKey: ['org-jobs', 'options'],
    queryFn: () => api.page<JobDto>('/jobs/manage?pageSize=100'),
  });
  const preset = (days: number) =>
    setRange({ ...range, from: DateTime.now().minus({ days }).toISODate(), to: DateTime.now().toISODate() });
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3">
      <Field label="From" required>
        <Input
          type="date"
          className="w-auto"
          value={range.from}
          max={range.to}
          onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })}
        />
      </Field>
      <Field label="To" required error={valid ? undefined : 'Must be after the start'}>
        <Input
          type="date"
          className="w-auto"
          value={range.to}
          onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })}
        />
      </Field>
      <Field label="Job" required>
        <Select
          className="w-auto max-w-64"
          value={range.jobId}
          onChange={(e) => setRange({ ...range, jobId: e.target.value })}
        >
          <option value="">All jobs</option>
          {jobs.data?.items.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex gap-1">
        {[30, 90, 365].map((d) => (
          <Button key={d} variant="ghost" size="sm" className="h-10" onClick={() => preset(d)}>
            {d === 365 ? '1 year' : `${d} days`}
          </Button>
        ))}
      </div>
      <p className="ml-auto text-sm text-muted">
        {session?.organizations.find((o) => o.id === session.activeOrganizationId)?.name}
      </p>
    </div>
  );
}
const short = (iso: string) => DateTime.fromISO(iso).toFormat('d LLL');

export function AnalyticsPage() {
  const state = useRange();
  const q = useQuery({
    queryKey: ['applications', 'analytics', state.params],
    queryFn: () => api.get<AnalyticsDto>(`/analytics${query(state.params)}`),
    placeholderData: keepPreviousData,
    enabled: state.valid,
  });
  return (
    <>
      <PageHeader
        title="Analytics"
        description="Counted from applications received in this period. Switch organization in the sidebar to see another."
      />
      <RangeFilters state={state} />
      <QueryView query={q}>{(d) => <Charts d={d} />}</QueryView>
    </>
  );
}
function Charts({ d }: { d: AnalyticsDto }) {
  const daily = d.applicationsOverTime;
  // Weekly totals read better than daily noise on longer ranges.
  const weekly = daily.length > 45;
  const over = weekly
    ? [...Map.groupBy(daily, (x) => DateTime.fromISO(x.date).startOf('week').toISODate()!)].map(([w, xs]) => ({
        date: short(w),
        count: xs.reduce((n, x) => n + x.count, 0),
      }))
    : daily.map((x) => ({ date: short(x.date), count: x.count }));
  const funnel = d.funnel.map((f) => ({
    stage: STAGE_LABELS[f.stage],
    reached: f.reached,
    conversion: f.conversionFromPrevious === null ? null : `${f.conversionFromPrevious}%`,
  }));
  const stages = d.stageDistribution
    .filter((s) => s.count)
    .map((s) => ({ stage: STAGE_LABELS[s.stage], count: s.count }));
  const jobs = d.applicationsPerJob.map((j) => ({
    title: j.title,
    count: j.count,
    interviewed: j.interviewed,
    hired: j.hired,
  }));
  const review = d.timeToReview.map((t) => ({ week: short(t.week), hours: t.medianHours, count: t.count }));
  const interviews = d.interviewTrend.map((t) => ({ ...t, week: short(t.week) }));
  const inStage = d.timeInStage.map((t) => ({ stage: STAGE_LABELS[t.stage], days: t.medianDays, count: t.count }));
  const load = d.recruiterWorkload.map((w) => ({ name: w.name, active: w.active, closed: w.closed }));
  const none = d.totals.applications === 0;
  return (
    <div className="grid gap-6">
      <StatStrip>
        <Stat label="Applications" value={d.totals.applications} />
        <Stat label="Hires" value={d.totals.hires} />
        <Stat label="Median time to first review" value={formatHours(d.totals.medianHoursToReview)} />
        <Stat label="Active jobs now" value={d.totals.activeJobs} />
        <Stat label="Upcoming interviews" value={d.totals.interviewsScheduled} />
      </StatStrip>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ChartCard
          title="Applications over time"
          description={weekly ? 'Each week' : 'Each day'}
          rows={none ? [] : over}
          columns={[
            { key: 'date', label: weekly ? 'Week of' : 'Date' },
            { key: 'count', label: 'Applications' },
          ]}
        >
          <TrendLine rows={over} x="date" y="count" label="Applications" />
        </ChartCard>
        <ChartCard
          title="Recruitment funnel"
          description="How many got at least this far. The table has conversion rates."
          rows={none ? [] : funnel}
          columns={[
            { key: 'stage', label: 'Stage' },
            { key: 'reached', label: 'Reached' },
            { key: 'conversion', label: 'From previous' },
          ]}
        >
          <HorizontalBars rows={funnel} y="stage" x="reached" label="Reached" />
        </ChartCard>
        <ChartCard
          title="Where applications are now"
          rows={stages}
          columns={[
            { key: 'stage', label: 'Stage' },
            { key: 'count', label: 'Applications' },
          ]}
        >
          <HorizontalBars rows={stages} y="stage" x="count" label="Applications" />
        </ChartCard>
        <ChartCard
          title="Applications per job"
          description="The table adds interviews and hires"
          rows={jobs}
          columns={[
            { key: 'title', label: 'Job' },
            { key: 'count', label: 'Applications' },
            { key: 'interviewed', label: 'Reached interview' },
            { key: 'hired', label: 'Hired' },
          ]}
        >
          <HorizontalBars rows={jobs} y="title" x="count" label="Applications" />
        </ChartCard>
        <ChartCard
          title="Time to first review"
          description="Median hours, by week of application"
          rows={review}
          columns={[
            { key: 'week', label: 'Week of' },
            { key: 'hours', label: 'Median hours' },
            { key: 'count', label: 'Reviewed' },
          ]}
        >
          <TrendLine rows={review} x="week" y="hours" label="Median hours" unit=" h" />
        </ChartCard>
        <ChartCard
          title="Interviews by week"
          rows={interviews}
          columns={[
            { key: 'week', label: 'Week of' },
            { key: 'completed', label: 'Completed' },
            { key: 'scheduled', label: 'Scheduled' },
            { key: 'cancelled', label: 'Cancelled' },
          ]}
        >
          <StackedBars
            rows={interviews}
            x="week"
            series={[
              { key: 'completed', label: 'Completed', color: 'var(--chart-1)' },
              { key: 'scheduled', label: 'Scheduled', color: 'var(--chart-2)' },
              { key: 'cancelled', label: 'Cancelled', color: 'var(--chart-3)' },
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Time in each stage"
          description="Median days before moving on"
          rows={inStage}
          columns={[
            { key: 'stage', label: 'Stage' },
            { key: 'days', label: 'Median days' },
            { key: 'count', label: 'Moves' },
          ]}
        >
          <HorizontalBars rows={inStage} y="stage" x="days" label="Median days" />
        </ChartCard>
        <ChartCard
          title="Recruiter workload"
          rows={load}
          columns={[
            { key: 'name', label: 'Recruiter' },
            { key: 'active', label: 'Active' },
            { key: 'closed', label: 'Closed' },
          ]}
        >
          <StackedBars
            rows={load}
            x="name"
            series={[
              { key: 'active', label: 'Active', color: 'var(--chart-1)' },
              { key: 'closed', label: 'Closed', color: 'var(--chart-2)' },
            ]}
          />
        </ChartCard>
      </div>
    </div>
  );
}
const REPORTS = [
  ['summary.pdf', 'Recruitment summary', 'Totals, funnel, jobs and workload on one PDF.', 'Download PDF'],
  [
    'applications',
    'Applications',
    'One row for each application, with stage, skills and contact email.',
    'Download CSV',
  ],
  ['jobs', 'Jobs', 'Applications, interviews and hires for each job.', 'Download CSV'],
  ['interviews', 'Interviews', 'Every interview with its type, status and time.', 'Download CSV'],
  ['workload', 'Recruiter workload', 'Active and closed applications for each recruiter.', 'Download CSV'],
] as const;
export function ReportsPage() {
  const state = useRange();
  const download = useMutation({
    mutationFn: (type: string) => api.download(`/analytics/reports/${type}${query(state.params)}`),
    onSuccess: () => toast.success('Report downloaded'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader
        title="Reports"
        description="Files contain only this organization’s records. Each download is written to the audit log."
      />
      <RangeFilters state={state} />
      <Card>
        <CardHeader title="Choose a report" />
        <CardBody className="p-0">
          <ul>
            {REPORTS.map(([type, title, body, action]) => (
              <li
                key={type}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4"
              >
                <div>
                  <p className="font-semibold">{title}</p>
                  <p className="text-sm text-muted">{body}</p>
                </div>
                <Button
                  variant="secondary"
                  disabled={!state.valid}
                  loading={download.isPending && download.variables === type}
                  onClick={() => download.mutate(type)}
                >
                  {action}
                </Button>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </>
  );
}
