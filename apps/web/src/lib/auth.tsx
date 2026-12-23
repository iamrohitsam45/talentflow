import { createContext, use, type ReactNode } from 'react';

export interface AuthValue {
  status: 'loading' | 'signed-out' | 'signed-in';
  mode: 'dev' | 'clerk';
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
  /** Keeps Clerk's own active organization in step with ours. */
  selectOrganization: (externalId: string | null) => Promise<void>;
  SignInForm: () => ReactNode;
  SignUpForm: () => ReactNode;
  /** Email, password and connected accounts. Clerk owns these. */
  AccountSecurity: () => ReactNode;
}
export const AuthContext = createContext<AuthValue | null>(null);
export function useAuth(): AuthValue {
  const v = use(AuthContext);
  if (!v) throw new Error('useAuth needs an auth provider');
  return v;
}
