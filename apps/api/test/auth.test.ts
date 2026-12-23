import { AuditLogModel, MembershipModel, UserModel, WebhookEventModel, loadEnv } from '@talentflow/server-core';
import { issueDevToken } from '../src/middleware/auth';
import { createHarness, type Client, type Harness } from './harness';

let h: Harness;
let org: Awaited<ReturnType<Harness['createOrg']>>;
let recruiter: Client;
let manager: Client;
beforeAll(async () => {
  h = await createHarness();
  org = await h.createOrg('Alpha');
  recruiter = await org.add('Alpha Recruiter', 'recruiter');
  manager = await org.add('Alpha Manager', 'hiring_manager');
});
afterAll(() => h.close());

describe('authentication', () => {
  it('rejects missing, malformed and wrongly signed tokens', async () => {
    await h.http.get('/api/v1/users/me').expect(401);
    await h.http.get('/api/v1/users/me').set('Authorization', 'Bearer nonsense').expect(401);
    const forged = await issueDevToken('another-secret-entirely', 'dev_x');
    await h.http.get('/api/v1/users/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });
  it('rejects expired sessions', async () => {
    const user = (await UserModel.findById(recruiter.userId))!;
    const expired = await issueDevToken(h.env.DEV_AUTH_SECRET, user.externalId, '-1m');
    await h.http.get('/api/v1/users/me').set('Authorization', `Bearer ${expired}`).expect(401);
  });
  it('requires a token on every endpoint not declared public', async () => {
    const secured = h.routes.filter((r) => !['public', 'optional'].includes(r.config.auth));
    expect(secured.length).toBeGreaterThan(80);
    for (const r of secured) {
      const url = `/api/v1${r.path.replace(/\{type\}/, 'jobs').replace(/\{\w+\}/g, '665f1f77bcf86cd799439011')}`;
      const res = await h.http[r.method as 'get'](url);
      expect([`${r.method} ${r.path}`, res.status]).toEqual([`${r.method} ${r.path}`, 401]);
    }
  });
  it('refuses development auth in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production', AUTH_MODE: 'dev', QUEUE_DRIVER: 'memory' })).toThrow(
      /Development auth cannot run in production/,
    );
  });
});

describe('role-based authorization', () => {
  it('ignores any role the client claims', async () => {
    await manager.get('/audit-logs').set('X-Role', 'org_admin').expect(403);
    await manager.post('/jobs/manage', { ...h.jobInput(), role: 'org_admin' }).expect(403);
  });
  it('gives each role its own abilities', async () => {
    await recruiter.get('/analytics').expect(200);
    await manager.get('/analytics').expect(403);
    await recruiter.get('/organizations/current/invitations').expect(403);
    await org.admin.get('/organizations/current/invitations').expect(200);
    await org.admin.get('/admin/overview').expect(403);
  });
  it('applies configured permissions immediately and never delegates admin-only ones', async () => {
    const base = { recruiter: ['jobs.read', 'applications.read_all'], hiring_manager: ['applications.read_assigned'] };
    await org.admin.put('/organizations/current/permissions', { ...base, recruiter: ['org.members'] }).expect(400);
    await org.admin.put('/organizations/current/permissions', base).expect(200);
    await recruiter.get('/analytics').expect(403);
    await org.admin
      .put('/organizations/current/permissions', {
        ...base,
        recruiter: ['jobs.read', 'jobs.write', 'jobs.publish', 'applications.read_all', 'analytics.read'],
      })
      .expect(200);
    await recruiter.get('/analytics').expect(200);
  });
  it('cuts off a removed member at once, and protects the last admin', async () => {
    const temp = await org.add('Temp Person', 'recruiter');
    await temp.get('/jobs/manage').expect(200);
    const { body } = await org.admin.get('/organizations/current/members');
    const row = (body.data as { id: string; userId: string }[]).find((m) => m.userId === temp.userId)!;
    await org.admin.delete(`/organizations/current/members/${row.id}`).expect(204);
    await temp.get('/jobs/manage').expect(403);
    const self = (body.data as { id: string; userId: string }[]).find((m) => m.userId === org.admin.userId)!;
    const res = await org.admin.patch(`/organizations/current/members/${self.id}`, { role: 'recruiter' }).expect(409);
    expect(res.body.error.code).toBe('LAST_ADMIN');
  });
  it('lets a platform admin suspend an organization, and blocks its members', async () => {
    const other = await h.createOrg('Suspended Co');
    const boss = await h.signUp('Platform Boss');
    await boss.get('/admin/organizations').expect(403);
    await UserModel.updateOne({ _id: boss.userId }, { platformRole: 'platform_admin' });
    await boss.patch(`/admin/organizations/${other.id}`, { status: 'suspended', reason: 'Test' }).expect(204);
    await other.admin.get('/jobs/manage').expect(403);
    const log = await boss.get('/admin/audit-logs').expect(200);
    expect(log.body.data[0].action).toBe('organization.suspended');
    const health = await boss.get('/admin/health').expect(200);
    expect(health.body.data.services.find((x: { name: string }) => x.name === 'Database').ok).toBe(true);
    // No worker runs in this test, and the page must say so.
    expect(health.body.data.services.find((x: { name: string }) => x.name === 'Background worker').ok).toBe(false);
  });
});

