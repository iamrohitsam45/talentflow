import { zodResolver } from '@hookform/resolvers/zod';
import {
  FEEDBACK_RECOMMENDATIONS,
  INTERVIEW_TYPES,
  INTERVIEW_TYPE_LABELS,
  RECOMMENDATION_LABELS,
  ROLE_LABELS,
  type ApplicationCard,
  type FeedbackDto,
  type InterviewDto,
  type MemberDto,
} from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Select,
  SkeletonRows,
  Textarea,
  toast,
} from '@talentflow/ui';
import { feedbackSchema, interviewSchema, type FeedbackForm, type InterviewForm } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { api, errorMessage, query } from '@/lib/api';
import { formatDateTime, localTimeZone, timeZones } from '@/lib/format';
import { useSession } from '@/lib/session';

/** A wall-clock time in a named zone, turned into one exact moment. Handles daylight saving. */
export const zonedToIso = (local: string, zone: string): string =>
  DateTime.fromISO(local, { zone }).toUTC().toISO() ?? '';
export const isoToZoned = (iso: string, zone: string): string =>
  DateTime.fromISO(iso, { zone }).toFormat("yyyy-MM-dd'T'HH:mm");
const DURATIONS = [15, 30, 45, 60, 90, 120];

export function ScheduleDialog({
  applicationId,
  candidateName,
  interview,
  onClose,
  defaultStart,
}: {
  applicationId?: string;
  candidateName?: string;
  interview?: InterviewDto;
  onClose: () => void;
  defaultStart?: string;
}) {
  const client = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const [zone, setZone] = useState(interview?.timeZone ?? localTimeZone());
  const [local, setLocal] = useState(
    interview
      ? isoToZoned(interview.startsAt, interview.timeZone)
      : (defaultStart ?? DateTime.now().plus({ days: 1 }).set({ hour: 10, minute: 0 }).toFormat("yyyy-MM-dd'T'HH:mm")),
  );
  const [reason, setReason] = useState('');
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api.get<MemberDto[]>('/organizations/current/members'),
  });
  const people = useQuery({
    queryKey: ['applications', 'schedulable'],
    queryFn: () =>
      api.page<ApplicationCard>(
        `/applications${query({ stages: ['under_review', 'shortlisted', 'technical_interview', 'managerial_interview', 'hr_interview'], sort: 'name', pageSize: 200 })}`,
      ),
    enabled: !applicationId && !interview,
  });
  const form = useForm<InterviewForm>({
    resolver: zodResolver(interviewSchema) as never,
    defaultValues: {
      applicationId: applicationId ?? interview?.applicationId ?? '',
      type: interview?.type ?? 'technical',
      startsAt: zonedToIso(local, zone),
      durationMinutes: interview?.durationMinutes ?? 60,
      timeZone: zone,
      meetingUrl: interview?.meetingUrl ?? '',
      interviewerIds: interview?.interviewers.map((p) => p.id) ?? [],
      notes: interview?.notes ?? '',
    },
  });
  const { errors } = form.formState;
  const sync = (l: string, z: string) => {
    setLocal(l);
    setZone(z);
    form.setValue('startsAt', zonedToIso(l, z));
    form.setValue('timeZone', z);
  };
  const save = useMutation({
    mutationFn: (v: InterviewForm) =>
      interview
        ? api.put(`/interviews/${interview.id}/schedule`, {
            startsAt: v.startsAt,
            durationMinutes: Number(v.durationMinutes),
            timeZone: v.timeZone,
            meetingUrl: v.meetingUrl,
            reason,
            version: interview.version,
          })
        : api.post('/interviews', v, { 'Idempotency-Key': key.current }),
    onSuccess: () => {
      toast.success(interview ? 'Interview rescheduled' : 'Interview scheduled', {
        description: 'Everyone involved is notified with a calendar file.',
      });
      void client.invalidateQueries({ queryKey: ['interviews'] });
      onClose();
    },
    onError: (e) => {
      key.current = crypto.randomUUID();
      toast.error(errorMessage(e));
    },
  });
  const title = interview
    ? `Reschedule ${interview.candidate.name}`
    : candidateName
      ? `Schedule ${candidateName}`
      : 'Schedule an interview';
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={title}
      footer={
        <Button loading={save.isPending} onClick={() => void form.handleSubmit((v) => save.mutate(v))()}>
          {interview ? 'Reschedule interview' : 'Schedule interview'}
        </Button>
      }
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
        {!applicationId && !interview && (
          <Field
            label="Candidate"
            required
            className="sm:col-span-2"
            error={errors.applicationId && 'Choose a candidate'}
          >
            <Select {...form.register('applicationId')}>
              <option value="">Choose a candidate</option>
              {people.data?.items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.candidate.name}, {a.jobTitle}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Date and time" required error={errors.startsAt && 'Choose a date and time'}>
          <Input type="datetime-local" value={local} onChange={(e) => sync(e.target.value, zone)} />
        </Field>
        <Field label="Time zone" required error={errors.timeZone?.message}>
          <Select value={zone} onChange={(e) => sync(local, e.target.value)}>
            {timeZones().map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        </Field>
        {zone !== localTimeZone() && form.watch('startsAt') && (
          <p className="text-sm text-muted sm:col-span-2">That is {formatDateTime(form.watch('startsAt'))} for you.</p>
        )}
        {!interview && (
          <Field label="Type" required>
            <Select {...form.register('type')}>
              {INTERVIEW_TYPES.map((t) => (
                <option key={t} value={t}>
                  {INTERVIEW_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Length" required>
          <Select {...form.register('durationMinutes', { valueAsNumber: true })}>
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {d} minutes
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Meeting link" className="sm:col-span-2" error={errors.meetingUrl?.message}>
          <Input type="url" placeholder="https://" {...form.register('meetingUrl')} />
        </Field>
        {!interview && (
          <>
            <Controller
              control={form.control}
              name="interviewerIds"
              render={({ field }) => (
                <fieldset className="grid gap-2 sm:col-span-2">
                  <legend className="mb-2 text-sm font-semibold">Interviewers</legend>
                  {members.data?.map((m) => (
                    <Checkbox
                      key={m.userId}
                      label={
                        <>
                          {m.name} <span className="text-muted">({ROLE_LABELS[m.role].toLowerCase()})</span>
                        </>
                      }
                      checked={field.value.includes(m.userId)}
                      onCheckedChange={(on) =>
                        field.onChange(on ? [...field.value, m.userId] : field.value.filter((x) => x !== m.userId))
                      }
                    />
                  ))}
                  {errors.interviewerIds && (
                    <p role="alert" className="text-xs font-semibold text-bad">
                      {errors.interviewerIds.message}
                    </p>
                  )}
                </fieldset>
              )}
            />
            <Field label="Notes for interviewers" className="sm:col-span-2" hint="The candidate does not see these.">
              <Textarea {...form.register('notes')} />
            </Field>
          </>
        )}
        {interview && (
          <Field label="Reason" className="sm:col-span-2">
            <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </form>
    </Dialog>
  );
}

export function InterviewItem({
  interview: i,
  showCandidate = true,
  defaultOpen = false,
}: {
  interview: InterviewDto;
  showCandidate?: boolean;
  defaultOpen?: boolean;
}) {
  const { session, can } = useSession();
  const client = useQueryClient();
  const [mode, setMode] = useState<'none' | 'reschedule' | 'cancel' | 'feedback'>('none');
  const [open, setOpen] = useState(defaultOpen);
  const refresh = () => {
    for (const k of ['interviews', 'application', 'interview-feedback'])
      void client.invalidateQueries({ queryKey: [k] });
  };
  const act = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => {
      setMode('none');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const started = new Date(i.startsAt) <= new Date();
  const mine = i.interviewers.some((p) => p.id === session?.user.id);
  const live = i.status === 'scheduled';
  return (
    <li className="border-b border-line px-5 py-4 last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">
            {showCandidate ? (
              <Link className="hover:text-brand hover:underline" to={`/recruiter/applications/${i.applicationId}`}>
                {i.candidate.name}
              </Link>
            ) : (
              `${INTERVIEW_TYPE_LABELS[i.type]} interview`
            )}
          </p>
          <p className="text-sm">
            {formatDateTime(i.startsAt)}, {i.durationMinutes} minutes
          </p>
          <p className="text-sm text-muted">
            {showCandidate && `${INTERVIEW_TYPE_LABELS[i.type]}, ${i.jobTitle}. `}With{' '}
            {i.interviewers.map((p) => p.name).join(', ')}
          </p>
          {i.cancelReason && <p className="text-sm text-muted">Cancelled: {i.cancelReason}</p>}
        </div>
        <Badge tone={{ scheduled: 'brand', completed: 'good', cancelled: 'bad' }[i.status] as 'brand'}>
          {{ scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled' }[i.status]}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {live && i.meetingUrl && !started && (
          <Button asChild size="sm">
            <a href={i.meetingUrl} target="_blank" rel="noreferrer">
              Join meeting
            </a>
          </Button>
        )}
        {mine && started && i.status !== 'cancelled' && !i.myFeedbackSubmitted && can('interviews.feedback') && (
          <Button size="sm" onClick={() => setMode('feedback')}>
            Write feedback
          </Button>
        )}
        {live && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void api.download(`/interviews/${i.id}/calendar`).catch((e) => toast.error(errorMessage(e)))}
          >
            Calendar file
          </Button>
        )}
        {live && can('interviews.schedule') && (
          <>
            <Button size="sm" variant="secondary" onClick={() => setMode('reschedule')}>
              Reschedule
            </Button>
            {started && (
              <Button
                size="sm"
                variant="secondary"
                loading={act.isPending}
                onClick={() => act.mutate(() => api.post(`/interviews/${i.id}/complete`))}
              >
                Mark as completed
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-bad" onClick={() => setMode('cancel')}>
              Cancel interview
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide details' : 'Details'}
        </Button>
      </div>
      {open && <Details i={i} />}
      {mode === 'reschedule' && (
        <ScheduleDialog
          interview={i}
          onClose={() => {
            setMode('none');
            refresh();
          }}
        />
      )}
      {mode === 'feedback' && (
        <FeedbackDialog
          i={i}
          onClose={() => {
            setMode('none');
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={mode === 'cancel'}
        onOpenChange={() => setMode('none')}
        title="Cancel this interview?"
        description={`${i.candidate.name} and the interviewers are told.`}
        confirmLabel="Cancel interview"
        reasonLabel="Reason"
        danger
        loading={act.isPending}
        onConfirm={(reason) => act.mutate(() => api.post(`/interviews/${i.id}/cancel`, { reason }))}
      />
    </li>
  );
}
function Details({ i }: { i: InterviewDto }) {
  const q = useQuery({
    queryKey: ['interview-feedback', i.id],
    queryFn: () => api.get<{ hidden: boolean; items: FeedbackDto[] }>(`/interviews/${i.id}/feedback`),
  });
  return (
    <div className="mt-4 grid gap-4 border-t border-line pt-4 text-sm">
      {i.notes && (
        <p className="whitespace-pre-line">
          <strong>Notes:</strong> {i.notes}
        </p>
      )}
      <div>
        <h3 className="mb-1 font-bold">Feedback</h3>
        {q.isPending ? (
          <SkeletonRows rows={1} className="p-0" />
        ) : q.data?.hidden ? (
          <p>Others have written feedback. You can read it after you submit yours, so that your view stays your own.</p>
        ) : !q.data?.items.length ? (
          <p className="text-muted">None yet.</p>
        ) : (
          <ul className="grid gap-4">
            {q.data.items.map((f) => (
              <li key={f.id}>
                <p>
                  <strong>{f.interviewer.name}:</strong> {RECOMMENDATION_LABELS[f.recommendation]}
                </p>
                <p className="text-muted">{f.ratings.map((r) => `${r.criterion} ${r.score}/5`).join(', ')}</p>
                <p className="mt-1">
                  <strong>Strengths:</strong> {f.strengths}
                </p>
                <p>
                  <strong>Concerns:</strong> {f.concerns}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="mb-1 font-bold">History</h3>
        <ul className="grid gap-1">
          {i.history.map((h, n) => (
            <li key={n}>
              <span className="first-letter:uppercase">{h.action}</span> on {formatDateTime(h.at)}
              {h.reason && `: ${h.reason}`}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
const CRITERIA = ['Technical depth', 'Problem solving', 'Communication', 'Relevant experience'];
function FeedbackDialog({ i, onClose }: { i: InterviewDto; onClose: () => void }) {
  const form = useForm<FeedbackForm>({
    resolver: zodResolver(feedbackSchema) as never,
    defaultValues: {
      ratings: CRITERIA.map((criterion) => ({ criterion, score: 3, note: '' })),
      strengths: '',
      concerns: '',
      recommendation: 'yes',
    },
  });
  const { errors } = form.formState;
  const save = useMutation({
    mutationFn: (v: FeedbackForm) => api.post(`/interviews/${i.id}/feedback`, v),
    onSuccess: () => {
      toast.success('Feedback submitted');
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={`Feedback on ${i.candidate.name}`}
      description="You cannot edit this after you submit it."
      footer={
        <Button loading={save.isPending} onClick={() => void form.handleSubmit((v) => save.mutate(v))()}>
          Submit feedback
        </Button>
      }
    >
      <form className="grid gap-5" onSubmit={(e) => e.preventDefault()}>
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-semibold">Ratings, from 1 (weak) to 5 (strong)</legend>
          {CRITERIA.map((c, n) => (
            <div key={c} className="grid grid-cols-[10rem_5rem_1fr] items-center gap-3 max-sm:grid-cols-[1fr_5rem]">
              <span className="text-sm">{c}</span>
              <Select aria-label={`${c} rating`} {...form.register(`ratings.${n}.score`, { valueAsNumber: true })}>
                {[1, 2, 3, 4, 5].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
              <Input
                aria-label={`${c} note`}
                placeholder="What did you see?"
                className="max-sm:col-span-2"
                {...form.register(`ratings.${n}.note`)}
              />
            </div>
          ))}
        </fieldset>
        <Field label="Strengths" required error={errors.strengths?.message}>
          <Textarea {...form.register('strengths')} />
        </Field>
        <Field label="Concerns" required error={errors.concerns?.message}>
          <Textarea {...form.register('concerns')} />
        </Field>
        <Field label="Recommendation" required>
          <Select {...form.register('recommendation')}>
            {FEEDBACK_RECOMMENDATIONS.map((r) => (
              <option key={r} value={r}>
                {RECOMMENDATION_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
