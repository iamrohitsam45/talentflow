import { zodResolver } from '@hookform/resolvers/zod';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_LABELS,
  ROLE_LABELS,
  type InvitationDto,
  type NotificationDto,
  type NotificationPreferences,
  type OrganizationDto,
} from '@talentflow/shared-types';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  Notice,
  Pagination,
  Switch,
  Table,
  Td,
  Th,
  toast,
} from '@talentflow/ui';
import { createOrgSchema } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router';
import { setOrganization, useAppDispatch } from '@/app/store';
import { PageHeader, QueryView } from '@/components/common';
import { NotificationItem, useNotificationActions } from '@/components/shell';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';

const onError = (e: Error) => void toast.error(errorMessage(e));
export function AccountSettings() {
  const { AccountSecurity } = useAuth();
  const { session, refetch } = useSession();
  const [deleting, setDeleting] = useState(false);
  const exportData = useMutation({ mutationFn: () => api.download('/users/me/export'), onError });
  const requestDeletion = useMutation({
    mutationFn: () => api.post<{ scheduledFor: string }>('/users/me/deletion'),
    onSuccess: () => {
      setDeleting(false);
      void refetch();
    },
    onError,
  });
  const cancelDeletion = useMutation({
    mutationFn: () => api.delete('/users/me/deletion'),
    onSuccess: () => {
      toast.success('Your account will be kept');
      void refetch();
    },
    onError,
  });
  return (
    <>
      <PageHeader title="Account settings" />
      <div className="grid gap-6">
        {session?.deletionScheduledFor && (
          <Notice tone="bad" title={`Your account will be deleted on ${formatDate(session.deletionScheduledFor)}`}>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              loading={cancelDeletion.isPending}
              onClick={() => cancelDeletion.mutate()}
            >
              Keep my account
            </Button>
          </Notice>
        )}
        <Invitations />
        <Card>
          <CardHeader title="Sign-in and security" />
          <CardBody>
            <AccountSecurity />
          </CardBody>
        </Card>
        <Preferences />
        <Card>
          <CardHeader title="Your data" />
          <CardBody className="grid gap-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-prose">Download a copy of everything held about you, as a JSON file.</p>
              <Button variant="secondary" loading={exportData.isPending} onClick={() => exportData.mutate()}>
                Download my data
              </Button>
            </div>
            {!session?.deletionScheduledFor && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                <p className="max-w-prose">
                  Delete your account, files and personal details. There is a waiting period in case you change your
                  mind.
                </p>
                <Button variant="danger" onClick={() => setDeleting(true)}>
                  Delete my account
                </Button>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete your account?"
        description="After the waiting period, your files, profile and messages are erased for good. Employers keep an anonymous entry with no personal details."
        confirmLabel="Delete my account"
        danger
        loading={requestDeletion.isPending}
        onConfirm={() => requestDeletion.mutate()}
      />
    </>
  );
}
function Invitations() {
  const client = useQueryClient();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { mode } = useAuth();
  const q = useQuery({
    queryKey: ['my-invitations'],
    queryFn: () => api.get<InvitationDto[]>('/users/me/invitations'),
  });
  const accept = useMutation({
    mutationFn: (id: string) => api.post<{ organizationId: string }>(`/users/me/invitations/${id}/accept`),
    onSuccess: async ({ organizationId }) => {
      dispatch(setOrganization(organizationId));
      await client.invalidateQueries();
      void navigate('/recruiter');
    },
    onError,
  });
  if (!q.data?.length) return null;
  return (
    <Card>
      <CardHeader title="Invitations" />
      <ul>
        {q.data.map((i) => (
          <li
            key={i.id}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5 text-sm"
          >
            <span>
              Join <strong>{i.organizationName}</strong> as {ROLE_LABELS[i.role].toLowerCase()}
            </span>
            {mode === 'dev' ? (
              <Button size="sm" loading={accept.isPending} onClick={() => accept.mutate(i.id)}>
                Accept
              </Button>
            ) : (
              <span className="text-muted">Open the link in your invitation email</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
function Preferences() {
  const client = useQueryClient();
  const key = ['notification-preferences'];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.get<NotificationPreferences>('/users/me/notification-preferences'),
  });
  const save = useMutation({
    mutationFn: (v: NotificationPreferences) => api.put('/users/me/notification-preferences', v),
    onMutate: (v) => {
      const before = client.getQueryData(key);
      client.setQueryData(key, v);
      return { before };
    },
    onError: (e, _v, ctx) => {
      client.setQueryData(key, ctx?.before);
      onError(e);
    },
  });
  return (
    <Card>
      <CardHeader title="Notifications" description="Changes are saved as you make them." />
      <QueryView query={q}>
        {(p) => (
          <Table label="Notification preferences">
            <thead>
              <tr>
                <Th>Event</Th>
                <Th>In the app</Th>
                <Th>Email</Th>
              </tr>
            </thead>
            <tbody>
              {NOTIFICATION_CATEGORIES.map((c) => (
                <tr key={c}>
                  <Td>{NOTIFICATION_LABELS[c]}</Td>
                  {(['inApp', 'email'] as const).map((ch) => (
                    <Td key={ch}>
                      <Switch
                        aria-label={`${NOTIFICATION_LABELS[c]}, ${ch === 'email' ? 'email' : 'in the app'}`}
                        checked={p[c][ch]}
                        onCheckedChange={(v) => save.mutate({ ...p, [c]: { ...p[c], [ch]: v } })}
                      />
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </QueryView>
    </Card>
  );
}
export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1);
  const navigate = useNavigate();
  const { read, readAll } = useNotificationActions();
  const q = useQuery({
    queryKey: ['notifications', 'list', page],
    queryFn: () => api.page<NotificationDto>(`/notifications?page=${page}`),
  });
  const open = (n: NotificationDto) => {
    if (!n.readAt) read.mutate(n.id);
    if (n.link) void navigate(n.link);
  };
  return (
    <>
      <PageHeader
        title="Notifications"
        actions={
          <Button variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>
            Mark all as read
          </Button>
        }
      />
      <Card>
        <QueryView
          query={q}
          empty={{
            when: (d) => d.meta.total === 0,
            title: 'Nothing yet',
            body: 'Updates about applications and interviews will show here.',
          }}
        >
          {(d) => (
            <>
              <ul>
                {d.items.map((n) => (
                  <NotificationItem key={n.id} n={n} onOpen={open} />
                ))}
              </ul>
              <Pagination {...d.meta} onPage={(p) => setParams({ page: String(p) })} />
            </>
          )}
        </QueryView>
      </Card>
    </>
  );
}
export function NewOrganization() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const dispatch = useAppDispatch();
  const { selectOrganization } = useAuth();
  const form = useForm({ resolver: zodResolver(createOrgSchema), defaultValues: { name: '' } });
  const create = useMutation({
    mutationFn: (v: { name: string }) => api.post<OrganizationDto>('/organizations', v),
    onSuccess: async (o) => {
      dispatch(setOrganization(o.id));
      await client.invalidateQueries({ queryKey: ['session'] });
      const session = client.getQueryData<{ organizations: { id: string; externalId: string }[] }>(['session', o.id]);
      const externalId = session?.organizations.find((x) => x.id === o.id)?.externalId;
      if (externalId) await selectOrganization(externalId);
      void navigate('/recruiter');
    },
    onError: (e) => form.setError('name', { message: errorMessage(e) }),
  });
  return (
    <>
      <PageHeader
        title="Create an organization"
        description="You become its admin, and can invite recruiters and hiring managers next."
      />
      <Card className="max-w-lg p-6">
        <form className="grid gap-4" noValidate onSubmit={form.handleSubmit((v) => create.mutate(v))}>
          <Field label="Organization name" required error={form.formState.errors.name?.message}>
            <Input {...form.register('name')} />
          </Field>
          <Button type="submit" className="justify-self-start" loading={create.isPending}>
            Create organization
          </Button>
        </form>
      </Card>
    </>
  );
}
