import type { AnalysisDto, ExtractedResume, JobDto, ResumeDto, ResumeStatus } from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Evidence,
  Field,
  Input,
  Notice,
  Select,
  SkeletonRows,
  TagInput,
  Textarea,
  toast,
  type BadgeTone,
} from '@talentflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AiNotice, AnalysisView, MockBadge } from '@/components/analysis';
import { PageHeader, QueryView, useDebounced } from '@/components/common';
import { FileDrop, FileLine } from '@/components/files';
import { api, errorMessage, query } from '@/lib/api';
import { formatDateTime, timeAgo } from '@/lib/format';
import type { UploadResult } from '@/lib/upload';

const STATUS: Record<ResumeStatus, { label: string; tone: BadgeTone }> = {
  uploaded: { label: 'Waiting to be read', tone: 'neutral' },
  processing: { label: 'Being read', tone: 'neutral' },
  needs_review: { label: 'Ready for your review', tone: 'warn' },
  confirmed: { label: 'Confirmed by you', tone: 'good' },
  failed: { label: 'Could not finish', tone: 'bad' },
};
const busy = (r?: ResumeDto) => r?.status === 'uploaded' || r?.status === 'processing';
/** Live updates arrive by socket. Polling while work is pending covers a blocked connection. */
const useResumes = () =>
  useQuery({
    queryKey: ['resumes'],
    queryFn: () => api.get<ResumeDto[]>('/resumes'),
    refetchInterval: (q) => (q.state.data?.some(busy) ? 4000 : false),
  });

