import {
  adminOrgListSchema,
  adminStatusSchema,
  applicationListSchema,
  auditQuerySchema,
  candidateProfileSchema,
  createOrgSchema,
  devLoginSchema,
  devSignUpSchema,
  idParams,
  inviteSchema,
  memberRoleSchema,
  notificationListSchema,
  notificationPreferencesSchema,
  orgSettingsSchema,
  platformSettingsSchema,
  rolePermissionsSchema,
  savedSearchSchema,
} from '@talentflow/validation';
import { ConflictError, NotFoundError, UserModel, randomKey } from '@talentflow/server-core';
import type { AppContext } from '../context';
import { paged, type RouteBuilder } from '../http/route';
import { issueDevToken } from '../middleware/auth';

export function userRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/users/me',
    summary: 'Session: person, organizations, active role and permissions',
    auth: 'user',
    handler: ({ actor, req }) => s.users.session(actor.userId, req.header('x-organization-id') ?? null),
  })
    .add({
      method: 'get',
      path: '/users/me/notification-preferences',
      summary: 'Read notification preferences',
      auth: 'user',
      handler: ({ actor }) => s.notifications.getPreferences(actor.userId),
    })
    .add({
      method: 'put',
      path: '/users/me/notification-preferences',
      summary: 'Replace notification preferences',
      auth: 'user',
      body: notificationPreferencesSchema,
      handler: ({ actor, body }) => s.notifications.setPreferences(actor.userId, body),
    })
    .add({
      method: 'get',
      path: '/users/me/export',
      summary: 'Download all personal data as JSON',
      auth: 'user',
      rateLimit: 5,
      produces: 'application/json',
      handler: async ({ actor, res }) => {
        const data = await s.users.exportData(actor);
        res.setHeader('Content-Disposition', 'attachment; filename="talentflow-my-data.json"');
        res.type('application/json').send(JSON.stringify(data, null, 2));
      },
    })
    .add({
      method: 'post',
      path: '/users/me/deletion',
      summary: 'Request account deletion after the grace period',
      auth: 'user',
      rateLimit: 5,
      handler: ({ actor }) => s.users.requestDeletion(actor),
    })
    .add({
      method: 'delete',
      path: '/users/me/deletion',
      summary: 'Cancel a pending deletion',
      auth: 'user',
      status: 204,
      handler: ({ actor }) => s.users.cancelDeletion(actor),
    })
    .add({
      method: 'get',
      path: '/users/me/invitations',
      summary: 'Invitations addressed to me',
      auth: 'user',
      handler: ({ actor }) => s.organizations.myInvitations(actor),
    })
    .add({
      method: 'post',
      path: '/users/me/invitations/{id}/accept',
      summary: 'Accept an invitation (development mode; Clerk uses the email link)',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.organizations.acceptInvitation(actor, params.id),
    });
}

