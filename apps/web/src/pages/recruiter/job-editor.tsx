import { zodResolver } from '@hookform/resolvers/zod';
import { EMPLOYMENT_LABELS, WORK_MODEL_LABELS, type JobDto, type MemberDto } from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Field,
  Input,
  Notice,
  Select,
  SkeletonRows,
  TagInput,
  Textarea,
  toast,
} from '@talentflow/ui';
import { jobSchema, type JobForm } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { MockBadge } from '@/components/analysis';
import { PageHeader, QueryView, SafeHtml } from '@/components/common';
import { api, errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';

const RichTextEditor = lazy(() => import('@/components/rich-text'));
const BLANK: JobForm = {
  title: '',
  department: '',
  descriptionHtml: '',
  responsibilities: [],
  requiredSkills: [],
  preferredSkills: [],
  minExperience: 0,
  maxExperience: null,
  education: '',
  location: '',
  employmentType: 'full_time',
  workModel: 'hybrid',
  compensation: null,
  deadline: null,
  recruiterIds: [],
  hiringManagerIds: [],
};
const toForm = (j: JobDto): JobForm => ({
  title: j.title,
  department: j.department,
  descriptionHtml: j.descriptionHtml,
  responsibilities: j.responsibilities,
  requiredSkills: j.requiredSkills,
  preferredSkills: j.preferredSkills,
  minExperience: j.minExperience,
  maxExperience: j.maxExperience ?? null,
  education: j.education ?? '',
  location: j.location,
  employmentType: j.employmentType,
  workModel: j.workModel,
  compensation: j.compensation ?? null,
  deadline: j.deadline ?? null,
  recruiterIds: j.recruiterIds ?? [],
  hiringManagerIds: j.hiringManagerIds ?? [],
});
export function JobEditorPage() {
  const { id } = useParams();
  const { can } = useSession();
  const q = useQuery({
    queryKey: ['org-job', id],
    queryFn: () => api.get<JobDto>(`/jobs/manage/${id}`),
    enabled: Boolean(id),
  });
  if (!id) return <Editor key="new" job={null} />;
  return (
    <QueryView query={q}>
      {(j) =>
        can('jobs.write') && j.status !== 'archived' ? (
          <Editor key={`${j.id}:${j.version}`} job={j} />
        ) : (
          <ReadOnly job={j} />
        )
      }
    </QueryView>
  );
}
const ReadOnly = ({ job }: { job: JobDto }) => (
  <>
    <PageHeader title={job.title} description={`${job.department}, ${job.location}`} />
    <Card className="p-6">
      <SafeHtml html={job.descriptionHtml} />
      <p className="mt-4 text-sm">
        <strong>Required skills:</strong> {job.requiredSkills.join(', ') || 'None listed'}
      </p>
    </Card>
  </>
);
const numberOrNull = (v: unknown) =>
  v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);

