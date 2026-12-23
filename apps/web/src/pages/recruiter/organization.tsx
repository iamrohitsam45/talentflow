import { zodResolver } from '@hookform/resolvers/zod';
import {
  ADMIN_ONLY_PERMISSIONS,
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  ORG_ROLES,
  PERMISSIONS,
  ROLE_LABELS,
  type ConfigurableRole,
  type InvitationDto,
  type MemberDto,
  type OrgRole,
  type OrganizationDto,
  type Permission,
} from '@talentflow/shared-types';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Select,
  Switch,
  Table,
  Td,
  Textarea,
  Th,
  toast,
} from '@talentflow/ui';
import { inviteSchema, orgSettingsSchema, type OrgSettingsForm } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { AuditTable } from '@/components/audit';
import { PageHeader, QueryView } from '@/components/common';
import { api, errorMessage } from '@/lib/api';
import { formatDate, timeZones } from '@/lib/format';
import { useSession } from '@/lib/session';

const onError = (e: Error) => void toast.error(errorMessage(e));
export function TeamPage() {
  const { session } = useSession();
  const client = useQueryClient();
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<MemberDto | null>(null);
  const members = useQuery({
    queryKey: ['members'],
    queryFn: () => api.get<MemberDto[]>('/organizations/current/members'),
  });
  const invites = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api.get<InvitationDto[]>('/organizations/current/invitations'),
  });
  const refresh = () => {
    for (const k of ['members', 'invitations', 'session']) void client.invalidateQueries({ queryKey: [k] });
  };
  const role = useMutation({
    mutationFn: (v: { id: string; role: OrgRole }) =>
      api.patch(`/organizations/current/members/${v.id}`, { role: v.role }),
    onSuccess: () => {
      toast.success('Role changed');
      refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/organizations/current/members/${id}`),
    onSuccess: () => {
      toast.success('Member removed');
      setRemoving(null);
      refresh();
    },
    onError,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/organizations/current/invitations/${id}`),
    onSuccess: () => {
      toast.success('Invitation revoked');
      refresh();
    },
    onError,
  });
  const pending = invites.data?.filter((i) => i.status === 'pending' || i.status === 'expired') ?? [];
  return (
    <>
      <PageHeader title="Team" actions={<Button onClick={() => setInviting(true)}>Invite someone</Button>} />
      <div className="grid gap-6">
        <Card>
          <CardHeader title="Members" />
          <QueryView query={members}>
            {(d) => (
              <Table label="Members">
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Role</Th>
                    <Th>Joined</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {d.map((m) => (
                    <tr key={m.id}>
                      <Td>
                        <p className="font-semibold">
                          {m.name}
                          {m.userId === session?.user.id && ' (you)'}
                        </p>
                        <p className="text-muted">{m.email}</p>
                      </Td>
                      <Td>
                        <Select
                          aria-label={`Role for ${m.name}`}
                          className="h-9 w-auto"
                          value={m.role}
                          disabled={role.isPending}
                          onChange={(e) => role.mutate({ id: m.id, role: e.target.value as OrgRole })}
                        >
                          {ORG_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </Select>
                      </Td>
                      <Td className="whitespace-nowrap">{formatDate(m.joinedAt)}</Td>
                      <Td className="text-right">
                        <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRemoving(m)}>
                          Remove
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </QueryView>
        </Card>
        {pending.length > 0 && (
          <Card>
            <CardHeader title="Pending invitations" />
            <ul>
              {pending.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 text-sm">
                  <span className="min-w-0 flex-1">
                    <strong className="font-semibold">{i.email}</strong>, {ROLE_LABELS[i.role].toLowerCase()}
                  </span>
                  {i.status === 'expired' ? (
                    <Badge tone="warn">Expired</Badge>
                  ) : (
                    <span className="text-muted">Expires {formatDate(i.expiresAt)}</span>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => revoke.mutate(i.id)}>
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {inviting && (
        <InviteDialog
          onClose={() => {
            setInviting(false);
            refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={() => setRemoving(null)}
        title={`Remove ${removing?.name}?`}
        description="They lose access right away. Their notes and feedback stay."
        confirmLabel="Remove member"
        danger
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </>
  );
}
function InviteDialog({ onClose }: { onClose: () => void }) {
  const form = useForm<{ email: string; role: OrgRole }>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'recruiter' },
  });
  const invite = useMutation({
    mutationFn: (v: object) => api.post('/organizations/current/invitations', v),
    onSuccess: () => {
      toast.success('Invitation sent');
      onClose();
    },
    onError: (e) => form.setError('email', { message: errorMessage(e) }),
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      size="sm"
      title="Invite someone"
      footer={
        <Button loading={invite.isPending} onClick={() => void form.handleSubmit((v) => invite.mutate(v))()}>
          Send invitation
        </Button>
      }
    >
      <form className="grid gap-4" noValidate onSubmit={form.handleSubmit((v) => invite.mutate(v))}>
        <Field label="Email" required error={form.formState.errors.email?.message}>
          <Input type="email" {...form.register('email')} />
        </Field>
        <Field label="Role" required>
          <Select {...form.register('role')}>
            {ORG_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
export function OrganizationSettings() {
  const q = useQuery({
    queryKey: ['organization'],
    queryFn: () => api.get<OrganizationDto>('/organizations/current'),
    staleTime: Infinity,
  });
  return (
    <>
      <PageHeader title="Organization settings" />
      <QueryView query={q}>
        {(o) => (
          <div className="grid gap-6">
            <General org={o} />
            <RolePermissions org={o} />
          </div>
        )}
      </QueryView>
    </>
  );
}
function General({ org }: { org: OrganizationDto }) {
  const client = useQueryClient();
  const form = useForm<OrgSettingsForm>({
    resolver: zodResolver(orgSettingsSchema) as never,
    defaultValues: { name: org.name, website: org.website ?? '', about: org.about ?? '', settings: org.settings },
  });
  const { errors, isDirty } = form.formState;
  const save = useMutation({
    mutationFn: (v: OrgSettingsForm) => api.put<OrganizationDto>('/organizations/current', v),
    onSuccess: (o, v) => {
      client.setQueryData(['organization'], o);
      form.reset(v);
      void client.invalidateQueries({ queryKey: ['session'] });
      toast.success('Settings saved');
    },
    onError,
  });
  return (
    <Card>
      <CardHeader title="General" />
      <CardBody>
        <form noValidate className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
          <Field label="Organization name" required error={errors.name?.message}>
            <Input {...form.register('name')} />
          </Field>
          <Field label="Website" error={errors.website?.message}>
            <Input type="url" placeholder="https://" {...form.register('website')} />
          </Field>
          <Field label="About" className="sm:col-span-2" error={errors.about?.message}>
            <Textarea {...form.register('about')} />
          </Field>
          <Field label="Default time zone" required error={errors.settings?.defaultTimeZone?.message}>
            <Select {...form.register('settings.defaultTimeZone')}>
              {timeZones().map((z) => (
                <option key={z}>{z}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="Keep closed applications for (days)"
            required
            hint="After this, personal details are removed for good."
            error={errors.settings?.retentionDays?.message}
          >
            <Input type="number" min={30} max={3650} {...form.register('settings.retentionDays')} />
          </Field>
          <Controller
            control={form.control}
            name="settings.aiAnalysisEnabled"
            render={({ field }) => (
              <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
                <Switch checked={field.value} onCheckedChange={field.onChange} />
                <span>
                  <strong className="block font-semibold">Compare resumes with jobs</strong>
                  <span className="text-muted">
                    Applies to new applications. It only shows evidence and never changes a stage.
                  </span>
                </span>
              </label>
            )}
          />
          <Button type="submit" className="justify-self-start" loading={save.isPending} disabled={!isDirty}>
            Save settings
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
const CONFIGURABLE: ConfigurableRole[] = ['recruiter', 'hiring_manager'];
function RolePermissions({ org }: { org: OrganizationDto }) {
  const client = useQueryClient();
  const initial = () =>
    Object.fromEntries(
      CONFIGURABLE.map((r) => [r, [...(org.rolePermissions[r] ?? DEFAULT_ROLE_PERMISSIONS[r])]]),
    ) as Record<ConfigurableRole, Permission[]>;
  const [value, setValue] = useState(initial);
  const save = useMutation({
    mutationFn: () => api.put<OrganizationDto>('/organizations/current/permissions', value),
    onSuccess: (o) => {
      client.setQueryData(['organization'], o);
      toast.success('Permissions saved');
    },
    onError,
  });
  const toggle = (r: ConfigurableRole, p: Permission, on: boolean) =>
    setValue({ ...value, [r]: on ? [...value[r], p] : value[r].filter((x) => x !== p) });
  return (
    <Card>
      <CardHeader
        title="Role permissions"
        description="Organization admins can always do everything. Changes apply on the next request."
        action={
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                setValue({
                  recruiter: [...DEFAULT_ROLE_PERMISSIONS.recruiter],
                  hiring_manager: [...DEFAULT_ROLE_PERMISSIONS.hiring_manager],
                })
              }
            >
              Use defaults
            </Button>
            <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
              Save permissions
            </Button>
          </div>
        }
      />
      <Table label="Role permissions">
        <thead>
          <tr>
            <Th>Permission</Th>
            {CONFIGURABLE.map((r) => (
              <Th key={r}>{ROLE_LABELS[r]}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ALL_PERMISSIONS.map((p) => (
            <tr key={p}>
              <Td>{PERMISSIONS[p]}</Td>
              {CONFIGURABLE.map((r) => (
                <Td key={r}>
                  {ADMIN_ONLY_PERMISSIONS.includes(p) ? (
                    <span className="text-muted">Admins only</span>
                  ) : (
                    <Checkbox
                      label={
                        <span className="sr-only">
                          {PERMISSIONS[p]} for {ROLE_LABELS[r]}
                        </span>
                      }
                      checked={value[r].includes(p)}
                      onCheckedChange={(on) => toggle(r, p, on === true)}
                    />
                  )}
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}
export const OrganizationAudit = () => (
  <>
    <PageHeader
      title="Audit log"
      description="A permanent record of who changed what. Entries cannot be edited or deleted."
    />
    <AuditTable
      path="/audit-logs"
      groups={[
        ['application', 'Applications'],
        ['interview', 'Interviews'],
        ['job', 'Jobs'],
        ['member', 'Members'],
        ['organization', 'Organization'],
        ['analysis', 'Resume comparisons'],
        ['report', 'Reports'],
        ['retention', 'Retention'],
      ]}
    />
  </>
);
