import {
  AVAILABILITY_LABELS,
  INTERVIEW_TYPE_LABELS,
  TERMINAL_STAGES,
  type CandidateApplicationDto,
  type CandidateProfileDto,
  type InterviewDto,
  type JobDto,
  type ResumeDto,
} from '@talentflow/shared-types';
import { Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, Progress, toast } from '@talentflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader, QueryView, StageBadge, Timeline } from '@/components/common';
import { JobBrowser, JobRow } from '@/components/jobs';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';

const useApplications = () =>
  useQuery({ queryKey: ['my-applications'], queryFn: () => api.get<CandidateApplicationDto[]>('/applications/mine') });
const useInterviews = () =>
  useQuery({ queryKey: ['my-interviews'], queryFn: () => api.get<InterviewDto[]>('/interviews/mine') });
const isUpcoming = (i: InterviewDto) => i.status === 'scheduled' && new Date(i.endsAt) > new Date();
const More = ({ to, children }: { to: string; children: string }) => (
  <Link to={to} className="text-sm font-semibold text-brand underline-offset-4 hover:underline">
    {children}
  </Link>
);

function ApplicationRow({ a }: { a: CandidateApplicationDto }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-3.5 last:border-0">
      <div className="min-w-0">
        <Link to={`/candidate/applications/${a.id}`} className="font-semibold hover:text-brand hover:underline">
          {a.job.title}
        </Link>
        <p className="text-sm text-muted">
          {a.job.organizationName}, updated {timeAgo(a.stageChangedAt)}
        </p>
      </div>
      <StageBadge stage={a.stage} />
    </li>
  );
}
function InterviewRow({ i }: { i: InterviewDto }) {
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-4 last:border-0">
      <div className="min-w-56 flex-1">
        <p className="font-semibold">
          {INTERVIEW_TYPE_LABELS[i.type]} interview: {i.jobTitle}
        </p>
        <p className="text-sm">
          {formatDateTime(i.startsAt)}, {i.durationMinutes} minutes
        </p>
        <p className="text-sm text-muted">
          {i.organizationName}, with {i.interviewers.map((p) => p.name).join(', ')}
        </p>
        {i.cancelReason && <p className="text-sm text-muted">Reason: {i.cancelReason}</p>}
      </div>
      {i.status !== 'scheduled' && (
        <Badge tone={i.status === 'cancelled' ? 'bad' : 'good'}>
          {i.status === 'cancelled' ? 'Cancelled' : 'Completed'}
        </Badge>
      )}
      {isUpcoming(i) && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void api.download(`/interviews/mine/${i.id}/calendar`).catch((e) => toast.error(errorMessage(e)))
            }
          >
            <CalendarPlus aria-hidden /> Add to calendar
          </Button>
          {i.meetingUrl && (
            <Button asChild size="sm">
              <a href={i.meetingUrl} target="_blank" rel="noreferrer">
                Join meeting
              </a>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export function CandidateDashboard() {
  const { session } = useSession();
  const profile = useQuery({ queryKey: ['profile'], queryFn: () => api.get<CandidateProfileDto>('/candidates/me') });
  const applications = useApplications();
  const interviews = useInterviews();
  const saved = useQuery({ queryKey: ['jobs', 'saved'], queryFn: () => api.get<JobDto[]>('/jobs/saved') });
  const resumes = useQuery({ queryKey: ['resumes'], queryFn: () => api.get<ResumeDto[]>('/resumes') });
  const needsReview = resumes.data?.find((r) => r.status === 'needs_review');
  return (
    <>
      <PageHeader
        title={`Hello, ${session?.user.name.split(' ')[0] ?? ''}`}
        actions={
          <Button asChild>
            <Link to="/candidate/jobs">Find jobs</Link>
          </Button>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="grid gap-6">
          <Card>
            <CardHeader title="Interview invitations" action={<More to="/candidate/interviews">All interviews</More>} />
            <QueryView
              query={interviews}
              rows={2}
              empty={{
                when: (d) => !d.some(isUpcoming),
                title: 'No upcoming interviews',
                body: 'When a recruiter schedules one, it shows here with a link to join.',
              }}
            >
              {(d) => (
                <ul>
                  {d
                    .filter(isUpcoming)
                    .reverse()
                    .slice(0, 3)
                    .map((i) => (
                      <InterviewRow key={i.id} i={i} />
                    ))}
                </ul>
              )}
            </QueryView>
          </Card>
          <Card>
            <CardHeader
              title="Active applications"
              action={<More to="/candidate/applications">All applications</More>}
            />
            <QueryView
              query={applications}
              rows={3}
              empty={{
                when: (d) => !d.some((a) => !TERMINAL_STAGES.includes(a.stage)),
                title: 'No active applications',
                body: 'Find a job that suits you and apply with a saved resume.',
              }}
            >
              {(d) => (
                <ul>
                  {d
                    .filter((a) => !TERMINAL_STAGES.includes(a.stage))
                    .slice(0, 5)
                    .map((a) => (
                      <ApplicationRow key={a.id} a={a} />
                    ))}
                </ul>
              )}
            </QueryView>
          </Card>
          <Card>
            <CardHeader title="Recent activity" />
            <QueryView query={applications} rows={3} empty={{ when: (d) => d.length === 0, title: 'No activity yet' }}>
              {(d) => (
                <CardBody>
                  <Timeline
                    entries={d
                      .flatMap((a) =>
                        a.timeline.map((t) => ({ ...t, title: `${a.job.title}: ${t.title}`, body: undefined })),
                      )
                      .sort((a, b) => b.at.localeCompare(a.at))
                      .slice(0, 6)}
                  />
                </CardBody>
              )}
            </QueryView>
          </Card>
        </div>
        <div className="grid gap-6">
          <Card>
            <CardHeader title="Profile" action={<More to="/candidate/profile">Edit</More>} />
            <QueryView query={profile} rows={2}>
              {(p) => (
                <CardBody className="grid gap-3 text-sm">
                  <p>
                    <strong className="font-display text-2xl">{p.completion.percent}%</strong> complete
                  </p>
                  <Progress value={p.completion.percent} label="Profile completion" />
                  <p className="text-muted">
                    {p.completion.missing.length
                      ? `Still to add: ${p.completion.missing.join(', ').toLowerCase()}.`
                      : `Availability: ${AVAILABILITY_LABELS[p.availability].toLowerCase()}.`}
                  </p>
                </CardBody>
              )}
            </QueryView>
          </Card>
          <Card>
            <CardHeader title="Resume analysis" action={<More to="/candidate/analysis">Compare with a job</More>} />
            <CardBody className="text-sm">
              {needsReview ? (
                <p>
                  <Link to={`/candidate/resumes/${needsReview.id}`} className="font-semibold text-brand underline">
                    Check what was read from “{needsReview.label}”
                  </Link>{' '}
                  and correct anything that is wrong.
                </p>
              ) : resumes.data?.length ? (
                <p className="text-muted">
                  Your resume details are confirmed. Compare them with a job to see which skills it shows.
                </p>
              ) : (
                <p>
                  <Link to="/candidate/resumes" className="font-semibold text-brand underline">
                    Upload a resume
                  </Link>{' '}
                  to get started.
                </p>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Saved jobs" action={<More to="/candidate/saved">All saved</More>} />
            <QueryView
              query={saved}
              rows={2}
              empty={{
                when: (d) => d.length === 0,
                title: 'No saved jobs',
                body: 'Use the bookmark on any job to keep it here.',
              }}
            >
              {(d) => (
                <ul className="grid gap-3 px-5 pb-5 text-sm">
                  {d.slice(0, 4).map((j) => (
                    <li key={j.id}>
                      <Link to={`/candidate/jobs/${j.id}`} className="font-semibold hover:text-brand hover:underline">
                        {j.title}
                      </Link>
                      <p className="text-muted">{j.organizationName}</p>
                    </li>
                  ))}
                </ul>
              )}
            </QueryView>
          </Card>
        </div>
      </div>
    </>
  );
}
export const FindJobs = () => (
  <>
    <PageHeader title="Find jobs" />
    <JobBrowser base="/candidate/jobs" />
  </>
);
export function SavedJobs() {
  const saved = useQuery({ queryKey: ['jobs', 'saved'], queryFn: () => api.get<JobDto[]>('/jobs/saved') });
  return (
    <>
      <PageHeader title="Saved jobs" />
      <Card>
        <QueryView
          query={saved}
          empty={{
            when: (d) => d.length === 0,
            title: 'No saved jobs',
            body: 'Use the bookmark on any job to keep it here.',
            action: (
              <Button asChild>
                <Link to="/candidate/jobs">Find jobs</Link>
              </Button>
            ),
          }}
        >
          {(d) => (
            <ul>
              {d.map((j) => (
                <JobRow key={j.id} job={j} base="/candidate/jobs" />
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </>
  );
}
export function MyApplications() {
  const q = useApplications();
  return (
    <>
      <PageHeader title="My applications" />
      <Card>
        <QueryView
          query={q}
          empty={{
            when: (d) => d.length === 0,
            title: 'You have not applied yet',
            action: (
              <Button asChild>
                <Link to="/candidate/jobs">Find jobs</Link>
              </Button>
            ),
          }}
        >
          {(d) => (
            <ul>
              {d.map((a) => (
                <ApplicationRow key={a.id} a={a} />
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </>
  );
}
export function MyApplication() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const q = useQuery({
    queryKey: ['my-applications', id],
    queryFn: () => api.get<CandidateApplicationDto>(`/applications/mine/${id}`),
  });
  const withdraw = useMutation({
    mutationFn: (reason: string) => api.post(`/applications/mine/${id}/withdraw`, { reason }),
    onSuccess: () => {
      toast.success('Application withdrawn');
      setConfirming(false);
      void client.invalidateQueries({ queryKey: ['my-applications'] });
      void client.invalidateQueries({ queryKey: ['my-interviews'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <QueryView query={q}>
      {(a) => (
        <>
          <PageHeader
            title={a.job.title}
            description={`${a.job.organizationName}, ${a.job.location}. Applied ${formatDate(a.submittedAt)}.`}
            actions={
              <>
                {a.job.status !== 'archived' && (
                  <Button asChild variant="secondary">
                    <Link to={`/candidate/jobs/${a.job.id}`}>View job</Link>
                  </Button>
                )}
                {a.canWithdraw && (
                  <Button variant="secondary" onClick={() => setConfirming(true)}>
                    Withdraw
                  </Button>
                )}
              </>
            }
          />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Progress" action={<StageBadge stage={a.stage} />} />
              <CardBody>
                <Timeline entries={[...a.timeline].reverse()} />
              </CardBody>
            </Card>
            <div className="grid gap-6">
              <Card>
                <CardHeader title="Messages from the team" />
                <CardBody className="grid gap-4">
                  {a.messages.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
                  {a.messages.map((m) => (
                    <div key={m.id} className="text-sm">
                      <p className="font-semibold">{m.subject}</p>
                      <p className="mt-1 whitespace-pre-line">{m.body}</p>
                      <p className="mt-1 text-xs text-muted">{formatDateTime(m.sentAt)}</p>
                    </div>
                  ))}
                </CardBody>
              </Card>
              {a.coverLetter && (
                <Card>
                  <CardHeader title="Your cover letter" />
                  <CardBody className="text-sm whitespace-pre-line">{a.coverLetter}</CardBody>
                </Card>
              )}
            </div>
          </div>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title="Withdraw this application?"
            description="The employer is told, and any upcoming interviews are cancelled. You cannot apply for this job again."
            confirmLabel="Withdraw application"
            danger
            loading={withdraw.isPending}
            onConfirm={(r) => withdraw.mutate(r)}
          />
        </>
      )}
    </QueryView>
  );
}
export function MyInterviews() {
  const q = useInterviews();
  return (
    <>
      <PageHeader title="Interviews" description="Times are shown in your device’s time zone." />
      <QueryView query={q}>
        {(d) => {
          const upcoming = d.filter(isUpcoming).reverse();
          const past = d.filter((i) => !isUpcoming(i));
          return (
            <div className="grid gap-6">
              <Card>
                <CardHeader title="Upcoming" />
                {upcoming.length ? (
                  <ul>
                    {upcoming.map((i) => (
                      <InterviewRow key={i.id} i={i} />
                    ))}
                  </ul>
                ) : (
                  <CardBody className="text-sm text-muted">Nothing scheduled.</CardBody>
                )}
              </Card>
              {past.length > 0 && (
                <Card>
                  <CardHeader title="Past and cancelled" />
                  <ul>
                    {past.map((i) => (
                      <InterviewRow key={i.id} i={i} />
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          );
        }}
      </QueryView>
    </>
  );
}
