import {
  AVAILABILITY_LABELS,
  DECISION_STAGES,
  FEEDBACK_RECOMMENDATIONS,
  RECOMMENDATION_LABELS,
  STAGE_LABELS,
  type AnalysisDto,
  type ApplicationCard,
  type ApplicationDetail,
  type FeedbackRecommendation,
  type InterviewDto,
  type MemberDto,
  type Stage,
} from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
  SkeletonRows,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@talentflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { AiNotice, AnalysisView, MockBadge } from '@/components/analysis';
import { PageHeader, QueryView, StageBadge, Timeline } from '@/components/common';
import { FileLine } from '@/components/files';
import { InterviewItem, ScheduleDialog } from '@/components/interviews';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatDate, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';

export function ApplicationPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['application', id],
    queryFn: () => api.get<ApplicationDetail>(`/applications/${id}`),
  });
  return <QueryView query={q}>{(a) => <Detail a={a} />}</QueryView>;
}
function Detail({ a }: { a: ApplicationDetail }) {
  const { can } = useSession();
  const client = useQueryClient();
  const [decision, setDecision] = useState<Stage | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [messaging, setMessaging] = useState(false);
  const refresh = () => {
    for (const k of ['application', 'applications', 'interviews']) void client.invalidateQueries({ queryKey: [k] });
  };
  const move = useMutation({
    mutationFn: (v: { stage: Stage; reason?: string; confirm?: boolean }) =>
      api.post(`/applications/${a.id}/stage`, { ...v, expectedVersion: a.version }),
    onSuccess: (_d, v) => {
      toast.success(`Moved to ${STAGE_LABELS[v.stage].toLowerCase()}`);
      setDecision(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) setDecision(null);
    },
    onSettled: refresh,
  });
  const interviews = useQuery({
    queryKey: ['interviews', 'application', a.id],
    queryFn: () => api.get<InterviewDto[]>(`/interviews?applicationId=${a.id}`),
  });
  const open = !['hired', 'rejected', 'withdrawn'].includes(a.stage);
  const c = a.candidate;
  return (
    <>
      <PageHeader
        title={c.name}
        description={
          <>
            {c.headline ? `${c.headline}, ` : ''}applied for{' '}
            <strong className="font-semibold text-ink">{a.jobTitle}</strong> {timeAgo(a.submittedAt)}
          </>
        }
        actions={
          <>
            {can('communications.send') && (
              <Button variant="secondary" onClick={() => setMessaging(true)}>
                Message
              </Button>
            )}
            {can('interviews.schedule') && open && (
              <Button variant="secondary" onClick={() => setScheduling(true)}>
                Schedule interview
              </Button>
            )}
            {a.allowedTransitions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button loading={move.isPending}>Change stage</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {a.allowedTransitions.map((s) => (
                    <DropdownMenuItem
                      key={s}
                      onSelect={() => (DECISION_STAGES.includes(s) ? setDecision(s) : move.mutate({ stage: s }))}
                    >
                      {STAGE_LABELS[s]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_21rem]">
        <Tabs defaultValue="evidence" className="min-w-0">
          <TabsList aria-label="Application sections">
            <TabsTrigger value="evidence">Evidence</TabsTrigger>
            <TabsTrigger value="profile">Profile and files</TabsTrigger>
            <TabsTrigger value="interviews">
              Interviews{interviews.data?.length ? ` (${interviews.data.length})` : ''}
            </TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
          </TabsList>
          <TabsContent value="evidence">
            <EvidenceTab id={a.id} canCorrect={can('notes.write')} />
          </TabsContent>
          <TabsContent value="profile">
            <ProfileTab a={a} />
          </TabsContent>
          <TabsContent value="interviews">
            <Card>
              <QueryView
                query={interviews}
                empty={{
                  when: (d) => d.length === 0,
                  title: 'No interviews yet',
                  action: can('interviews.schedule') && open && (
                    <Button size="sm" onClick={() => setScheduling(true)}>
                      Schedule interview
                    </Button>
                  ),
                }}
              >
                {(d) => (
                  <ul>
                    {d.map((i) => (
                      <InterviewItem key={i.id} interview={i} showCandidate={false} />
                    ))}
                  </ul>
                )}
              </QueryView>
            </Card>
          </TabsContent>
          <TabsContent value="activity">
            <div className="grid gap-6">
              {can('notes.write') && <NoteForm id={a.id} onDone={refresh} />}
              <Card>
                <CardHeader title="History" />
                <CardBody>
                  <Timeline entries={a.timeline} />
                </CardBody>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
        <div className="grid gap-6">
          <Card>
            <dl className="divide-y divide-line text-sm">
              <Fact label="Stage">
                <StageBadge stage={a.stage} />
              </Fact>
              <Fact label="Recruiter">
                <AssignRecruiter a={a} editable={can('applications.assign')} onDone={refresh} />
              </Fact>
              <Fact label="Email">
                <a className="break-all text-brand underline" href={`mailto:${c.email}`}>
                  {c.email}
                </a>
              </Fact>
              {c.phone && <Fact label="Phone">{c.phone}</Fact>}
              {c.location && <Fact label="Location">{c.location}</Fact>}
              <Fact label="Experience">{c.yearsExperience} years, stated by the candidate</Fact>
              <Fact label="Available">{AVAILABILITY_LABELS[c.availability]}</Fact>
              <Fact label="Applied">{formatDate(a.submittedAt)}</Fact>
            </dl>
          </Card>
          <Recommendation a={a} editable={can('applications.decide')} onDone={refresh} />
          <Related id={a.id} />
        </div>
      </div>
      {decision && (
        <ConfirmDialog
          open
          onOpenChange={() => setDecision(null)}
          title={`${decision === 'rejected' ? 'Reject' : decision === 'hired' ? 'Mark as hired:' : 'Extend an offer to'} ${c.name}${decision === 'hired' ? '' : '?'}`}
          description="This is a hiring decision, so it needs a person to confirm it. The candidate is notified. Your name and reason are recorded, and the reason is not shown to the candidate."
          confirmLabel={
            { rejected: 'Reject candidate', hired: 'Mark as hired', offer_extended: 'Extend offer' }[
              decision as 'hired'
            ]
          }
          reasonLabel="Reason"
          danger={decision === 'rejected'}
          loading={move.isPending}
          onConfirm={(reason) => move.mutate({ stage: decision, reason, confirm: true })}
        />
      )}
      {scheduling && (
        <ScheduleDialog
          applicationId={a.id}
          candidateName={c.name}
          onClose={() => {
            setScheduling(false);
            refresh();
          }}
        />
      )}
      {messaging && (
        <MessageDialog
          a={a}
          onClose={() => {
            setMessaging(false);
            refresh();
          }}
        />
      )}
    </>
  );
}
const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[6.5rem_1fr] items-center gap-3 px-5 py-2.5">
    <dt className="text-muted">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
);

function EvidenceTab({ id, canCorrect }: { id: string; canCorrect: boolean }) {
  const client = useQueryClient();
  const key = ['application-analysis', id];
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      api.get<AnalysisDto>(`/resume-analysis/applications/${id}`).catch((e) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }),
    refetchInterval: (s) => (['queued', 'processing'].includes(s.state.data?.status ?? '') ? 3000 : false),
  });
  const rerun = useMutation({
    mutationFn: () => api.post(`/resume-analysis/applications/${id}/rerun`),
    onSuccess: () => void client.invalidateQueries({ queryKey: key }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="grid gap-5">
      <AiNotice audience="staff" />
      <QueryView query={q}>
        {(a) =>
          a === null ? (
            <Card>
              <EmptyState title="No comparison for this application">
                Resume comparison was turned off for your organization when this person applied.
              </EmptyState>
            </Card>
          ) : ['queued', 'processing'].includes(a.status) ? (
            <>
              <p role="status" className="text-sm">
                The resume is being compared with the job.
              </p>
              <SkeletonRows />
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <MockBadge show={a.isMock} />
                {canCorrect && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="ml-auto"
                    loading={rerun.isPending}
                    onClick={() => rerun.mutate()}
                  >
                    Compare again
                  </Button>
                )}
              </div>
              {a.status === 'failed' ? (
                <Notice tone="warn" title="This comparison could not be made">
                  {a.statusReason}. Open the resume file to review it yourself.
                </Notice>
              ) : (
                <Card className="overflow-hidden">
                  <AnalysisView
                    analysis={a}
                    onOverride={
                      canCorrect
                        ? async (v) => {
                            try {
                              client.setQueryData(
                                key,
                                await api.put<AnalysisDto>(`/resume-analysis/applications/${id}/override`, v),
                              );
                              toast.success('Correction saved');
                            } catch (e) {
                              toast.error(errorMessage(e));
                              throw e;
                            }
                          }
                        : undefined
                    }
                  />
                </Card>
              )}
            </>
          )
        }
      </QueryView>
    </div>
  );
}
function ProfileTab({ a }: { a: ApplicationDetail }) {
  const p = a.profile;
  const links = [
    ['GitHub', p.githubUrl],
    ['LinkedIn', p.linkedinUrl],
    ['Portfolio', p.portfolioUrl],
  ].filter(([, u]) => u) as [string, string][];
  const files = [a.resumeFile, ...a.supportingFiles].filter((f) => f !== null);
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader title="Files" />
        <CardBody className="grid gap-4">
          {files.length ? (
            files.map((f) => <FileLine key={f.id} file={f} staff />)
          ) : (
            <p className="text-sm text-muted">The files are no longer available.</p>
          )}
        </CardBody>
      </Card>
      {a.coverLetter && (
        <Card>
          <CardHeader title="Cover letter" />
          <CardBody className="max-w-prose text-sm leading-relaxed whitespace-pre-line">{a.coverLetter}</CardBody>
        </Card>
      )}
      <Card>
        <CardHeader title="Profile when they applied" />
        <CardBody className="grid gap-6 text-sm">
          {p.summary && <p className="max-w-prose leading-relaxed">{p.summary}</p>}
          <Block title="Skills" show={a.candidate.skills.length}>
            <ul className="flex flex-wrap gap-1.5">
              {a.candidate.skills.map((s) => (
                <li key={s}>
                  <Badge>{s}</Badge>
                </li>
              ))}
            </ul>
          </Block>
          <Block title="Work experience" show={p.experience.length}>
            {p.experience.map((e, i) => (
              <div key={i} className="mb-3">
                <p className="font-semibold">
                  {e.title}, {e.company}
                </p>
                <p className="text-muted">{[e.startDate, e.endDate].filter(Boolean).join(' to ')}</p>
                <p className="mt-1 max-w-prose whitespace-pre-line">{e.description}</p>
              </div>
            ))}
          </Block>
          <Block title="Education" show={p.education.length}>
            {p.education.map((e, i) => (
              <p key={i}>{[e.degree, e.field, e.institution, e.endYear].filter(Boolean).join(', ')}</p>
            ))}
          </Block>
          <Block title="Projects" show={p.projects.length}>
            {p.projects.map((e, i) => (
              <p key={i} className="mb-1">
                <strong className="font-semibold">{e.name}.</strong> {e.description}{' '}
                {e.url && (
                  <a className="text-brand underline" href={e.url} target="_blank" rel="noreferrer nofollow">
                    Open
                  </a>
                )}
              </p>
            ))}
          </Block>
          <Block title="Certifications" show={p.certifications.length}>
            {p.certifications.map((e, i) => (
              <p key={i}>{[e.name, e.issuer].filter(Boolean).join(', ')}</p>
            ))}
          </Block>
          <Block title="Links" show={links.length}>
            <ul className="flex gap-4">
              {links.map(([l, u]) => (
                <li key={l}>
                  <a className="text-brand underline" href={u} target="_blank" rel="noreferrer nofollow">
                    {l}
                  </a>
                </li>
              ))}
            </ul>
          </Block>
        </CardBody>
      </Card>
    </div>
  );
}
const Block = ({ title, show, children }: { title: string; show: unknown; children: ReactNode }) =>
  show ? (
    <section>
      <h3 className="mb-1.5 font-bold">{title}</h3>
      {children}
    </section>
  ) : null;

function NoteForm({ id, onDone }: { id: string; onDone: () => void }) {
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api.post(`/applications/${id}/notes`, { body }),
    onSuccess: () => {
      setBody('');
      toast.success('Note added');
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-5">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="Internal note" required hint="Only your team can see notes. Keep them about the job.">
          <Textarea value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <Button type="submit" className="justify-self-start" loading={add.isPending} disabled={!body.trim()}>
          Add note
        </Button>
      </form>
    </Card>
  );
}
function AssignRecruiter({ a, editable, onDone }: { a: ApplicationDetail; editable: boolean; onDone: () => void }) {
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api.get<MemberDto[]>('/organizations/current/members'),
    enabled: editable,
  });
  const assign = useMutation({
    mutationFn: (recruiterId: string | null) => api.put(`/applications/${a.id}/recruiter`, { recruiterId }),
    onSuccess: () => {
      toast.success('Recruiter updated');
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!editable) return a.assignedRecruiter?.name ?? 'Nobody';
  return (
    <Select
      aria-label="Assigned recruiter"
      className="h-9"
      disabled={assign.isPending || !members.data}
      value={a.assignedRecruiter?.id ?? ''}
      onChange={(e) => assign.mutate(e.target.value || null)}
    >
      <option value="">Nobody</option>
      {members.data
        ?.filter((m) => m.role !== 'hiring_manager')
        .map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.name}
          </option>
        ))}
    </Select>
  );
}
function Recommendation({ a, editable, onDone }: { a: ApplicationDetail; editable: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<FeedbackRecommendation>(a.recommendation?.value ?? 'yes');
  const [rationale, setRationale] = useState(a.recommendation?.rationale ?? '');
  const save = useMutation({
    mutationFn: () => api.put(`/applications/${a.id}/recommendation`, { value, rationale }),
    onSuccess: () => {
      setOpen(false);
      toast.success('Recommendation recorded');
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader title="Hiring recommendation" />
      <CardBody className="grid justify-items-start gap-3 text-sm">
        {a.recommendation ? (
          <div>
            <p className="font-semibold">{RECOMMENDATION_LABELS[a.recommendation.value]}</p>
            <p className="mt-1 whitespace-pre-line">{a.recommendation.rationale}</p>
            <p className="mt-1 text-xs text-muted">
              {a.recommendation.byName}, {timeAgo(a.recommendation.at)}
            </p>
          </div>
        ) : (
          <p className="text-muted">
            Nobody has recorded one yet. It informs the decision and does not change the stage.
          </p>
        )}
        {editable && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            {a.recommendation ? 'Change' : 'Record recommendation'}
          </Button>
        )}
      </CardBody>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Hiring recommendation"
        size="sm"
        footer={
          <Button loading={save.isPending} disabled={!rationale.trim()} onClick={() => save.mutate()}>
            Save recommendation
          </Button>
        }
      >
        <div className="grid gap-4">
          <Field label="Should we hire this person?" required>
            <Select value={value} onChange={(e) => setValue(e.target.value as FeedbackRecommendation)}>
              {FEEDBACK_RECOMMENDATIONS.map((r) => (
                <option key={r} value={r}>
                  {RECOMMENDATION_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Why" required hint="Refer to job requirements and what you saw.">
            <Textarea rows={4} maxLength={2000} value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}
function Related({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['applications', 'related', id],
    queryFn: () => api.get<ApplicationCard[]>(`/applications/${id}/related`),
  });
  if (!q.data?.length) return null;
  return (
    <Card>
      <CardHeader title="Also applied for" />
      <ul className="grid gap-2 px-5 pb-5 text-sm">
        {q.data.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2">
            <Link to={`/recruiter/applications/${x.id}`} className="font-semibold hover:text-brand hover:underline">
              {x.jobTitle}
            </Link>
            <StageBadge stage={x.stage} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
function MessageDialog({ a, onClose }: { a: ApplicationDetail; onClose: () => void }) {
  const [subject, setSubject] = useState(`Your application for ${a.jobTitle}`);
  const [body, setBody] = useState('');
  const send = useMutation({
    mutationFn: () => api.post(`/applications/${a.id}/messages`, { subject, body }),
    onSuccess: () => {
      toast.success('Message sent');
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={`Message ${a.candidate.name}`}
      description="They get it in the app and by email, depending on their settings."
      footer={
        <Button loading={send.isPending} disabled={!subject.trim() || !body.trim()} onClick={() => send.mutate()}>
          Send message
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="Subject" required>
          <Input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Message" required>
          <Textarea rows={7} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