export function ResumesPage() {
  const q = useResumes();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['resumes'] });
  const [removing, setRemoving] = useState<ResumeDto | null>(null);
  const [replacing, setReplacing] = useState<ResumeDto | null>(null);
  const act = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => {
      setRemoving(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const add = async ({ file }: UploadResult) => {
    await api.post('/resumes', { fileId: file.id, ...(replacing ? { replaceResumeId: replacing.id } : {}) });
    toast.success(replacing ? 'Resume replaced' : 'Resume uploaded');
    setReplacing(null);
    await refresh();
  };
  return (
    <>
      <PageHeader
        title="Resumes"
        description="Keep more than one version and choose which to send with each application."
      />
      <div className="grid gap-6">
        {replacing && (
          <Notice title={`Replacing “${replacing.label}”`}>
            Upload the new version below.{' '}
            <Button variant="link" size="sm" onClick={() => setReplacing(null)}>
              Keep the current one
            </Button>
          </Notice>
        )}
        <FileDrop kind="resume" label={replacing ? 'Upload the new version' : 'Upload a resume'} onUploaded={add} />
        <QueryView
          query={q}
          empty={{
            when: (d) => d.length === 0,
            title: 'No resumes yet',
            body: 'After you upload one, you can check the details that were read from it.',
          }}
        >
          {(d) => (
            <ul className="grid gap-4">
              {d.map((r) => (
                <li key={r.id}>
                  <Card>
                    <CardHeader
                      title={r.label}
                      description={r.statusReason ?? `Added ${timeAgo(r.createdAt)}`}
                      action={
                        <div className="flex gap-2">
                          {r.isPrimary && <Badge tone="brand">Main resume</Badge>}
                          <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                        </div>
                      }
                    />
                    <CardBody className="grid gap-4">
                      <FileLine file={r.file} />
                      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                        {!busy(r) && (
                          <Button asChild size="sm" variant={r.status === 'needs_review' ? 'primary' : 'secondary'}>
                            <Link to={`/candidate/resumes/${r.id}`}>
                              {r.status === 'needs_review' ? 'Review details' : 'Edit details'}
                            </Link>
                          </Button>
                        )}
                        {r.status === 'failed' && r.file.status === 'clean' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => act.mutate(() => api.post(`/resumes/${r.id}/retry`))}
                          >
                            Read again
                          </Button>
                        )}
                        {!r.isPrimary && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => act.mutate(() => api.post(`/resumes/${r.id}/primary`))}
                          >
                            Make main resume
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setReplacing(r);
                            window.scrollTo({ top: 0 });
                          }}
                        >
                          Replace
                        </Button>
                        <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRemoving(r)}>
                          <Trash2 aria-hidden /> Delete
                        </Button>
                      </div>
                    </CardBody>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <AiNotice audience="candidate" />
      </div>
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={() => setRemoving(null)}
        title={`Delete “${removing?.label}”?`}
        description="The file and everything read from it are removed. This cannot be undone."
        confirmLabel="Delete resume"
        danger
        loading={act.isPending}
        onConfirm={() => removing && act.mutate(() => api.delete(`/resumes/${removing.id}`))}
      />
    </>
  );
}

const EMPTY: ExtractedResume = {
  skills: [],
  employment: [],
  education: [],
  certifications: [],
  projects: [],
  accomplishments: [],
  statedExperienceYears: null,
};
export function ResumePage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['resumes', id],
    queryFn: () => api.get<ResumeDto>(`/resumes/${id}`),
    refetchInterval: (s) => (busy(s.state.data) ? 3000 : false),
  });
  return (
    <QueryView query={q}>
      {(r) =>
        busy(r) ? (
          <>
            <PageHeader title={r.label} description="Your resume is being read. This page updates by itself." />
            <SkeletonRows />
          </>
        ) : (
          <ResumeEditor key={r.correctedAt ?? r.status} resume={r} />
        )
      }
    </QueryView>
  );
}
type ListKey = 'employment' | 'education' | 'projects' | 'certifications';
function ResumeEditor({ resume: r }: { resume: ResumeDto }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [data, setData] = useState<ExtractedResume>(r.extracted ?? EMPTY);
  const [toProfile, setToProfile] = useState(!r.correctedAt);
  const save = useMutation({
    mutationFn: () => api.put(`/resumes/${r.id}/extracted`, { extracted: data, applyToProfile: toProfile }),
    onSuccess: () => {
      toast.success('Details confirmed');
      void client.invalidateQueries({ queryKey: ['resumes'] });
      void client.invalidateQueries({ queryKey: ['profile'] });
      void navigate('/candidate/resumes');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const update = (key: ListKey, i: number, patch: object) =>
    setData((d) => ({ ...d, [key]: d[key].map((x, n) => (n === i ? { ...x, ...patch } : x)) }));
  const remove = (key: ListKey, i: number) => setData((d) => ({ ...d, [key]: d[key].filter((_, n) => n !== i) }));
  const section = <K extends ListKey>(
    key: K,
    title: string,
    blank: ExtractedResume[K][number],
    fields: [string, string, boolean?][],
  ) => (
    <Card>
      <CardHeader
        title={title}
        action={
          <Button size="sm" variant="secondary" onClick={() => setData((d) => ({ ...d, [key]: [...d[key], blank] }))}>
            Add
          </Button>
        }
      />
      {data[key].length === 0 && (
        <CardBody className="text-sm text-muted">Nothing was found. Add an entry if something is missing.</CardBody>
      )}
      {data[key].map((item, i) => (
        <div key={i} className="border-t border-line px-5 py-4">
          <Source evidence={item.evidence} />
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([name, label, wide]) => {
              const value = String((item as unknown as Record<string, unknown>)[name] ?? '');
              const onChange = (e: { target: { value: string } }) => update(key, i, { [name]: e.target.value });
              return (
                <Field key={name} label={label} required className={wide ? 'sm:col-span-2' : undefined}>
                  {wide ? <Textarea value={value} onChange={onChange} /> : <Input value={value} onChange={onChange} />}
                </Field>
              );
            })}
          </div>
          <Button variant="ghost" size="sm" className="mt-2 -ml-3 text-bad" onClick={() => remove(key, i)}>
            <Trash2 aria-hidden /> Remove
          </Button>
        </div>
      ))}
    </Card>
  );
  return (
    <>
      <PageHeader
        title={r.label}
        description="This is what was read from your file. Correct anything that is wrong. Your version is the one that counts."
        actions={
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {r.correctedAt ? 'Save changes' : 'Confirm details'}
          </Button>
        }
      />
      <div className="grid gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <MockBadge show={r.aiProvider === 'mock'} />
          {r.droppedClaims > 0 && (
            <span className="text-sm text-muted">
              {r.droppedClaims} item(s) were discarded because the document does not back them up.
            </span>
          )}
        </div>
        {r.status === 'failed' && (
          <Notice tone="warn" title="Automatic reading did not finish">
            {r.statusReason}
          </Notice>
        )}
        {r.observations.length > 0 && (
          <Notice
            tone={r.observations.some((o) => o.severity === 'warning') ? 'warn' : 'neutral'}
            title="About the document"
          >
            <ul className="grid list-disc gap-1 pl-5">
              {r.observations.map((o) => (
                <li key={o.message}>{o.message}</li>
              ))}
            </ul>
          </Notice>
        )}
        <Card>
          <CardHeader title="Skills" />
          <CardBody className="grid gap-4 sm:grid-cols-[1fr_14rem]">
            <Field label="Technical skills" required>
              <TagInput
                value={data.skills.map((s) => s.value)}
                onChange={(v) =>
                  setData({
                    ...data,
                    skills: v.map((value) => data.skills.find((s) => s.value === value) ?? { value, evidence: '' }),
                  })
                }
              />
            </Field>
            <Field
              label="Years of experience"
              hint={
                data.statedExperienceYears?.evidence
                  ? `From: “${data.statedExperienceYears.evidence}”`
                  : 'Your resume does not state a total.'
              }
            >
              <Input
                type="number"
                min={0}
                max={60}
                value={data.statedExperienceYears?.years ?? ''}
                onChange={(e) =>
                  setData({
                    ...data,
                    statedExperienceYears:
                      e.target.value === ''
                        ? null
                        : { years: Number(e.target.value), evidence: data.statedExperienceYears?.evidence ?? '' },
                  })
                }
              />
            </Field>
          </CardBody>
        </Card>
        {section(
          'employment',
          'Work experience',
          { title: '', company: '', startDate: '', endDate: '', description: '', evidence: '' },
          [
            ['title', 'Title'],
            ['company', 'Company'],
            ['startDate', 'Start'],
            ['endDate', 'End'],
            ['description', 'What you did', true],
          ],
        )}
        {section('education', 'Education', { institution: '', degree: '', field: '', endYear: '', evidence: '' }, [
          ['institution', 'Institution'],
          ['degree', 'Degree'],
          ['field', 'Field of study'],
          ['endYear', 'Year finished'],
        ])}
        {section('projects', 'Projects', { name: '', description: '', url: '', evidence: '' }, [
          ['name', 'Name'],
          ['description', 'Description', true],
        ])}
        {section('certifications', 'Certifications', { name: '', issuer: '', evidence: '' }, [
          ['name', 'Name'],
          ['issuer', 'Issuer'],
        ])}
        {data.accomplishments.length > 0 && (
          <Card>
            <CardHeader title="Accomplishments" description="Lines with a measurable result." />
            <CardBody>
              <ul className="grid gap-2 text-sm">
                {data.accomplishments.map((a) => (
                  <li key={a.value}>
                    <Evidence>{a.value}</Evidence>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        )}
        <Checkbox
          label="Also update my profile with these details"
          checked={toProfile}
          onCheckedChange={(v) => setToProfile(v === true)}
        />
      </div>
    </>
  );
}
const Source = ({ evidence }: { evidence: string }): ReactNode =>
  evidence ? (
    <p className="mb-3 text-sm">
      Read from: <Evidence>{evidence}</Evidence>
    </p>
  ) : (
    <p className="mb-3 text-sm text-muted">Added by you</p>
  );

export function AnalysesPage() {
  const navigate = useNavigate();
  const resumes = useResumes();
  const [text, setText] = useState('');
  const q = useDebounced(text);
  const jobs = useQuery({
    queryKey: ['jobs', 'pick', q],
    queryFn: () => api.page<JobDto>(`/jobs${query({ q, pageSize: 50 })}`),
  });
  const analyses = useQuery({ queryKey: ['analyses'], queryFn: () => api.get<AnalysisDto[]>('/resume-analysis') });
  const [resumeId, setResume] = useState('');
  const [jobId, setJob] = useState('');
  const usable = resumes.data?.filter((r) => !busy(r) && r.file.status === 'clean') ?? [];
  const resume = resumeId || usable[0]?.id || '';
  const job = jobId || jobs.data?.items[0]?.id || '';
  const create = useMutation({
    mutationFn: () => api.post<AnalysisDto>('/resume-analysis', { resumeId: resume, jobId: job }),
    onSuccess: (a) => navigate(`/candidate/analysis/${a.id}`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader
        title="Resume analysis"
        description="See which skills your resume shows for a job. Only you can see these comparisons."
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader title="Compare a resume with a job" />
          <CardBody>
            {resumes.data && usable.length === 0 ? (
              <p className="text-sm">
                <Link to="/candidate/resumes" className="font-semibold text-brand underline">
                  Upload a resume
                </Link>{' '}
                to compare it with a job.
              </p>
            ) : (
              <form
                className="grid items-end gap-4 md:grid-cols-[1fr_1fr_1fr_auto]"
                onSubmit={(e) => {
                  e.preventDefault();
                  create.mutate();
                }}
              >
                <Field label="Resume" required>
                  <Select value={resume} onChange={(e) => setResume(e.target.value)}>
                    {usable.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Find a job">
                  <Input
                    type="search"
                    placeholder="Title or skill"
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      setJob('');
                    }}
                  />
                </Field>
                <Field label="Job" required>
                  <Select value={job} onChange={(e) => setJob(e.target.value)}>
                    {jobs.data?.items.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title}, {j.organizationName}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button type="submit" loading={create.isPending} disabled={!resume || !job}>
                  Compare
                </Button>
              </form>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Past comparisons" />
          <QueryView query={analyses} empty={{ when: (d) => d.length === 0, title: 'No comparisons yet' }}>
            {(d) => (
              <ul>
                {d.map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5"
                  >
                    <div>
                      <Link
                        to={`/candidate/analysis/${a.id}`}
                        className="font-semibold hover:text-brand hover:underline"
                      >
                        {a.jobTitle}
                      </Link>
                      <p className="text-sm text-muted">{formatDateTime(a.createdAt)}</p>
                    </div>
                    {a.status === 'completed' ? (
                      <span className="text-sm">
                        {a.coverage.requiredFound} of {a.coverage.requiredTotal} required skills mentioned
                      </span>
                    ) : (
                      <Badge>{a.status === 'failed' ? 'Failed' : 'In progress'}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </QueryView>
        </Card>
        <AiNotice audience="candidate" />
      </div>
    </>
  );
}
export function AnalysisPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['analyses', id],
    queryFn: () => api.get<AnalysisDto>(`/resume-analysis/${id}`),
    refetchInterval: (s) => (['queued', 'processing'].includes(s.state.data?.status ?? '') ? 3000 : false),
  });
  return (
    <QueryView query={q}>
      {(a) => (
        <>
          <PageHeader
            title={`Your resume and ${a.jobTitle}`}
            actions={
              <Button asChild>
                <Link to={`/candidate/jobs/${a.jobId}`}>View job</Link>
              </Button>
            }
          />
          <div className="grid gap-6">
            <MockBadge show={a.isMock && a.status === 'completed'} />
            {a.status === 'completed' ? (
              <Card className="overflow-hidden">
                <AnalysisView analysis={a} />
              </Card>
            ) : a.status === 'failed' ? (
              <Notice tone="bad" title="This comparison could not be made">
                {a.statusReason}
              </Notice>
            ) : (
              <SkeletonRows />
            )}
            <AiNotice audience="candidate" />
          </div>
        </>
      )}
    </QueryView>
  );
}
