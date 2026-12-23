import type { NotificationDto, Permission } from '@talentflow/shared-types';
import { ROLE_LABELS } from '@talentflow/shared-types';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SkeletonRows,
  cn,
  toast,
} from '@talentflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bookmark,
  Building2,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronsUpDown,
  ClipboardList,
  FileDown,
  FileText,
  Files,
  Gauge,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  SquareKanban,
  Sun,
  User,
  Users,
  Briefcase,
  type LucideIcon,
} from 'lucide-react';
import { Suspense, useEffect } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import {
  setNavOpen,
  setOrganization,
  setTheme,
  useAppDispatch,
  useAppSelector,
  type Theme,
  type Workspace,
} from '@/app/store';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import { Logo } from './common';

interface NavItem {
  to: string;
  label: string;
  Icon: LucideIcon;
  needs?: Permission[];
  end?: boolean;
}
const NAV: Record<Workspace, NavItem[]> = {
  candidate: [
    { to: '/candidate', label: 'Dashboard', Icon: LayoutDashboard, end: true },
    { to: '/candidate/jobs', label: 'Find jobs', Icon: Search },
    { to: '/candidate/saved', label: 'Saved jobs', Icon: Bookmark },
    { to: '/candidate/applications', label: 'My applications', Icon: ClipboardList },
    { to: '/candidate/interviews', label: 'Interviews', Icon: CalendarDays },
    { to: '/candidate/resumes', label: 'Resumes', Icon: Files },
    { to: '/candidate/analysis', label: 'Resume analysis', Icon: FileText },
    { to: '/candidate/profile', label: 'Profile', Icon: User },
  ],
  organization: [
    { to: '/recruiter', label: 'Dashboard', Icon: LayoutDashboard, end: true },
    { to: '/recruiter/jobs', label: 'Jobs', Icon: Briefcase, needs: ['jobs.read'] },
    {
      to: '/recruiter/pipeline',
      label: 'Pipeline',
      Icon: SquareKanban,
      needs: ['applications.read_all', 'applications.read_assigned'],
    },
    { to: '/recruiter/candidates', label: 'Candidates', Icon: Search, needs: ['candidates.search'] },
    { to: '/recruiter/interviews', label: 'Interviews', Icon: CalendarDays },
    { to: '/recruiter/analytics', label: 'Analytics', Icon: ChartColumn, needs: ['analytics.read'] },
    { to: '/recruiter/reports', label: 'Reports', Icon: FileDown, needs: ['reports.export'] },
    { to: '/recruiter/team', label: 'Team', Icon: Users, needs: ['org.members'] },
    { to: '/recruiter/settings', label: 'Organization settings', Icon: SlidersHorizontal, needs: ['org.settings'] },
    { to: '/recruiter/audit', label: 'Audit log', Icon: ClipboardList, needs: ['org.audit'] },
  ],
  admin: [
    { to: '/admin', label: 'Dashboard', Icon: Gauge, end: true },
    { to: '/admin/organizations', label: 'Organizations', Icon: Building2 },
    { to: '/admin/users', label: 'Users', Icon: Users },
    { to: '/admin/audit', label: 'Audit log', Icon: ClipboardList },
    { to: '/admin/health', label: 'Service health', Icon: HeartPulse },
    { to: '/admin/settings', label: 'Platform settings', Icon: SlidersHorizontal },
  ],
};

