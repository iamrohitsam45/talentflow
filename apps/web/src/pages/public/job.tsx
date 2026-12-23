import { zodResolver } from '@hookform/resolvers/zod';
import {
  EMPLOYMENT_LABELS,
  WORK_MODEL_LABELS,
  type CandidateApplicationDto,
  type FileAssetDto,
  type JobDto,
  type ResumeDto,
} from '@talentflow/shared-types';
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Select, Textarea, toast } from '@talentflow/ui';
import { applySchema } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { AiNotice } from '@/components/analysis';
import { QueryView, SafeHtml, useTitle } from '@/components/common';
import { FileDrop, FileStatusBadge } from '@/components/files';
import { SaveJobButton } from '@/components/jobs';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { experienceRange, formatDate, formatPay } from '@/lib/format';

export function JobPage() {
  const { id = '' } = useParams();
  const { status } = useAuth();
  const { pathname } = useLocation();
  const inApp = pathname.startsWith('/candidate');
  const job = useQuery({
    queryKey: ['jobs', 'detail', id, status],
    queryFn: () => api.get<JobDto>(`/jobs/${id}`),
    enabled: status !== 'loading',
  });
  return (
    <div className={inApp ? undefined : 'mx-auto max-w-6xl px-4 py-10 sm:px-6'}>
      <QueryView query={job}>{(j) => <JobDetail job={j} />}</QueryView>
    </div>
  );
}
function JobDetail({ job }: { job: JobDto }) {
  useTitle(job.title);
  const { status } = useAuth();
  const { pathname } = useLocation();
  const [applying, setApplying] = useState(new URLSearchParams(useLocation().search).has('apply'));
  const pay = formatPay(job.compensation);
  const expired = Boolean(job.deadline && new Date(job.deadline) < new Date());
  const open = job.status === 'published' && !expired;
  const facts: [string, string | null | undefined][] = [
    ['Location', `${job.location} (${WORK_MODEL_LABELS[job.workModel].toLowerCase()})`],
    ['Type', EMPLOYMENT_LABELS[job.employmentType]],
    ['Experience', experienceRange(job)],
    ['Pay', pay ?? 'Not stated by the employer'],
    ['Education', job.education],
    ['Apply by', job.deadline ? formatDate(job.deadline) : 'Open until filled'],
  ];
  const action = job.applied ? (
    <Badge tone="good" className="px-3 py-2 text-sm">
      You applied for this job
    </Badge>
  ) : !open ? (
    <Badge tone="outline" className="px-3 py-2 text-sm">
      Applications are closed
    </Badge>
  ) : status === 'signed-in' ? (
    <Button size="lg" onClick={() => setApplying(true)}>
      Apply for this job
    </Button>
  ) : (
    <Button asChild size="lg">
      <Link to={`/sign-in?next=${encodeURIComponent(`${pathname}?apply`)}`}>Sign in to apply</Link>
    </Button>
  );
  return (
    <article>
      <header className="mb-8 flex flex-wrap items-start justify-between gap-5">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{job.title}</h1>
          <p className="mt-2 text-lg text-muted">
            {job.organizationName}, {job.department}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SaveJobButton job={job} />
          {action}
        </div>
      </header>
      <div className="grid items-start gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="grid gap-8">
          <SafeHtml html={job.descriptionHtml} />
          {job.responsibilities.length > 0 && (
            <section>
              <h2 className="mb-2 text-lg font-bold">What you will do</h2>
              <ul className="grid max-w-prose list-disc gap-1.5 pl-5 leading-relaxed">
                {job.responsibilities.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="grid gap-4">
            <SkillList title="Required skills" skills={job.requiredSkills} />
            <SkillList title="Nice to have" skills={job.preferredSkills} />
          </section>
        </div>
        <Card>
          <dl className="divide-y divide-line text-sm">
            {facts.map(([k, v]) =>
              v ? (
                <div key={k} className="px-5 py-3">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </Card>
      </div>
      {applying && status === 'signed-in' && open && !job.applied && (
        <ApplyDialog job={job} onClose={() => setApplying(false)} />
      )}
    </article>
  );
}
const SkillList = ({ title, skills }: { title: string; skills: string[] }) =>
  skills.length ? (
    <div>
      <h2 className="mb-2 text-lg font-bold">{title}</h2>
      <ul className="flex flex-wrap gap-2">
        {skills.map((s) => (
          <li key={s}>
            <Badge className="px-2.5 py-1 text-sm">{s}</Badge>
          </li>
        ))}
      </ul>
    </div>
  ) : null;

function ApplyDialog({ job, onClose }: { job: JobDto; onClose: () => void }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  // The same key for every retry of this form, so a dropped connection cannot apply twice.
  const idempotencyKey = useRef(crypto.randomUUID());
  const resumes = useQuery({ queryKey: ['resumes'], queryFn: () => api.get<ResumeDto[]>('/resumes') });
  const ready = resumes.data?.filter((r) => r.file.status === 'clean') ?? [];
  const waiting = resumes.data?.some((r) => r.file.status === 'quarantined');
  const [extra, setExtra] = useState<FileAssetDto[]>([]);
  // Reuses the ['files'] key, which live updates refresh when a scan finishes.
  const extraStatus = useQuery({
    queryKey: ['files', 'supporting'],
    queryFn: () => api.get<FileAssetDto[]>('/files?kind=supporting'),
    enabled: extra.length > 0,
  });
  const attached = extra.map((f) => extraStatus.data?.find((x) => x.id === f.id) ?? f);
  const form = useForm({
    resolver: zodResolver(applySchema),
    defaultValues: {
      jobId: job.id,
      resumeId: '',
      supportingFileIds: [] as string[],
      coverLetter: '',
      aiNoticeAcknowledged: false as unknown as true,
    },
  });
  const { errors } = form.formState;
  const primary = ready.find((r) => r.isPrimary) ?? ready[0];
  const selected = form.watch('resumeId') || primary?.id || '';
  const apply = useMutation({
    mutationFn: (v: object) =>
      api.post<CandidateApplicationDto>('/applications', v, { 'Idempotency-Key': idempotencyKey.current }),
    onSuccess: (a) => {
      toast.success('Application sent');
      void client.invalidateQueries();
      void navigate(`/candidate/applications/${a.id}`);
    },
    onError: (e) => {
      idempotencyKey.current = crypto.randomUUID();
      toast.error(errorMessage(e));
    },
  });
  const submit = form.handleSubmit((v) => apply.mutate({ ...v, supportingFileIds: attached.map((f) => f.id) }));
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={`Apply for ${job.title}`}
      description="The employer gets your profile as it is now, and the resume you choose."
      footer={
        ready.length > 0 && (
          <Button
            loading={apply.isPending}
            disabled={attached.some((f) => f.status !== 'clean')}
            onClick={() => {
              form.setValue('resumeId', selected);
              void submit();
            }}
          >
            Send application
          </Button>
        )
      }
    >
      <QueryView query={resumes}>
        {() =>
          ready.length === 0 ? (
            <EmptyState
              title={waiting ? 'Your resume is being checked' : 'Add a resume first'}
              action={
                <Button asChild>
                  <Link to="/candidate/resumes">Go to resumes</Link>
                </Button>
              }
            >
              {waiting
                ? 'The security check usually takes a few seconds. This will update by itself.'
                : 'Upload a PDF or DOCX, then come back to apply.'}
            </EmptyState>
          ) : (
            <form className="grid gap-5" onSubmit={(e) => e.preventDefault()}>
              <Field label="Resume" required error={errors.resumeId?.message}>
                <Select value={selected} onChange={(e) => form.setValue('resumeId', e.target.value)}>
                  {ready.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Cover letter" error={errors.coverLetter?.message}>
                <Textarea rows={5} {...form.register('coverLetter')} />
              </Field>
              <div className="grid gap-2">
                {attached.map((f) => (
                  <div key={f.id} className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate">{f.filename}</span>
                    <FileStatusBadge status={f.status} />
                    <Button variant="ghost" size="sm" onClick={() => setExtra(extra.filter((x) => x.id !== f.id))}>
                      Remove
                    </Button>
                  </div>
                ))}
                {attached.length < 5 && (
                  <FileDrop
                    kind="supporting"
                    label="Add a supporting document (optional)"
                    onUploaded={(r) => setExtra((x) => (x.some((f) => f.id === r.file.id) ? x : [...x, r.file]))}
                  />
                )}
              </div>
              <AiNotice audience="candidate" />
              <Controller
                control={form.control}
                name="aiNoticeAcknowledged"
                render={({ field }) => (
                  <Checkbox
                    label="I have read how AI is used"
                    checked={Boolean(field.value)}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                )}
              />
              {errors.aiNoticeAcknowledged && (
                <p role="alert" className="-mt-3 text-xs font-semibold text-bad">
                  {errors.aiNoticeAcknowledged.message}
                </p>
              )}
            </form>
          )
        }
      </QueryView>
    </Dialog>
  );
}
