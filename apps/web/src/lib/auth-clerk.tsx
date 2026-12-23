import { ClerkProvider, SignIn, SignUp, UserProfile, useAuth as useClerkAuth, useClerk } from '@clerk/react';
import { useMemo, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { configureApi } from './api';
import { AuthContext, type AuthValue } from './auth';

const appearance = { variables: { colorPrimary: '#7a2148', borderRadius: '6px', fontFamily: 'inherit' } };

/** Clerk renders sign-in, sign-up, email verification, password recovery, Google and session management. */
export function ClerkAuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  if (!key) throw new Error('VITE_CLERK_PUBLISHABLE_KEY is missing');
  return (
    <ClerkProvider
      publishableKey={key}
      routerPush={(to: string) => navigate(to)}
      routerReplace={(to: string) => navigate(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/app"
      signUpFallbackRedirectUrl="/app"
      afterSignOutUrl="/"
      appearance={appearance}
    >
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}
function Bridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken } = useClerkAuth();
  const clerk = useClerk();
  configureApi({ getToken: () => getToken(), onExpired: () => void clerk.signOut() });
  const value = useMemo<AuthValue>(
    () => ({
      status: !isLoaded ? 'loading' : isSignedIn ? 'signed-in' : 'signed-out',
      mode: 'clerk',
      getToken: () => getToken(),
      signOut: () => clerk.signOut(),
      selectOrganization: (organization) => clerk.setActive({ organization }),
      SignInForm: () => <SignIn path="/sign-in" routing="path" signUpUrl="/sign-up" />,
      SignUpForm: () => <SignUp path="/sign-up" routing="path" signInUrl="/sign-in" />,
      AccountSecurity: () => <UserProfile routing="hash" />,
    }),
    [isLoaded, isSignedIn, getToken, clerk],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}