export function organizationRoutes(r: RouteBuilder, { services: s, disconnectUser }: AppContext) {
  r.add({
    method: 'post',
    path: '/organizations',
    summary: 'Create an organization and become its admin',
    auth: 'user',
    body: createOrgSchema,
    status: 201,
    rateLimit: 5,
    handler: ({ actor, body }) => s.organizations.create(actor, body.name),
  })
    .add({
      method: 'get',
      path: '/organizations/current',
      summary: 'Read the active organization',
      auth: 'org',
      handler: ({ actor }) => s.organizations.get(actor),
    })
    .add({
      method: 'put',
      path: '/organizations/current',
      summary: 'Update organization settings',
      auth: 'org',
      permission: 'org.settings',
      body: orgSettingsSchema,
      handler: ({ actor, body }) => s.organizations.updateSettings(actor, body),
    })
    .add({
      method: 'put',
      path: '/organizations/current/permissions',
      summary: 'Configure what recruiters and hiring managers can do',
      auth: 'org',
      permission: 'org.settings',
      body: rolePermissionsSchema,
      handler: ({ actor, body }) => s.organizations.updateRolePermissions(actor, body),
    })
    .add({
      method: 'get',
      path: '/organizations/current/members',
      summary: 'List members',
      auth: 'org',
      handler: ({ actor }) => s.organizations.members(actor),
    })
    .add({
      method: 'patch',
      path: '/organizations/current/members/{id}',
      summary: 'Change a member’s role',
      auth: 'org',
      permission: 'org.members',
      params: idParams,
      body: memberRoleSchema,
      status: 204,
      handler: async ({ actor, params, body }) => {
        await s.organizations.changeRole(actor, params.id, body.role);
      },
    })
    .add({
      method: 'delete',
      path: '/organizations/current/members/{id}',
      summary: 'Remove a member',
      auth: 'org',
      permission: 'org.members',
      params: idParams,
      status: 204,
      handler: async ({ actor, params }) => disconnectUser(await s.organizations.removeMember(actor, params.id)),
    })
    .add({
      method: 'get',
      path: '/organizations/current/invitations',
      summary: 'List invitations',
      auth: 'org',
      permission: 'org.members',
      handler: ({ actor }) => s.organizations.invitations(actor),
    })
    .add({
      method: 'post',
      path: '/organizations/current/invitations',
      summary: 'Invite someone',
      auth: 'org',
      permission: 'org.members',
      body: inviteSchema,
      status: 201,
      rateLimit: 20,
      handler: ({ actor, body }) => s.organizations.invite(actor, body),
    })
    .add({
      method: 'delete',
      path: '/organizations/current/invitations/{id}',
      summary: 'Revoke an invitation',
      auth: 'org',
      permission: 'org.members',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.organizations.revokeInvitation(actor, params.id),
    });
}

export function candidateRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/candidates/me',
    summary: 'My candidate profile',
    auth: 'user',
    handler: ({ actor }) => s.users.getProfile(actor),
  })
    .add({
      method: 'put',
      path: '/candidates/me',
      summary: 'Update my candidate profile',
      auth: 'user',
      body: candidateProfileSchema,
      handler: ({ actor, body }) => s.users.updateProfile(actor, body),
    })
    .add({
      method: 'get',
      path: '/candidates',
      summary: 'Search people who applied to this organization',
      auth: 'org',
      permission: 'candidates.search',
      query: applicationListSchema,
      rateLimit: 120,
      handler: async ({ actor, query }) => paged(await s.applications.list(actor, query)),
    })
    .add({
      method: 'get',
      path: '/candidates/saved-searches',
      summary: 'My saved searches',
      auth: 'org',
      permission: 'candidates.search',
      handler: ({ actor }) => s.applications.savedSearches(actor),
    })
    .add({
      method: 'post',
      path: '/candidates/saved-searches',
      summary: 'Save a search',
      auth: 'org',
      permission: 'candidates.search',
      body: savedSearchSchema,
      status: 201,
      handler: ({ actor, body }) => s.applications.saveSearch(actor, body),
    })
    .add({
      method: 'delete',
      path: '/candidates/saved-searches/{id}',
      summary: 'Delete a saved search',
      auth: 'org',
      permission: 'candidates.search',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.applications.deleteSearch(actor, params.id),
    });
}

export function notificationRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/notifications',
    summary: 'My notifications',
    auth: 'user',
    query: notificationListSchema,
    handler: async ({ actor, query }) => paged(await s.notifications.list(actor.userId, query)),
  })
    .add({
      method: 'get',
      path: '/notifications/unread-count',
      summary: 'Unread count',
      auth: 'user',
      handler: ({ actor }) => s.notifications.unreadCount(actor.userId),
    })
    .add({
      method: 'post',
      path: '/notifications/read-all',
      summary: 'Mark all as read',
      auth: 'user',
      handler: ({ actor }) => s.notifications.markAllRead(actor.userId),
    })
    .add({
      method: 'post',
      path: '/notifications/{id}/read',
      summary: 'Mark one as read',
      auth: 'user',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.notifications.markRead(actor.userId, params.id),
    });
}

export function auditRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/audit-logs',
    summary: 'Organization audit log',
    auth: 'org',
    permission: 'org.audit',
    query: auditQuerySchema,
    handler: async ({ actor, query }) => paged(await s.audit.list(actor.organizationId, query)),
  });
}