export function AppShell({ workspace }: { workspace: Workspace | 'account' }) {
  const { status } = useAuth();
  const { session, isLoading, error, refetch, can } = useSession();
  const location = useLocation();
  const dispatch = useAppDispatch();
  const navOpen = useAppSelector((s) => s.ui.navOpen);
  useRealtime();
  useEffect(() => void dispatch(setNavOpen(false)), [location.pathname, dispatch]);

  if (status === 'signed-out')
    return <Navigate to={`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  if (isLoading || !session) return <SkeletonRows rows={6} className="mx-auto max-w-5xl pt-24" />;
  const area: Workspace =
    workspace !== 'account'
      ? workspace
      : session.user.platformRole
        ? 'admin'
        : session.activeOrganizationId
          ? 'organization'
          : 'candidate';
  if (area === 'admin' && !session.user.platformRole) return <Navigate to="/app" replace />;
  if (area === 'organization' && !session.activeOrganizationId) return <Navigate to="/app" replace />;

  const items = NAV[area].filter((i) => !i.needs || can(...i.needs));
  const current = [...items]
    .sort((a, b) => b.to.length - a.to.length)
    .find((i) => (i.end ? location.pathname === i.to : location.pathname.startsWith(i.to)));
  const page = NAV[area].find((i) => !i.end && location.pathname.startsWith(i.to));
  const blocked = workspace !== 'account' && page?.needs && !can(...page.needs);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      {navOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-scrim lg:hidden"
          onClick={() => dispatch(setNavOpen(false))}
        />
      )}
      <aside
        id="nav"
        className={cn(
          'rail fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-rail text-rail-ink lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0',
          navOpen ? 'translate-x-0' : 'invisible -translate-x-full lg:visible',
        )}
      >
        <Link to="/app" className="px-5 pt-5 pb-4">
          <Logo />
        </Link>
        <WorkspaceSwitcher area={area} />
        <nav aria-label="Main" className="mt-3 flex-1 overflow-y-auto px-3 pb-4">
          <ul className="grid gap-0.5">
            {items.map(({ to, label, Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium text-rail-muted hover:bg-rail-active hover:text-rail-ink',
                      isActive && 'bg-rail-active font-semibold text-rail-ink',
                    )
                  }
                >
                  <Icon className="size-4.5 shrink-0" aria-hidden />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-surface px-4 sm:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="Open menu"
            aria-expanded={navOpen}
            aria-controls="nav"
            onClick={() => dispatch(setNavOpen(true))}
          >
            <Menu aria-hidden />
          </Button>
          <span className="truncate text-sm font-semibold lg:hidden">{current?.label}</span>
          {area === 'organization' && can('candidates.search') ? (
            <QuickSearch to="/recruiter/candidates" label="Search candidates" />
          ) : area === 'candidate' ? (
            <QuickSearch to="/candidate/jobs" label="Search jobs" />
          ) : (
            <span className="flex-1" />
          )}
          <ThemeMenu />
          <NotificationBell />
          <UserMenu />
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[84rem] flex-1 px-4 py-7 outline-none sm:px-6 lg:px-8"
        >
          <Suspense fallback={<SkeletonRows />}>
            {blocked ? (
              <EmptyState title="You do not have access to this page">
                Your role in this organization does not include it. An organization admin can change role permissions.
              </EmptyState>
            ) : (
              // A new organization means new data, so every page starts fresh.
              <Outlet key={session.activeOrganizationId} />
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
function QuickSearch({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return (
    <form
      role="search"
      className="ml-auto flex max-w-md flex-1 items-center gap-2 rounded-md border border-line-strong bg-surface px-3 max-lg:hidden lg:ml-0"
      onSubmit={(e) => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get('q') ?? '').trim();
        void navigate(q ? `${to}?q=${encodeURIComponent(q)}` : to);
      }}
    >
      <Search className="size-4 text-muted" aria-hidden />
      <input
        name="q"
        type="search"
        aria-label={label}
        placeholder={label}
        className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted"
      />
    </form>
  );
}
function WorkspaceSwitcher({ area }: { area: Workspace }) {
  const { session } = useSession();
  const { selectOrganization } = useAuth();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const client = useQueryClient();
  if (!session) return null;
  const org = session.organizations.find((o) => o.id === session.activeOrganizationId);
  const name = area === 'admin' ? 'Platform' : area === 'candidate' ? 'Candidate account' : (org?.name ?? '');
  const detail =
    area === 'admin' ? 'Administration' : area === 'candidate' ? session.user.name : org ? ROLE_LABELS[org.role] : '';
  const openOrg = async (id: string, externalId: string) => {
    dispatch(setOrganization(id));
    await selectOrganization(externalId);
    // Cached data belongs to the previous organization.
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    void navigate('/recruiter');
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="mx-3 flex cursor-pointer items-center gap-2 rounded-md border border-rail-active px-2.5 py-2 text-left hover:bg-rail-active">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block truncate text-xs text-rail-muted">{detail}</span>
        </span>
        <ChevronsUpDown className="size-4 text-rail-muted" aria-hidden />
        <span className="sr-only">Switch workspace</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        {session.organizations.length > 0 && <DropdownMenuLabel>Organizations</DropdownMenuLabel>}
        {session.organizations.map((o) => (
          <DropdownMenuItem
            key={o.id}
            disabled={o.status === 'suspended'}
            onSelect={() => void openOrg(o.id, o.externalId)}
          >
            <Building2 aria-hidden /> <span className="flex-1 truncate">{o.name}</span>
            {o.status === 'suspended' ? (
              <span className="text-xs">Suspended</span>
            ) : (
              area === 'organization' && o.id === session.activeOrganizationId && <Check aria-label="Current" />
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => void navigate('/organizations/new')}>
          <Plus aria-hidden /> Create organization
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate('/candidate')}>
          <User aria-hidden /> Candidate account
        </DropdownMenuItem>
        {session.user.platformRole && (
          <DropdownMenuItem onSelect={() => void navigate('/admin')}>
            <Gauge aria-hidden /> Platform administration
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
const THEMES: [Theme, string, LucideIcon][] = [
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
  ['system', 'Match device', Monitor],
];
export function ThemeMenu() {
  const theme = useAppSelector((s) => s.ui.theme);
  const dispatch = useAppDispatch();
  const Current = THEMES.find(([t]) => t === theme)![2];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Change theme" className="ml-auto">
          <Current aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {THEMES.map(([t, label, Icon]) => (
          <DropdownMenuItem key={t} onSelect={() => dispatch(setTheme(t))}>
            <Icon aria-hidden /> <span className="flex-1">{label}</span> {t === theme && <Check aria-label="Current" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function useNotificationActions() {
  const client = useQueryClient();
  const refresh = () => void client.invalidateQueries({ queryKey: ['notifications'] });
  const onError = (e: Error) => void toast.error(errorMessage(e));
  return {
    read: useMutation({
      mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
      onSuccess: refresh,
      onError,
    }),
    readAll: useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh, onError }),
  };
}
export function NotificationItem({ n, onOpen }: { n: NotificationDto; onOpen: (n: NotificationDto) => void }) {
  return (
    <li className="border-b border-line last:border-0">
      <button
        type="button"
        onClick={() => onOpen(n)}
        className="flex w-full cursor-pointer gap-3 px-4 py-3 text-left hover:bg-sunken"
      >
        <span
          aria-hidden
          className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand')}
        />
        <span className="min-w-0">
          <span className={cn('block text-sm', !n.readAt && 'font-bold')}>
            {n.title}
            {!n.readAt && <span className="sr-only"> (unread)</span>}
          </span>
          <span className="mt-0.5 line-clamp-2 block text-sm whitespace-pre-line text-muted">{n.body}</span>
          <span className="mt-1 block text-xs text-muted">{timeAgo(n.createdAt)}</span>
        </span>
      </button>
    </li>
  );
}
function NotificationBell() {
  const navigate = useNavigate();
  const { read, readAll } = useNotificationActions();
  const count = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api.get<{ count: number }>('/notifications/unread-count'),
  });
  const list = useQuery({
    queryKey: ['notifications', 'recent'],
    queryFn: () => api.page<NotificationDto>('/notifications?pageSize=6'),
  });
  const unread = count.data?.count ?? 0;
  const open = (n: NotificationDto) => {
    if (!n.readAt) read.mutate(n.id);
    if (n.link) void navigate(n.link);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          className="relative"
        >
          <Bell aria-hidden />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-brand px-1 text-[11px] font-bold text-on-brand"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(24rem,calc(100vw-2rem))]" aria-label="Notifications">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="font-bold">Notifications</h2>
          <Button variant="link" size="sm" disabled={!unread} onClick={() => readAll.mutate()}>
            Mark all as read
          </Button>
        </div>
        {list.isPending ? (
          <SkeletonRows rows={3} />
        ) : list.data?.items.length ? (
          <ul className="max-h-96 overflow-y-auto">
            {list.data.items.map((n) => (
              <NotificationItem key={n.id} n={n} onOpen={open} />
            ))}
          </ul>
        ) : (
          <EmptyState title="Nothing yet">Updates about applications and interviews will show here.</EmptyState>
        )}
        <Link
          to="/notifications"
          className="block border-t border-line px-4 py-2.5 text-sm font-semibold text-brand hover:underline"
        >
          See all notifications
        </Link>
      </PopoverContent>
    </Popover>
  );
}
function UserMenu() {
  const { session } = useSession();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const dispatch = useAppDispatch();
  if (!session) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="cursor-pointer rounded-full">
        <Avatar name={session.user.name || session.user.email} />
        <span className="sr-only">Account menu</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <span className="block font-semibold text-ink">{session.user.name}</span>
          {session.user.email}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate('/settings')}>
          <Settings aria-hidden /> Account settings
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            await signOut();
            client.clear();
            dispatch(setOrganization(null));
            void navigate('/');
          }}
        >
          <LogOut aria-hidden /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
