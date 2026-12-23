import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Button, Field, Input, Notice } from '@talentflow/ui';
import { devSignUpSchema } from '@talentflow/validation';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router';
import { api, configureApi, errorMessage } from './api';
import { AuthContext, type AuthValue } from './auth';

const KEY = 'tf-dev-token';
const listeners = new Set<(t: string | null) => void>();
function setToken(token: string | null) {
  if (token) sessionStorage.setItem(KEY, token);
  else sessionStorage.removeItem(KEY);
  listeners.forEach((l) => l(token));
}
export function DevAuthProvider({ children }: { children: ReactNode }) {
  const [token, update] = useState(() => sessionStorage.getItem(KEY));
  listeners.add(update);
  const getToken = useCallback(async () => sessionStorage.getItem(KEY), []);
  configureApi({ getToken, onExpired: () => setToken(null) });
  const value = useMemo<AuthValue>(
    () => ({
      status: token ? 'signed-in' : 'signed-out',
      mode: 'dev',
      getToken,
      signOut: async () => setToken(null),
      selectOrganization: async () => {},
      SignInForm: DevSignIn,
      SignUpForm: DevSignUp,
      AccountSecurity: () => (
        <p className="text-sm text-muted">
          Passwords, email verification, Google sign-in and active sessions are managed by Clerk. This copy runs in
          development mode, which has none of them.
        </p>
      ),
    }),
    [token, getToken],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}
function useFinish() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (token: string) => {
    setToken(token);
    const next = params.get('next');
    void navigate(next?.startsWith('/') && !next.startsWith('//') ? next : '/app', { replace: true });
  };
}
const DevNotice = () => (
  <Notice tone="warn" title="Development mode">
    There are no passwords here. Set <code>AUTH_MODE=clerk</code> to use real accounts.
  </Notice>
);
function DevSignIn() {
  const finish = useFinish();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const demo = useQuery({
    queryKey: ['dev-users'],
    queryFn: () => api.get<{ email: string; name: string }[]>('/dev-auth/users'),
  });
  const signIn = async (address: string) => {
    setBusy(true);
    setError('');
    try {
      finish((await api.post<{ token: string }>('/dev-auth/sign-in', { email: address })).token);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const roles: Record<string, string> = {
    platform: 'Platform admin',
    candidate: 'Candidate',
    admin: 'Organization admin',
    recruiter: 'Recruiter',
    manager: 'Hiring manager',
  };
  const shortcuts = (demo.data ?? []).flatMap((u) => {
    const role = u.email.endsWith('@demo.talentflow.example') ? roles[u.email.split('@')[0]!] : undefined;
    return role ? [{ ...u, role }] : [];
  });
  return (
    <div className="grid gap-5">
      <DevNotice />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void signIn(email);
        }}
      >
        <Field label="Email" required error={error}>
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" loading={busy}>
          Sign in
        </Button>
      </form>
      {shortcuts.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-semibold">Or open a demo account</p>
          <ul className="divide-y divide-line rounded-md border border-line">
            {shortcuts.map((u) => (
              <li key={u.email}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void signIn(u.email)}
                  className="flex w-full cursor-pointer justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-sunken"
                >
                  <span className="font-semibold">{u.role}</span>
                  <span className="text-muted">{u.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
function DevSignUp() {
  const finish = useFinish();
  const form = useForm({ resolver: zodResolver(devSignUpSchema), defaultValues: { name: '', email: '' } });
  const { errors, isSubmitting } = form.formState;
  return (
    <div className="grid gap-5">
      <DevNotice />
      <form
        className="grid gap-4"
        noValidate
        onSubmit={form.handleSubmit(async (v) => {
          try {
            finish((await api.post<{ token: string }>('/dev-auth/sign-up', v)).token);
          } catch (e) {
            form.setError('email', { message: errorMessage(e) });
          }
        })}
      >
        <Field label="Full name" required error={errors.name?.message}>
          <Input autoComplete="name" {...form.register('name')} />
        </Field>
        <Field label="Email" required error={errors.email?.message}>
          <Input type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <Button type="submit" loading={isSubmitting}>
          Create account
        </Button>
      </form>
    </div>
  );
}
