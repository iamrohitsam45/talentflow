import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  DECISION_STAGES,
  STAGES,
  STAGE_LABELS,
  STAGE_TRANSITIONS,
  TERMINAL_STAGES,
  canTransition,
  type ApplicationCard,
  type ApplicationDetail,
  type JobDto,
  type MemberDto,
  type Stage,
} from '@talentflow/shared-types';
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonRows,
  Switch,
  Table,
  Td,
  Th,
  cn,
  toast,
} from '@talentflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ArrowRight, GripVertical } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  clearSelected,
  setFilters,
  setShowClosed,
  setView,
  toggleSelected,
  useAppDispatch,
  useAppSelector,
} from '@/app/store';
import { PageHeader, StageBadge, useDebounced } from '@/components/common';
import { api, ApiError, errorMessage, query, type Page } from '@/lib/api';
import { plural, timeAgo } from '@/lib/format';
import { useSession } from '@/lib/session';

const LIMIT = 200;
interface Move {
  card: ApplicationCard;
  to: Stage;
  reason?: string;
  confirm?: boolean;
}

export function PipelinePage() {
  const { can } = useSession();
  const dispatch = useAppDispatch();
  const client = useQueryClient();
  const { filters, selected, showClosed, view } = useAppSelector((s) => s.board);
  const [text, setText] = useState(filters.q);
  const q = useDebounced(text);
  useEffect(() => {
    if (q !== filters.q) dispatch(setFilters({ q }));
  }, [q, filters.q, dispatch]);
  const stages = useMemo(() => STAGES.filter((s) => showClosed || !TERMINAL_STAGES.includes(s)), [showClosed]);
  const key = useMemo(() => ['applications', 'board', filters, showClosed] as const, [filters, showClosed]);
  const board = useQuery({
    queryKey: key,
    queryFn: () => api.page<ApplicationCard>(`/applications${query({ ...filters, stages, pageSize: LIMIT })}`),
  });
  const jobs = useQuery({
    queryKey: ['org-jobs', 'options'],
    queryFn: () => api.page<JobDto>('/jobs/manage?pageSize=100'),
    enabled: can('jobs.read'),
  });
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api.get<MemberDto[]>('/organizations/current/members'),
  });
  const [dragging, setDragging] = useState<ApplicationCard | null>(null);
  const [decision, setDecision] = useState<Move | null>(null);
  const mayMove = useCallback(
    (to: Stage) => can(DECISION_STAGES.includes(to) ? 'applications.decide' : 'applications.move'),
    [can],
  );

  const move = useMutation({
    mutationFn: ({ card, to, reason, confirm }: Move) =>
      api.post<ApplicationDetail>(`/applications/${card.id}/stage`, {
        stage: to,
        expectedVersion: card.version,
        reason,
        confirm,
      }),
    // Show the move at once. If the server refuses, put the card back where it was.
    onMutate: async ({ card, to }) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<Page<ApplicationCard>>(key);
      client.setQueryData<Page<ApplicationCard>>(
        key,
        (d) =>
          d && {
            ...d,
            items: d.items.map((a) =>
              a.id === card.id ? { ...a, stage: to, stageChangedAt: new Date().toISOString() } : a,
            ),
          },
      );
      return { before };
    },
    onError: (e, _v, ctx) => {
      client.setQueryData(key, ctx?.before);
      toast.error(
        errorMessage(e),
        e instanceof ApiError && e.code === 'STALE_VERSION'
          ? { description: 'The board now shows the latest version.' }
          : undefined,
      );
    },
    onSuccess: (a, { card }) => {
      client.setQueryData<Page<ApplicationCard>>(
        key,
        (d) =>
          d && { ...d, items: d.items.map((x) => (x.id === a.id ? { ...x, stage: a.stage, version: a.version } : x)) },
      );
      toast.success(`${card.candidate.name} moved to ${STAGE_LABELS[a.stage].toLowerCase()}`);
      setDecision(null);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['applications'] }),
  });
  const { mutate } = move;
  const request = useCallback(
    (card: ApplicationCard, to: Stage) => {
      if (card.stage === to) return;
      if (!canTransition(card.stage, to))
        return void toast.error(
          `An application cannot move from ${STAGE_LABELS[card.stage].toLowerCase()} to ${STAGE_LABELS[to].toLowerCase()}`,
        );
      if (!mayMove(to)) return void toast.error('Your role cannot make this move');
      if (DECISION_STAGES.includes(to)) setDecision({ card, to });
      else mutate({ card, to });
    },
    [mayMove, mutate],
  );
  const bulk = useMutation({
    mutationFn: (stage: Stage) =>
      api.post<{ moved: number; results: { ok: boolean; error?: string }[] }>('/applications/bulk-move', {
        stage,
        items: Object.entries(selected).map(([id, expectedVersion]) => ({ id, expectedVersion })),
      }),
    onSuccess: (r) => {
      const failed = r.results.filter((x) => !x.ok);
      if (r.moved) toast.success(`${plural(r.moved, 'application')} moved`);
      if (failed.length)
        toast.error(`${plural(failed.length, 'application')} not moved`, { description: failed[0]!.error });
      dispatch(clearSelected());
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => void client.invalidateQueries({ queryKey: ['applications'] }),
  });

  const items = useMemo(() => board.data?.items ?? [], [board.data]);
  const byStage = useMemo(() => Map.groupBy(items, (a) => a.stage), [items]);
  const selectedCount = Object.keys(selected).length;
  const canBulk = can('applications.bulk');
  return (
    <>
      <PageHeader title="Pipeline" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          type="search"
          aria-label="Search candidates"
          placeholder="Search by name or skill"
          className="w-60"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Select
          aria-label="Job"
          className="w-auto max-w-60"
          value={filters.jobId}
          onChange={(e) => dispatch(setFilters({ jobId: e.target.value }))}
        >
          <option value="">All jobs</option>
          {jobs.data?.items.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Recruiter"
          className="w-auto"
          value={filters.recruiterId}
          onChange={(e) => dispatch(setFilters({ recruiterId: e.target.value }))}
        >
          <option value="">All recruiters</option>
          {members.data
            ?.filter((m) => m.role !== 'hiring_manager')
            .map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
        </Select>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <Switch checked={showClosed} onCheckedChange={(v) => dispatch(setShowClosed(v))} /> Show closed
        </label>
        <div role="group" aria-label="View" className="ml-auto flex rounded-md border border-line-strong">
          {(['board', 'list'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => dispatch(setView(v))}
              className={cn(
                'cursor-pointer px-3 py-2 text-sm font-semibold first:rounded-l-md last:rounded-r-md',
                view === v ? 'bg-brand text-on-brand' : 'bg-surface hover:bg-sunken',
              )}
            >
              {v === 'board' ? 'Board' : 'List'}
            </button>
          ))}
        </div>
      </div>
      {selectedCount > 0 && (
        <div
          className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-brand bg-brand-soft px-4 py-2.5 text-sm"
          role="status"
        >
          <strong>{plural(selectedCount, 'application')} selected</strong>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" loading={bulk.isPending}>
                Move to
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {STAGES.filter(
                (s) => s !== 'applied' && !DECISION_STAGES.includes(s) && !TERMINAL_STAGES.includes(s),
              ).map((s) => (
                <DropdownMenuItem key={s} onSelect={() => bulk.mutate(s)}>
                  {STAGE_LABELS[s]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="ghost" onClick={() => dispatch(clearSelected())}>
            Clear
          </Button>
          <span className="text-muted">Offers, hires and rejections are decided one at a time.</span>
        </div>
      )}
      {board.data && board.data.meta.total > LIMIT && (
        <p className="mb-3 text-sm text-muted">
          Showing the newest {LIMIT} of {board.data.meta.total}. Choose a job or search to narrow this down.
        </p>
      )}
      {board.isPending ? (
        <SkeletonRows />
      ) : board.isError ? (
        <ErrorState message={errorMessage(board.error)} onRetry={() => void board.refetch()} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState title="No applications here">
            {filters.q || filters.jobId || filters.recruiterId
              ? 'Change the filters to see more.'
              : 'Applications show here as soon as people apply.'}
          </EmptyState>
        </Card>
      ) : view === 'list' ? (
        <ListView items={items} selected={selected} canBulk={canBulk} request={request} mayMove={mayMove} />
      ) : (
        <Board
          stages={stages}
          byStage={byStage}
          selected={selected}
          canBulk={canBulk}
          dragging={dragging}
          setDragging={setDragging}
          request={request}
          mayMove={mayMove}
        />
      )}
      {decision && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDecision(null)}
          title={
            {
              offer_extended: `Extend an offer to ${decision.card.candidate.name}?`,
              hired: `Mark ${decision.card.candidate.name} as hired?`,
              rejected: `Reject ${decision.card.candidate.name}?`,
            }[decision.to as 'hired']
          }
          description="This is a hiring decision, so it needs a person to confirm it. The candidate is notified. Your name and reason are recorded, and the reason is not shown to the candidate."
          confirmLabel={
            { offer_extended: 'Extend offer', hired: 'Mark as hired', rejected: 'Reject candidate' }[
              decision.to as 'hired'
            ]
          }
          reasonLabel="Reason"
          danger={decision.to === 'rejected'}
          loading={move.isPending}
          onConfirm={(reason) => move.mutate({ ...decision, reason, confirm: true })}
        />
      )}
    </>
  );
}

type Shared = {
  selected: Record<string, number>;
  canBulk: boolean;
  request: (c: ApplicationCard, to: Stage) => void;
  mayMove: (s: Stage) => boolean;
};
function Board({
  stages,
  byStage,
  dragging,
  setDragging,
  ...shared
}: Shared & {
  stages: Stage[];
  byStage: Map<Stage, ApplicationCard[]>;
  dragging: ApplicationCard | null;
  setDragging: (c: ApplicationCard | null) => void;
}) {
  // The keyboard sensor scrolls the board before it moves a card, so position alone cannot say which
  // column is meant. Arrow keys choose the column directly instead.
  const keyboardStage = useRef<Stage | null>(null);
  const { mayMove } = shared;
  const collide: CollisionDetection = (args) => {
    if (keyboardStage.current) return [{ id: keyboardStage.current }];
    const inside = pointerWithin(args);
    return inside.length ? inside : rectIntersection(args);
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: (e, { currentCoordinates, context }) => {
        const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
        const from = context.active?.data.current?.card as ApplicationCard | undefined;
        if (!step || !from) return undefined;
        let i = stages.indexOf(keyboardStage.current ?? from.stage) + step;
        while (stages[i] && stages[i] !== from.stage && !(canTransition(from.stage, stages[i]!) && mayMove(stages[i]!)))
          i += step;
        const next = stages[i];
        if (!next) return undefined;
        keyboardStage.current = next;
        const rect = context.droppableRects.get(next);
        return { x: (rect?.left ?? currentCoordinates.x) + 8, y: currentCoordinates.y };
      },
    }),
  );
  const card = (e: DragStartEvent | DragEndEvent) => e.active.data.current?.card as ApplicationCard;
  const name = (id: string | number | undefined) => (id ? STAGE_LABELS[id as Stage] : 'no stage');
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collide}
      onDragStart={(e) => {
        keyboardStage.current = null;
        setDragging(card(e));
      }}
      onDragCancel={() => {
        keyboardStage.current = null;
        setDragging(null);
      }}
      onDragEnd={(e) => {
        setDragging(null);
        if (e.over) shared.request(card(e), e.over.id as Stage);
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            'Press space to pick up this card, left and right arrows to change stage, space to drop, escape to cancel. You can also use the Move menu.',
        },
        announcements: {
          onDragStart: () => 'Picked up the card.',
          onDragOver: ({ over }) => `Over ${name(over?.id)}.`,
          onDragEnd: ({ over }) => `Dropped on ${name(over?.id)}.`,
          onDragCancel: () => 'Move cancelled.',
        },
      }}
    >
      <div
        className="relative -mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
        tabIndex={0}
        role="region"
        aria-label="Pipeline board"
      >
        <div className="flex min-w-max gap-3">
          {stages.map((s) => (
            <Column key={s} stage={s} cards={byStage.get(s) ?? []} dragging={dragging} {...shared} />
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>{dragging && <CardBody card={dragging} overlay />}</DragOverlay>
    </DndContext>
  );
}
function Column({
  stage,
  cards,
  dragging,
  ...shared
}: Shared & { stage: Stage; cards: ApplicationCard[]; dragging: ApplicationCard | null }) {
  const allowed =
    !dragging || dragging.stage === stage || (canTransition(dragging.stage, stage) && shared.mayMove(stage));
  const { setNodeRef, isOver } = useDroppable({ id: stage, disabled: !allowed });
  return (
    <section
      ref={setNodeRef}
      aria-label={STAGE_LABELS[stage]}
      className={cn(
        'flex w-65 flex-col rounded-lg bg-sunken transition-opacity',
        !allowed && 'opacity-40',
        isOver && 'outline-2 outline-brand',
      )}
    >
      <h2 className="flex items-center justify-between px-3 py-2.5 text-sm font-bold">
        {STAGE_LABELS[stage]} <span className="font-sans font-normal text-muted">{cards.length}</span>
      </h2>
      <ul className="grid max-h-[calc(100dvh-19rem)] min-h-28 content-start gap-2 overflow-y-auto px-2 pb-2">
        {cards.map((c) => (
          <BoardCard
            key={c.id}
            card={c}
            selected={c.id in shared.selected}
            canBulk={shared.canBulk}
            request={shared.request}
            mayMove={shared.mayMove}
          />
        ))}
      </ul>
    </section>
  );
}
type CardProps = {
  card: ApplicationCard;
  selected: boolean;
  canBulk: boolean;
  request: Shared['request'];
  mayMove: Shared['mayMove'];
};
/** Memoized: dragging re-renders the board often, and most cards have not changed. */
const BoardCard = memo(function BoardCard({ card, selected, canBulk, request, mayMove }: CardProps) {
  const dispatch = useAppDispatch();
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: card.id, data: { card } });
  return (
    <motion.li
      layout="position"
      transition={{ duration: 0.16 }}
      ref={setNodeRef}
      className={cn('rounded-md', isDragging && 'opacity-30')}
    >
      <CardBody
        card={card}
        selected={selected}
        handle={
          <button
            type="button"
            {...listeners}
            {...attributes}
            aria-label={`Drag ${card.candidate.name}`}
            className="-ml-1 cursor-grab touch-none rounded p-0.5 text-muted hover:text-ink"
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        }
        footer={
          <div className="mt-2 flex items-center justify-between">
            {canBulk && !TERMINAL_STAGES.includes(card.stage) ? (
              <Checkbox
                label={<span className="sr-only">Select {card.candidate.name}</span>}
                checked={selected}
                onCheckedChange={() => dispatch(toggleSelected({ id: card.id, version: card.version }))}
              />
            ) : (
              <span />
            )}
            <MoveMenu card={card} request={request} mayMove={mayMove} />
          </div>
        }
      />
    </motion.li>
  );
});
function CardBody({
  card,
  handle,
  footer,
  overlay,
  selected,
}: {
  card: ApplicationCard;
  handle?: React.ReactNode;
  footer?: React.ReactNode;
  overlay?: boolean;
  selected?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-md border border-line bg-surface p-3 text-sm',
        selected && 'border-brand',
        overlay && 'rotate-1 cursor-grabbing shadow-overlay',
      )}
    >
      <div className="flex items-start gap-1.5">
        {handle}
        <div className="min-w-0 flex-1">
          <Link to={`/recruiter/applications/${card.id}`} className="font-semibold hover:text-brand hover:underline">
            {card.candidate.name}
          </Link>
          <p className="truncate text-muted">{card.jobTitle}</p>
        </div>
      </div>
      <p className="mt-2 text-xs">
        {card.coverage
          ? `${card.coverage.requiredFound} of ${card.coverage.requiredTotal} required skills mentioned`
          : 'No comparison'}
      </p>
      <p className="mt-0.5 text-xs text-muted">
        Moved {timeAgo(card.stageChangedAt)}
        {card.assignedRecruiter && `, ${card.assignedRecruiter.name}`}
      </p>
      {footer}
    </div>
  );
}
function MoveMenu({ card, request, mayMove }: Pick<CardProps, 'card' | 'request' | 'mayMove'>) {
  const options = STAGE_TRANSITIONS[card.stage].filter(mayMove);
  if (!options.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" aria-label={`Move ${card.candidate.name}`}>
          Move <ArrowRight aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        {options.map((s) => (
          <DropdownMenuItem key={s} onSelect={() => request(card, s)}>
            {STAGE_LABELS[s]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function ListView({ items, selected, canBulk, request, mayMove }: Shared & { items: ApplicationCard[] }) {
  const dispatch = useAppDispatch();
  return (
    <Card>
      <Table label="Applications">
        <thead>
          <tr>
            {canBulk && (
              <Th>
                <span className="sr-only">Select</span>
              </Th>
            )}
            <Th>Candidate</Th>
            <Th>Job</Th>
            <Th>Stage</Th>
            <Th>In stage since</Th>
            <Th>Recruiter</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id}>
              {canBulk && (
                <Td>
                  {!TERMINAL_STAGES.includes(a.stage) && (
                    <Checkbox
                      label={<span className="sr-only">Select {a.candidate.name}</span>}
                      checked={a.id in selected}
                      onCheckedChange={() => dispatch(toggleSelected({ id: a.id, version: a.version }))}
                    />
                  )}
                </Td>
              )}
              <Td>
                <Link to={`/recruiter/applications/${a.id}`} className="font-semibold hover:text-brand hover:underline">
                  {a.candidate.name}
                </Link>
              </Td>
              <Td>{a.jobTitle}</Td>
              <Td>
                <StageBadge stage={a.stage} />
              </Td>
              <Td className="whitespace-nowrap">{timeAgo(a.stageChangedAt)}</Td>
              <Td>{a.assignedRecruiter?.name ?? 'Nobody'}</Td>
              <Td className="text-right">
                <MoveMenu card={a} request={request} mayMove={mayMove} />
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}