describe('Clerk webhooks', () => {
  const user = (id: string, updated: number, first = 'Web') =>
    JSON.stringify({
      type: 'user.updated',
      object: 'event',
      data: {
        id,
        email_addresses: [{ id: 'e1', email_address: `${id}@example.com` }],
        primary_email_address_id: 'e1',
        first_name: first,
        last_name: 'Hook',
        image_url: '',
        public_metadata: {},
        updated_at: updated,
      },
    });
  const post = (payload: string, headers: Record<string, string>) =>
    h.http.post('/api/v1/webhooks/clerk').set(headers).set('Content-Type', 'application/json').send(payload);

  it('rejects bad signatures, changed bodies and old timestamps', async () => {
    const p = user('user_a', 1000);
    await post(p, {}).expect(400);
    await post(
      p,
      h.signWebhook(p, { secret: `whsec_${Buffer.from('wrong-secret-wrong-secret').toString('base64')}` }),
    ).expect(400);
    await post(p.replace('Web', 'Evil'), h.signWebhook(p)).expect(400);
    const replay = await post(p, h.signWebhook(p, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).expect(400);
    expect(replay.body.error.code).toBe('INVALID_SIGNATURE');
    expect(await UserModel.countDocuments({ externalId: 'user_a' })).toBe(0);
  });
  it('processes an event once and ignores the duplicate', async () => {
    const p = user('user_b', 1000);
    const headers = h.signWebhook(p);
    expect((await post(p, headers).expect(200)).body.data.status).toBe('processed');
    expect((await post(p, headers).expect(200)).body.data.status).toBe('duplicate');
    expect(await WebhookEventModel.countDocuments({ eventId: headers['svix-id'] })).toBe(1);
  });
  it('ignores an older update that arrives late', async () => {
    const newer = user('user_c', 2000, 'Newer');
    const older = user('user_c', 1000, 'Older');
    await post(newer, h.signWebhook(newer)).expect(200);
    await post(older, h.signWebhook(older)).expect(200);
    expect((await UserModel.findOne({ externalId: 'user_c' }))!.name).toBe('Newer Hook');
  });
  it('fails visibly and succeeds on redelivery', async () => {
    const payload = JSON.stringify({
      type: 'organizationMembership.created',
      object: 'event',
      data: {
        id: 'mem_1',
        role: 'org:recruiter',
        updated_at: 1,
        public_user_data: { user_id: 'user_late' },
        organization: { id: 'org_ext', name: 'Ext', slug: 'ext' },
      },
    });
    const headers = h.signWebhook(payload);
    await post(payload, headers).expect(500);
    const u = user('user_late', 1);
    await post(u, h.signWebhook(u)).expect(200);
    await post(payload, headers).expect(200);
    const late = (await UserModel.findOne({ externalId: 'user_late' }))!;
    expect((await MembershipModel.findOne({ userId: late._id }))!.role).toBe('recruiter');
  });
});

describe('audit log', () => {
  it('is append-only', async () => {
    await expect(AuditLogModel.deleteMany({})).rejects.toThrow('append-only');
    await expect(AuditLogModel.updateMany({}, { action: 'x' })).rejects.toThrow('append-only');
  });
});