export function adminRoutes(r: RouteBuilder, { services: s, disconnectUser }: AppContext) {
  r.add({
    method: 'get',
    path: '/admin/overview',
    summary: 'Platform totals and AI usage',
    auth: 'platform',
    handler: ({ actor }) => s.admin.overview(actor),
  })
    .add({
      method: 'get',
      path: '/admin/health',
      summary: 'Live service health',
      auth: 'platform',
      handler: ({ actor }) => s.admin.health(actor),
    })
    .add({
      method: 'get',
      path: '/admin/organizations',
      summary: 'List organizations',
      auth: 'platform',
      query: adminOrgListSchema,
      handler: async ({ actor, query }) => paged(await s.admin.organizations(actor, query)),
    })
    .add({
      method: 'patch',
      path: '/admin/organizations/{id}',
      summary: 'Suspend or restore an organization',
      auth: 'platform',
      params: idParams,
      body: adminStatusSchema,
      status: 204,
      handler: ({ actor, params, body }) => s.admin.setOrganizationStatus(actor, params.id, body.status, body.reason),
    })
    .add({
      method: 'get',
      path: '/admin/users',
      summary: 'List users',
      auth: 'platform',
      query: adminOrgListSchema,
      handler: async ({ actor, query }) => paged(await s.admin.users(actor, query)),
    })
    .add({
      method: 'patch',
      path: '/admin/users/{id}',
      summary: 'Suspend or restore a user',
      auth: 'platform',
      params: idParams,
      body: adminStatusSchema,
      status: 204,
      handler: async ({ actor, params, body }) => {
        await s.admin.setUserStatus(actor, params.id, body.status, body.reason);
        if (body.status === 'suspended') disconnectUser(params.id);
      },
    })
    .add({
      method: 'get',
      path: '/admin/settings',
      summary: 'Platform settings',
      auth: 'platform',
      handler: () => s.settings.get(),
    })
    .add({
      method: 'put',
      path: '/admin/settings',
      summary: 'Update platform settings',
      auth: 'platform',
      body: platformSettingsSchema,
      handler: ({ actor, body }) => s.admin.updateSettings(actor, body),
    })
    .add({
      method: 'get',
      path: '/admin/audit-logs',
      summary: 'Platform-level audit events',
      auth: 'platform',
      query: auditQuerySchema,
      handler: async ({ query }) => paged(await s.audit.list(null, query)),
    });
}

/** Registered only when AUTH_MODE=dev, which cannot start in production. */
export function devAuthRoutes(r: RouteBuilder, { services: s, deps }: AppContext) {
  const token = async (externalId: string) => ({ token: await issueDevToken(deps.env.DEV_AUTH_SECRET, externalId) });
  r.add({
    method: 'get',
    path: '/dev-auth/users',
    summary: 'Demo accounts',
    auth: 'public',
    handler: async () =>
      (
        await UserModel.find({ externalId: /^dev_seed_/, status: 'active' })
          .select('email name')
          .sort({ createdAt: 1 })
          .lean()
      ).map((u) => ({ email: u.email, name: u.name })),
  })
    .add({
      method: 'post',
      path: '/dev-auth/sign-in',
      summary: 'Sign in locally',
      auth: 'public',
      body: devLoginSchema,
      rateLimit: 60,
      handler: async ({ body }) => {
        const user = await UserModel.findOne({ email: body.email, externalId: /^dev_/, status: { $ne: 'deleted' } });
        if (!user) throw new NotFoundError('Account');
        return token(user.externalId);
      },
    })
    .add({
      method: 'post',
      path: '/dev-auth/sign-up',
      summary: 'Create a local account',
      auth: 'public',
      body: devSignUpSchema,
      status: 201,
      rateLimit: 30,
      handler: async ({ body }) => {
        if (await UserModel.exists({ email: body.email, status: { $ne: 'deleted' } }))
          throw new ConflictError('An account with this email already exists');
        const user = await s.users.syncUser({
          externalId: `dev_${randomKey(10)}`,
          email: body.email,
          name: body.name,
          platformAdmin: false,
          updatedAt: Date.now(),
        });
        return token(user.externalId);
      },
    });
}
