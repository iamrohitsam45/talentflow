import { useQuery } from '@tanstack/react-query';
import type { Permission, SessionDto } from '@talentflow/shared-types';
import { useEffect } from 'react';
import { setOrganization, useAppDispatch, useAppSelector } from '@/app/store';
import { api } from './api';
import { useAuth } from './auth';

/** Permissions here only decide what to show. The API makes every real decision again. */
export function useSession() {
  const { status, selectOrganization } = useAuth();
  const orgId = useAppSelector((s) => s.ui.organizationId);
  const dispatch = useAppDispatch();
  const q = useQuery({
    queryKey: ['session', orgId],
    queryFn: () => api.get<SessionDto>('/users/me'),
    enabled: status === 'signed-in',
    staleTime: 60_000,
  });
  const session = q.data;
  useEffect(() => {
    if (!session || session.activeOrganizationId) return;
    // The remembered organization is gone, or none was chosen yet.
    const first = session.organizations.find((o) => o.status === 'active');
    if (orgId !== (first?.id ?? null)) {
      dispatch(setOrganization(first?.id ?? null));
      void selectOrganization(first?.externalId ?? null);
    }
  }, [session, orgId, dispatch, selectOrganization]);
  const settling = Boolean(
    session && !session.activeOrganizationId && session.organizations.some((o) => o.status === 'active'),
  );
  return {
    session,
    isLoading: status === 'loading' || (status === 'signed-in' && (q.isPending || settling)),
    error: q.error,
    refetch: q.refetch,
    can: (...anyOf: Permission[]) => anyOf.some((p) => session?.permissions.includes(p)),
  };
}
