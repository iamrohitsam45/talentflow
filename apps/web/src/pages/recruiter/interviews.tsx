import type { InterviewDto } from '@talentflow/shared-types';
import { Button, Card, CardHeader, EmptyState, cn } from '@talentflow/ui';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DateTime } from 'luxon';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader, QueryView } from '@/components/common';
import { InterviewItem, ScheduleDialog } from '@/components/interviews';
import { api, query } from '@/lib/api';
import { formatTime, localTimeZone, plural } from '@/lib/format';
import { useSession } from '@/lib/session';

export function InterviewsPage() {
  const { can } = useSession();
  const [params] = useSearchParams();
  const linked = params.get('id');
  const [month, setMonth] = useState<DateTime>(() => DateTime.now().startOf('month'));
  const [day, setDay] = useState<DateTime>(() => DateTime.now().startOf('day'));
  const [scheduling, setScheduling] = useState(false);
  const start = month.startOf('week');
  const end = month.endOf('month').endOf('week');
  const range = { from: start.toUTC().toISO()!, to: end.toUTC().toISO()! };
  const q = useQuery({
    queryKey: ['interviews', 'calendar', range],
    queryFn: () => api.get<InterviewDto[]>(`/interviews${query(range)}`),
  });
  // A notification links to one interview, which can be in any month.
  const target = useQuery({
    queryKey: ['interviews', 'all-for-link'],
    queryFn: () => api.get<InterviewDto[]>('/interviews'),
    enabled: Boolean(linked),
  });
  const found = target.data?.find((i) => i.id === linked);
  useEffect(() => {
    if (!found) return;
    const d = DateTime.fromISO(found.startsAt);
    setMonth(d.startOf('month'));
    setDay(d.startOf('day'));
  }, [found]);
  const byDay = useMemo(() => Map.groupBy(q.data ?? [], (i) => DateTime.fromISO(i.startsAt).toISODate()!), [q.data]);
  const days = Array.from({ length: Math.round(end.diff(start, 'days').days) }, (_, i) => start.plus({ days: i }));
  const today = DateTime.now().toISODate();
  const list = byDay.get(day.toISODate()!) ?? [];
  const go = (n: number) => {
    const m = month.plus({ months: n });
    setMonth(m);
    setDay(m.hasSame(DateTime.now(), 'month') ? DateTime.now().startOf('day') : m);
  };
  return (
    <>
      <PageHeader
        title="Interviews"
        description={`Times are shown in ${localTimeZone().replace(/_/g, ' ')}.`}
        actions={can('interviews.schedule') && <Button onClick={() => setScheduling(true)}>Schedule interview</Button>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_26rem]">
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3">
            <h2 className="mr-auto text-lg font-bold" aria-live="polite">
              {month.toFormat('LLLL yyyy')}
            </h2>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setMonth(DateTime.now().startOf('month'));
                setDay(DateTime.now().startOf('day'));
              }}
            >
              Today
            </Button>
            <Button variant="secondary" size="icon" aria-label="Previous month" onClick={() => go(-1)}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button variant="secondary" size="icon" aria-label="Next month" onClick={() => go(1)}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <div className="grid grid-cols-7 border-t border-line text-center text-xs text-muted" aria-hidden>
            {days.slice(0, 7).map((d) => (
              <span key={d.weekday} className="py-2">
                {d.toFormat('ccc')}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px border-t border-line bg-line">
            {days.map((d) => {
              const items = byDay.get(d.toISODate()!) ?? [];
              const selected = d.hasSame(day, 'day');
              return (
                <button
                  key={d.toISODate()}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setDay(d)}
                  className={cn(
                    'flex min-h-16 min-w-0 cursor-pointer flex-col items-stretch gap-1 bg-surface p-1.5 text-left hover:bg-sunken focus-visible:-outline-offset-2 sm:min-h-24',
                    !d.hasSame(month, 'month') && 'bg-paper text-muted',
                    selected && 'shadow-[inset_0_0_0_2px_var(--brand)]',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-6 place-items-center rounded-full text-xs',
                      d.toISODate() === today && 'bg-brand font-bold text-on-brand',
                    )}
                  >
                    {d.day}
                  </span>
                  <span className="sr-only">
                    {d.toFormat('LLLL')}, {plural(items.length, 'interview')}
                  </span>
                  {items.slice(0, 2).map((i) => (
                    <span
                      key={i.id}
                      className={cn(
                        'truncate rounded bg-brand-soft px-1.5 py-0.5 text-xs text-brand-strong max-sm:hidden',
                        i.status === 'cancelled' && 'bg-sunken text-muted line-through',
                      )}
                    >
                      {formatTime(i.startsAt)} {i.candidate.name}
                    </span>
                  ))}
                  {items.length > 2 && <span className="px-1.5 text-xs max-sm:hidden">{items.length - 2} more</span>}
                  {items.length > 0 && <span className="mx-auto size-2 rounded-full bg-brand sm:hidden" />}
                </button>
              );
            })}
          </div>
        </Card>
        <Card>
          <CardHeader title={day.toFormat('cccc, d LLLL')} />
          <QueryView query={q} rows={2}>
            {() =>
              list.length ? (
                <ul className="border-t border-line">
                  {list.map((i) => (
                    <InterviewItem key={i.id} interview={i} defaultOpen={i.id === linked} />
                  ))}
                </ul>
              ) : (
                <EmptyState title="No interviews on this day">
                  Choose a day with a marked interview to see it here.
                </EmptyState>
              )
            }
          </QueryView>
        </Card>
      </div>
      {scheduling && (
        <ScheduleDialog
          defaultStart={
            day >= DateTime.now().startOf('day') ? day.set({ hour: 10 }).toFormat("yyyy-MM-dd'T'HH:mm") : undefined
          }
          onClose={() => setScheduling(false)}
        />
      )}
    </>
  );
}
