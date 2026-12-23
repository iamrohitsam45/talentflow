import type { PlatformSettings } from '@talentflow/validation';
import { platformSettingsSchema } from '@talentflow/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  Pagination,
  Switch,
  Table,
  Td,
  Th,
  toast,
} from '@talentflow/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { AuditTable } from '@/components/audit';
import { ChartCard, TrendLine } from '@/components/charts';
import { PageHeader, QueryView, Stat, StatStrip, useDebounced } from '@/components/common';
import { api, errorMessage, query } from '@/lib/api';
import { formatBytes, formatDate, formatDateTime } from '@/lib/format';

interface Overview {
  organizations: number;
  suspendedOrganizations: number;
  users: number;
  publishedJobs: number;
  applications: number;
  storage: { bytes: number; files: number };
  ai: {
    provider: string;
    model: string;
    operations: {
      operation: string;
      calls: number;
      failures: number;
      inputTokens: number;
      outputTokens: number;
      averageMs: number;
    }[];
    callsByDay: { date: string; calls: number }[];
  };
}
interface Health {
  checkedAt: string;
  services: { name: string; detail: string; ok: boolean; latencyMs: number | null }[];
  queue: Record<string, number>;
  backlog: { emailsPending: number; emailsFailed: number; webhooksFailed: number; filesInQuarantine: number };
  adapters: Record<string, string>;
}
const OPERATIONS: Record<string, string> = {
  extract_resume: 'Resume reading',
  extract_criteria: 'Skills from a job description',
  recommend: 'Resume suggestions',
};
const onError = (e: Error) => void toast.error(errorMessage(e));

export function AdminDashboard() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api.get<Overview>('/admin/overview') });
  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Totals only. Platform admins cannot open candidates or applications."
      />
      <QueryView query={q}>
        {(d) => (
          <div className="grid gap-6">
            <StatStrip>
              <Stat
                label="Organizations"
                value={d.organizations}
                note={d.suspendedOrganizations ? `${d.suspendedOrganizations} suspended` : undefined}
              />
              <Stat label="Active users" value={d.users} />
              <Stat label="Published jobs" value={d.publishedJobs} />
              <Stat label="Applications" value={d.applications} />
              <Stat
                label="Files stored"
                value={d.storage.files}
                note={d.storage.files ? formatBytes(d.storage.bytes) : undefined}
              />
            </StatStrip>
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <ChartCard
                title="AI calls"
                description={`Last 30 days, ${d.ai.provider === 'mock' ? 'mock provider' : `${d.ai.provider}, ${d.ai.model}`}`}
                rows={d.ai.callsByDay.map((x) => ({ date: x.date, calls: x.calls }))}
                columns={[
                  { key: 'date', label: 'Date' },
                  { key: 'calls', label: 'Calls' },
                ]}
                empty="No AI calls in the last 30 days."
              >
                <TrendLine
                  rows={d.ai.callsByDay.map((x) => ({ date: x.date, calls: x.calls }))}
                  x="date"
                  y="calls"
                  label="Calls"
                />
              </ChartCard>
              <Card>
                <CardHeader title="AI usage by task" description="Last 30 days" />
                <Table label="AI usage by task">
                  <thead>
                    <tr>
                      <Th>Task</Th>
                      <Th className="text-right">Calls</Th>
                      <Th className="text-right">Failed</Th>
                      <Th className="text-right">Tokens</Th>
                      <Th className="text-right">Average</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.ai.operations.map((o) => (
                      <tr key={o.operation}>
                        <Td>{OPERATIONS[o.operation] ?? o.operation}</Td>
                        <Td className="text-right">{o.calls}</Td>
                        <Td className="text-right">{o.failures}</Td>
                        <Td className="text-right">{(o.inputTokens + o.outputTokens).toLocaleString()}</Td>
                        <Td className="text-right whitespace-nowrap">{o.averageMs} ms</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            </div>
          </div>
        )}
      </QueryView>
    </>
  );
}
interface Entity {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  createdAt: string;
}
interface OrgRow extends Entity {
  members: number;
  jobs: number;
  applications: number;
}
interface UserRow extends Entity {
  email: string;
  platformRole: string | null;
  organizations: number;
}

