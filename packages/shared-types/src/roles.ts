/** Roles held inside an organization. Candidates and platform admins are not org-scoped. */
export const ORG_ROLES = ['org_admin', 'recruiter', 'hiring_manager'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export type AppRole = 'candidate' | OrgRole | 'platform_admin';

export const ROLE_LABELS: Record<AppRole, string> = {
  candidate: 'Candidate',
  recruiter: 'Recruiter',
  hiring_manager: 'Hiring manager',
  org_admin: 'Organization admin',
  platform_admin: 'Platform admin',
};

/** Permission catalogue. Every org-scoped endpoint names exactly one of these. */
export const PERMISSIONS = {
  'jobs.read': 'View jobs',
  'jobs.write': 'Create and edit jobs',
  'jobs.publish': 'Publish, close and archive jobs',
  'applications.read_all': 'View every application',
  'applications.read_assigned': 'View assigned applications',
  'applications.move': 'Move applications between stages',
  'applications.bulk': 'Move several applications at once',
  'applications.decide': 'Record hiring decisions',
  'applications.assign': 'Assign recruiters',
  'notes.write': 'Write internal notes',
  'interviews.schedule': 'Schedule interviews',
  'interviews.feedback': 'Submit interview feedback',
  'candidates.search': 'Search candidates',
  'communications.send': 'Message candidates',
  'analytics.read': 'View analytics',
  'reports.export': 'Export reports',
  'org.members': 'Manage members and invitations',
  'org.settings': 'Manage organization settings',
  'org.audit': 'View the audit log',
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

/** Only organization admins hold these; they cannot be delegated through role configuration. */
export const ADMIN_ONLY_PERMISSIONS: readonly Permission[] = ['org.members', 'org.settings', 'org.audit'];

export const DEFAULT_ROLE_PERMISSIONS: Record<OrgRole, readonly Permission[]> = {
  org_admin: ALL_PERMISSIONS,
  recruiter: ALL_PERMISSIONS.filter((p) => !ADMIN_ONLY_PERMISSIONS.includes(p)),
  hiring_manager: [
    'jobs.read',
    'applications.read_assigned',
    'applications.decide',
    'notes.write',
    'interviews.feedback',
  ],
};

export type ConfigurableRole = Exclude<OrgRole, 'org_admin'>;
export type RolePermissionOverrides = Partial<Record<ConfigurableRole, Permission[]>>;

/** Resolve what a role can do, honouring org overrides but never delegating admin-only permissions. */
export function resolvePermissions(role: OrgRole, overrides?: RolePermissionOverrides | null): Set<Permission> {
  if (role === 'org_admin') return new Set(ALL_PERMISSIONS);
  const configured = overrides?.[role] ?? DEFAULT_ROLE_PERMISSIONS[role];
  return new Set(configured.filter((p) => !ADMIN_ONLY_PERMISSIONS.includes(p)));
}
