import { Button, SkeletonRows, cn } from '@talentflow/ui';
import { Menu, X } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Logo } from '@/components/common';
import { ThemeMenu } from '@/components/shell';
import { useAuth } from '@/lib/auth';

const LINKS = [
  ['/jobs', 'Jobs'],
  ['/features', 'Features'],
  ['/about', 'About'],
] as const;
export function PublicLayout() {
  const { status } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-6xl flex-wrap items-center gap-2 px-4 sm:px-6">
          <Link to="/" className="mr-auto sm:mr-6">
            <Logo />
          </Link>
          <nav
            id="site-nav"
            aria-label="Site"
            className={cn(
              'sm:flex sm:flex-1 sm:gap-1',
              open ? 'absolute inset-x-0 top-16 z-20 grid border-b border-line bg-surface p-3' : 'hidden',
            )}
          >
            {LINKS.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn('rounded-md px-3 py-2 text-sm font-semibold hover:bg-sunken', isActive && 'text-brand')
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div>
            <ThemeMenu />
          </div>
          {status === 'signed-in' ? (
            <Button asChild>
              <Link to="/app">Open dashboard</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" className="max-sm:hidden">
                <Link to="/sign-in">Sign in</Link>
              </Button>
              <Button asChild>
                <Link to="/sign-up">Sign up</Link>
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="sm:hidden"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="site-nav"
            onClick={() => setOpen(!open)}
          >
            {open ? <X aria-hidden /> : <Menu aria-hidden />}
          </Button>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <Suspense fallback={<SkeletonRows className="mx-auto max-w-6xl" />}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="border-t border-line bg-surface text-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-6 sm:px-6">
          <p className="max-w-md text-muted">
            TalentFlow AI is a portfolio project. Companies, jobs and people shown in the demo are invented.
          </p>
          <nav aria-label="Legal" className="flex gap-5">
            <Link to="/privacy" className="hover:underline">
              Privacy
            </Link>
            <Link to="/terms" className="hover:underline">
              Terms
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