function Directory<T extends Entity>({
  kind,
  columns,
  cells,
}: {
  kind: 'organizations' | 'users';
  columns: string[];
  cells: (r: T) => (string | number)[];
}) {
  const client = useQueryClient();
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<T | null>(null);
  const list = useQuery({
    queryKey: ['admin', kind, q, page],
    queryFn: () => api.page<T>(`/admin/${kind}${query({ q, page })}`),
    placeholderData: keepPreviousData,
  });
  const next = target?.status === 'active' ? 'suspended' : 'active';
  const change = useMutation({
    mutationFn: (reason: string) => api.patch(`/admin/${kind}/${target!.id}`, { status: next, reason }),
    onSuccess: () => {
      toast.success(next === 'suspended' ? 'Suspended' : 'Access restored');
      setTarget(null);
      void client.invalidateQueries({ queryKey: ['admin'] });
    },
    onError,
  });
  return (
    <Card>
      <div className="p-4">
        <Input
          type="search"
          aria-label={`Search ${kind}`}
          placeholder={kind === 'users' ? 'Search by name or email' : 'Search by name'}
          className="max-w-xs"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <QueryView query={list} empty={{ when: (d) => d.meta.total === 0, title: 'No matches' }}>
        {(d) => (
          <>
            <Table label={kind}>
              <thead>
                <tr>
                  <Th>Name</Th>
                  {columns.map((c) => (
                    <Th key={c}>{c}</Th>
                  ))}
                  <Th>Created</Th>
                  <Th>Status</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((r) => (
                  <tr key={r.id}>
                    <Td className="font-semibold">{r.name}</Td>
                    {cells(r).map((c, i) => (
                      <Td key={i}>{c}</Td>
                    ))}
                    <Td className="whitespace-nowrap">{formatDate(r.createdAt)}</Td>
                    <Td>
                      <Badge tone={r.status === 'active' ? 'good' : 'bad'}>
                        {r.status === 'active' ? 'Active' : 'Suspended'}
                      </Badge>
                    </Td>
                    <Td className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => setTarget(r)}>
                        {r.status === 'active' ? 'Suspend' : 'Restore'}
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination {...d.meta} onPage={setPage} />
          </>
        )}
      </QueryView>
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={() => setTarget(null)}
        title={`${next === 'suspended' ? 'Suspend' : 'Restore'} ${target?.name}?`}
        description={
          next === 'active'
            ? 'They get access back right away.'
            : kind === 'organizations'
              ? 'Members lose access and its jobs stop showing. Nothing is deleted.'
              : 'They are signed out and cannot sign in. Nothing is deleted.'
        }
        confirmLabel={next === 'suspended' ? 'Suspend' : 'Restore access'}
        reasonLabel="Reason"
        danger={next === 'suspended'}
        loading={change.isPending}
        onConfirm={(r) => change.mutate(r)}
      />
    </Card>
  );
}
export const AdminOrganizations = () => (
  <>
    <PageHeader title="Organizations" />
    <Directory<OrgRow>
      kind="organizations"
      columns={['Members', 'Jobs', 'Applications']}
      cells={(o) => [o.members, o.jobs, o.applications]}
    />
  </>
);
export const AdminUsers = () => (
  <>
    <PageHeader title="Users" />
    <Directory<UserRow>
      kind="users"
      columns={['Email', 'Organizations', 'Platform role']}
      cells={(u) => [u.email, u.organizations, u.platformRole ? 'Platform admin' : 'None']}
    />
  </>
);
export const AdminAudit = () => (
  <>
    <PageHeader
      title="Audit log"
      description="Platform-level events. Each organization’s own events stay with that organization."
    />
    <AuditTable
      path="/admin/audit-logs"
      groups={[
        ['organization', 'Organizations'],
        ['user', 'Users'],
        ['platform', 'Platform settings'],
      ]}
    />
  </>
);

export function AdminHealth() {
  const q = useQuery({
    queryKey: ['admin', 'health'],
    queryFn: () => api.get<Health>('/admin/health'),
    refetchInterval: 15_000,
  });
  return (
    <>
      <PageHeader
        title="Service health"
        description={q.data && `Checked ${formatDateTime(q.data.checkedAt)}. Updates every 15 seconds.`}
      />
      <QueryView query={q}>
        {(d) => (
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card className="lg:col-span-2">
              <ul>
                {d.services.map((s) => (
                  <li key={s.name} className="flex items-center gap-3 border-b border-line px-5 py-3.5 last:border-0">
                    {s.ok ? (
                      <CircleCheck className="size-5 text-good" aria-hidden />
                    ) : (
                      <CircleX className="size-5 text-bad" aria-hidden />
                    )}
                    <span className="flex-1">
                      <strong className="font-semibold">{s.name}</strong>
                      <span className="block text-sm text-muted">{s.detail}</span>
                    </span>
                    <span className="text-sm">
                      {s.ok ? 'Working' : 'Not responding'}
                      {s.latencyMs !== null && `, ${s.latencyMs} ms`}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Facts
              title="Backlog"
              items={[
                ['Emails waiting', d.backlog.emailsPending],
                ['Emails failed', d.backlog.emailsFailed],
                ['Webhooks failed', d.backlog.webhooksFailed],
                ['Files being checked', d.backlog.filesInQuarantine],
                ...Object.entries(d.queue).map(([k, v]) => [`Queue: ${k}`, v] as [string, number]),
              ]}
            />
            <Facts title="Active adapters" items={Object.entries(d.adapters).map(([k, v]) => [k, v])} />
          </div>
        )}
      </QueryView>
    </>
  );
}
const Facts = ({ title, items }: { title: string; items: [string, string | number][] }) => (
  <Card>
    <CardHeader title={title} />
    <dl className="px-5 pb-4 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between border-t border-line py-2">
          <dt className="first-letter:uppercase">{k}</dt>
          <dd className="font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  </Card>
);
export function AdminSettings() {
  const q = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api.get<PlatformSettings>('/admin/settings'),
    staleTime: Infinity,
  });
  return (
    <>
      <PageHeader title="Platform settings" />
      <QueryView query={q}>{(s) => <SettingsForm value={s} />}</QueryView>
    </>
  );
}
function SettingsForm({ value }: { value: PlatformSettings }) {
  const client = useQueryClient();
  const form = useForm({ resolver: zodResolver(platformSettingsSchema), defaultValues: value });
  const { errors, isDirty } = form.formState;
  const save = useMutation({
    mutationFn: (v: PlatformSettings) => api.put<PlatformSettings>('/admin/settings', v),
    onSuccess: (s) => {
      client.setQueryData(['admin', 'settings'], s);
      form.reset(s);
      toast.success('Settings saved');
    },
    onError,
  });
  const toggle = (name: 'aiEnabled' | 'orgCreationEnabled', title: string, body: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-3">
          <Switch checked={field.value} onCheckedChange={field.onChange} />
          <span>
            <strong className="block font-semibold">{title}</strong>
            <span className="text-muted">{body}</span>
          </span>
        </label>
      )}
    />
  );
  return (
    <Card>
      <CardBody className="pt-5">
        <form noValidate className="grid gap-5 sm:grid-cols-3" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          {toggle(
            'aiEnabled',
            'Allow AI calls',
            'When this is off, resumes are still read and compared with fixed rules, but details are not filled in automatically.',
          )}
          {toggle('orgCreationEnabled', 'Allow new organizations', 'Existing organizations are not affected.')}
          <Field label="AI calls a day, per organization" required error={errors.aiDailyLimitPerOrg?.message}>
            <Input type="number" min={0} {...form.register('aiDailyLimitPerOrg')} />
          </Field>
          <Field label="AI calls a day, per candidate" required error={errors.aiDailyLimitPerCandidate?.message}>
            <Input type="number" min={0} {...form.register('aiDailyLimitPerCandidate')} />
          </Field>
          <Field label="Largest upload (MB)" required error={errors.maxUploadMb?.message}>
            <Input type="number" min={1} max={50} {...form.register('maxUploadMb')} />
          </Field>
          <Button type="submit" className="justify-self-start" loading={save.isPending} disabled={!isDirty}>
            Save settings
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