function Editor({ job }: { job: JobDto | null }) {
  const { can } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api.get<MemberDto[]>('/organizations/current/members'),
  });
  const form = useForm<JobForm>({
    resolver: zodResolver(jobSchema) as never,
    defaultValues: job ? toForm(job) : BLANK,
  });
  const { register, control, formState, watch, setValue } = form;
  const { errors } = formState;
  const pay = watch('compensation');
  const setPay = (patch: Partial<NonNullable<JobForm['compensation']>>) => {
    const next = { currency: 'INR', period: 'year' as const, ...pay, ...patch };
    setValue('compensation', next.min === undefined && next.max === undefined ? null : next, { shouldDirty: true });
  };
  const save = useMutation({
    mutationFn: async ({ values, publish }: { values: JobForm; publish: boolean }) => {
      const saved = job
        ? await api.put<JobDto>(`/jobs/manage/${job.id}`, { ...values, version: job.version })
        : await api.post<JobDto>('/jobs/manage', values);
      try {
        return publish ? await api.post<JobDto>(`/jobs/manage/${saved.id}/status`, { status: 'published' }) : saved;
      } catch (e) {
        // The draft is safe even if it cannot be published yet.
        toast.error(`Saved as a draft. ${errorMessage(e)}`);
        return saved;
      }
    },
    onSuccess: (j, { publish }) => {
      if (!publish || j.status === 'published')
        toast.success(publish ? 'Job published' : j.status === 'draft' ? 'Draft saved' : 'Job saved');
      client.setQueryData(['org-job', j.id], j);
      for (const k of ['org-jobs', 'jobs']) void client.invalidateQueries({ queryKey: [k] });
      if (!job)
        void navigate(publish && j.status === 'published' ? '/recruiter/jobs' : `/recruiter/jobs/${j.id}`, {
          replace: true,
        });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = (publish: boolean) =>
    void form.handleSubmit(
      (values) => save.mutate({ values, publish }),
      () => toast.error('Some fields need attention'),
    )();
  const people = (name: 'recruiterIds' | 'hiringManagerIds', label: string, filter: (m: MemberDto) => boolean) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => {
        const value = field.value ?? [];
        const options = members.data?.filter(filter) ?? [];
        return (
          <fieldset className="grid content-start gap-2">
            <legend className="mb-2 text-sm font-semibold">{label}</legend>
            {options.length === 0 && (
              <p className="text-sm text-muted">Nobody has this role yet. Invite people from the Team page.</p>
            )}
            {options.map((m) => (
              <Checkbox
                key={m.userId}
                label={m.name}
                checked={value.includes(m.userId)}
                onCheckedChange={(on) =>
                  field.onChange(on ? [...value, m.userId] : value.filter((x) => x !== m.userId))
                }
              />
            ))}
          </fieldset>
        );
      }}
    />
  );
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <PageHeader
        title={job ? job.title : 'Create a job'}
        description={
          job?.status === 'published'
            ? 'This job is live. Saved changes show on the public page right away.'
            : undefined
        }
        actions={
          <>
            <Button
              type="submit"
              variant={job && job.status !== 'draft' ? 'primary' : 'secondary'}
              loading={save.isPending}
            >
              {job && job.status !== 'draft' ? 'Save changes' : 'Save draft'}
            </Button>
            {(!job || job.status === 'draft') && can('jobs.publish') && (
              <Button loading={save.isPending} onClick={() => submit(true)}>
                Publish job
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader title="Basics" />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Job title" required error={errors.title?.message}>
              <Input {...register('title')} />
            </Field>
            <Field label="Department" required error={errors.department?.message}>
              <Input {...register('department')} />
            </Field>
            <Field label="Location" required error={errors.location?.message}>
              <Input placeholder="Bengaluru" {...register('location')} />
            </Field>
            <Field label="Work model" required>
              <Select {...register('workModel')}>
                {Object.entries(WORK_MODEL_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Employment type" required>
              <Select {...register('employmentType')}>
                {Object.entries(EMPLOYMENT_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Application deadline"
              hint="Applications close at the end of this day."
              error={errors.deadline?.message}
            >
              <Input
                type="date"
                value={watch('deadline')?.slice(0, 10) ?? ''}
                onChange={(e) =>
                  setValue('deadline', e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : null, {
                    shouldDirty: true,
                  })
                }
              />
            </Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="The work" />
          <CardBody className="grid gap-4">
            <Controller
              control={control}
              name="descriptionHtml"
              render={({ field }) => (
                <div className="grid gap-1.5">
                  <span className="text-sm font-semibold">Job description</span>
                  <Suspense fallback={<SkeletonRows rows={3} className="p-0" />}>
                    <RichTextEditor
                      label="Job description"
                      value={field.value}
                      onChange={field.onChange}
                      invalid={Boolean(errors.descriptionHtml)}
                    />
                  </Suspense>
                  {errors.descriptionHtml && (
                    <p role="alert" className="text-xs font-semibold text-bad">
                      {errors.descriptionHtml.message}
                    </p>
                  )}
                </div>
              )}
            />
            <Controller
              control={control}
              name="responsibilities"
              render={({ field }) => (
                <Field
                  label="Responsibilities"
                  hint="One on each line."
                  error={
                    errors.responsibilities?.message ??
                    (errors.responsibilities as { message?: string }[] | undefined)?.find?.(Boolean)?.message
                  }
                >
                  <Textarea
                    rows={5}
                    defaultValue={field.value.join('\n')}
                    onChange={(e) =>
                      field.onChange(
                        e.target.value
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      )
                    }
                  />
                </Field>
              )}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Requirements"
            description="Skills are compared with each resume. List only what the job really needs."
          />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Controller
              control={control}
              name="requiredSkills"
              render={({ field }) => (
                <Field
                  label="Required technical skills"
                  hint="Press Enter after each one."
                  error={errors.requiredSkills?.message}
                >
                  <TagInput value={field.value} onChange={field.onChange} />
                </Field>
              )}
            />
            <Controller
              control={control}
              name="preferredSkills"
              render={({ field }) => (
                <Field label="Preferred technical skills" error={errors.preferredSkills?.message}>
                  <TagInput value={field.value} onChange={field.onChange} />
                </Field>
              )}
            />
            {job && (
              <Suggestions
                job={job}
                onAdd={(skill, req) => {
                  const key = req === 'required' ? 'requiredSkills' : 'preferredSkills';
                  setValue(key, [...form.getValues(key), skill], { shouldDirty: true });
                }}
              />
            )}
            <Field label="Minimum years" required error={errors.minExperience?.message}>
              <Input type="number" min={0} max={50} {...register('minExperience')} />
            </Field>
            <Field label="Maximum years" error={errors.maxExperience?.message}>
              <Input type="number" min={0} max={50} {...register('maxExperience', { setValueAs: numberOrNull })} />
            </Field>
            <Field label="Education" className="sm:col-span-2" error={errors.education?.message}>
              <Input {...register('education')} />
            </Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Pay" description="Leave this empty if you do not want to state it." />
          <CardBody className="grid gap-4 sm:grid-cols-4">
            <Field label="From">
              <Input
                type="number"
                min={0}
                value={String(pay?.min ?? '')}
                onChange={(e) => setPay({ min: numberOrNull(e.target.value) ?? undefined })}
              />
            </Field>
            <Field label="To" error={errors.compensation?.max?.message}>
              <Input
                type="number"
                min={0}
                value={String(pay?.max ?? '')}
                onChange={(e) => setPay({ max: numberOrNull(e.target.value) ?? undefined })}
              />
            </Field>
            <Field label="Currency" required>
              <Select
                value={pay?.currency ?? 'INR'}
                disabled={!pay}
                onChange={(e) => setPay({ currency: e.target.value })}
              >
                {['INR', 'USD', 'EUR', 'GBP', 'SGD', 'AED'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field label="Per" required>
              <Select
                value={pay?.period ?? 'year'}
                disabled={!pay}
                onChange={(e) => setPay({ period: e.target.value as 'year' })}
              >
                <option value="year">Year</option>
                <option value="month">Month</option>
                <option value="hour">Hour</option>
              </Select>
            </Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Hiring team" description="Hiring managers chosen here can see this job’s applications." />
          <CardBody className="grid gap-6 sm:grid-cols-2">
            {people('recruiterIds', 'Recruiters', (m) => m.role !== 'hiring_manager')}
            {people('hiringManagerIds', 'Hiring managers', (m) => m.role === 'hiring_manager')}
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
type Suggestion = { skill: string; requirement: 'required' | 'preferred'; evidence: string };
function Suggestions({ job, onAdd }: { job: JobDto; onAdd: (skill: string, r: Suggestion['requirement']) => void }) {
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const ask = useMutation({
    mutationFn: () =>
      api.post<{ provider: string; suggestions: Suggestion[] }>(`/jobs/manage/${job.id}/criteria/suggestions`),
    onSuccess: (r) => setItems(r.suggestions),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="grid gap-3 sm:col-span-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" loading={ask.isPending} onClick={() => ask.mutate()}>
          Find skills in the description
        </Button>
        <MockBadge show={ask.data?.provider === 'mock'} />
        <span className="text-sm text-muted">Reads the last saved version. Nothing is added until you choose it.</span>
      </div>
      {items &&
        (items.length === 0 ? (
          <Notice>No other skills were found in the description.</Notice>
        ) : (
          <ul className="grid gap-2 text-sm">
            {items.map((s) => (
              <li key={s.skill} className="flex flex-wrap items-center gap-2">
                <Badge>{s.skill}</Badge>
                <span className="min-w-0 flex-1 truncate text-muted">“{s.evidence}”</span>
                {(['required', 'preferred'] as const).map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={s.requirement === r ? 'primary' : 'secondary'}
                    onClick={() => {
                      onAdd(s.skill, r);
                      setItems(items.filter((x) => x !== s));
                    }}
                  >
                    Add as {r}
                  </Button>
                ))}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
