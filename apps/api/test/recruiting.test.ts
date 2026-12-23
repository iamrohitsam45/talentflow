import {
  ApplicationModel,
  AuditLogModel,
  FileAssetModel,
  InterviewModel,
  NotificationModel,
  StageHistoryModel,
  UserModel,
  type JobName,
} from '@talentflow/server-core';
import { createHarness, inDays, type Client, type Harness } from './harness';

let h: Harness;
let org: Awaited<ReturnType<Harness['createOrg']>>;
let recruiter: Client;
let manager: Client;
let jobId: string;
beforeAll(async () => {
  h = await createHarness();
  org = await h.createOrg('Hire Co');
  recruiter = await org.add('Rae Recruiter', 'recruiter');
  manager = await org.add('Max Manager', 'hiring_manager');
  jobId = await h.publishJob(recruiter, { hiringManagerIds: [manager.userId] });
});
afterAll(() => h.close());
const move = (c: Client, id: string, stage: string, expectedVersion: number, extra: object = {}) =>
  c.post(`/applications/${id}/stage`, { stage, expectedVersion, ...extra });
const interview = (applicationId: string, startsAt: string, who = manager, extra: object = {}) => ({
  applicationId,
  type: 'technical',
  startsAt,
  durationMinutes: 60,
  timeZone: 'Asia/Kolkata',
  meetingUrl: 'https://meet.example.com/x',
  interviewerIds: [who.userId],
  ...extra,
});

describe('jobs', () => {
  it('validates input and names each bad field', async () => {
    const res = await recruiter
      .post('/jobs/manage', h.jobInput({ title: '', minExperience: 9, maxExperience: 2 }))
      .expect(422);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['title']));
    const range = await recruiter.post('/jobs/manage', h.jobInput({ minExperience: 9, maxExperience: 2 })).expect(422);
    expect(range.body.error.details[0].path).toBe('maxExperience');
  });
  it('sanitizes rich text on write', async () => {
    const { body } = await recruiter
      .post(
        '/jobs/manage',
        h.jobInput({
          descriptionHtml:
            '<p onclick="x()">Hello <script>alert(1)</script><a href="javascript:alert(1)">link</a><img src=x onerror=alert(1)></p>',
        }),
      )
      .expect(201);
    expect(body.data.descriptionHtml).not.toMatch(/script|onclick|onerror|javascript:|<img/);
    expect(body.data.descriptionHtml).toContain('Hello');
  });
  it('follows the draft, published, closed, archived lifecycle', async () => {
    const id = (await recruiter.post('/jobs/manage', h.jobInput()).expect(201)).body.data.id;
    const status = (s: string) => recruiter.post(`/jobs/manage/${id}/status`, { status: s });
    await h.http.get(`/api/v1/jobs/${id}`).expect(404);
    await status('closed').expect(409);
    await status('published').expect(200);
    await h.http.get(`/api/v1/jobs/${id}`).expect(200);
    await status('closed').expect(200);
    await status('archived').expect(200);
    await status('published').expect(409);
    const copy = (await recruiter.post(`/jobs/manage/${id}/duplicate`).expect(201)).body.data;
    expect(copy).toMatchObject({ status: 'draft', title: 'Full Stack Engineer (copy)' });
  });
  it('refuses an edit based on an old version', async () => {
    const job = (await recruiter.post('/jobs/manage', h.jobInput()).expect(201)).body.data;
    await recruiter.put(`/jobs/manage/${job.id}`, { ...h.jobInput({ title: 'First' }), version: 0 }).expect(200);
    const res = await org.admin
      .put(`/jobs/manage/${job.id}`, { ...h.jobInput({ title: 'Second' }), version: 0 })
      .expect(409);
    expect(res.body.error.code).toBe('STALE_VERSION');
  });
  it('filters public listings', async () => {
    const find = async (q: string) => (await h.http.get(`/api/v1/jobs?${q}`).expect(200)).body.meta.total;
    expect(await find('q=full stack')).toBeGreaterThan(0);
    expect(await find('q=.*')).toBe(0);
    expect(await find('skills=react,node.js&location=beng&maxYears=3')).toBeGreaterThan(0);
    expect(await find('maxYears=1')).toBe(0);
    expect(await find('workModels=remote')).toBe(0);
  });
});

describe('applications', () => {
  it('rejects a second application, including simultaneous ones', async () => {
    const c = await h.signUp('Double Click');
    await c.get('/candidates/me');
    const resumeId = await h.uploadResume(c);
    const body = { jobId, resumeId, aiNoticeAcknowledged: true };
    await c.post('/applications', { jobId, resumeId }).expect(422);
    const results = await Promise.all([1, 2, 3].map(() => c.post('/applications', body)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await ApplicationModel.countDocuments({ organizationId: org.id, candidateId: c.userId })).toBe(1);
    expect((await c.post('/applications', body).expect(409)).body.error.code).toBe('ALREADY_APPLIED');
  });
  it('replays the first response for a repeated Idempotency-Key', async () => {
    const c = await h.signUp('Idem Potent');
    await c.get('/candidates/me');
    const body = { jobId, resumeId: await h.uploadResume(c), aiNoticeAcknowledged: true };
    const first = await c.post('/applications', body).set('Idempotency-Key', 'key-12345678').expect(201);
    const again = await c.post('/applications', body).set('Idempotency-Key', 'key-12345678').expect(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body.data.id).toBe(first.body.data.id);
    await c
      .post('/applications', { ...body, coverLetter: 'changed' })
      .set('Idempotency-Key', 'key-12345678')
      .expect(409);
  });
  it('blocks closed jobs, staff of the same organization and unscanned files', async () => {
    const closed = await h.publishJob(recruiter);
    await recruiter.post(`/jobs/manage/${closed}/status`, { status: 'closed' }).expect(200);
    const c = await h.signUp('Late Person');
    await c.get('/candidates/me');
    const resumeId = await h.uploadResume(c);
    await c.post('/applications', { jobId: closed, resumeId, aiNoticeAcknowledged: true }).expect(404);
    const file = await c.upload(await h.resumeFor('Fresh File'), 'new.pdf').expect(201);
    const fresh = await c.post('/resumes', { fileId: file.body.data.file.id }).expect(201);
    await c.post('/applications', { jobId, resumeId: fresh.body.data.id, aiNoticeAcknowledged: true }).expect(400);
    await recruiter.get('/candidates/me');
    await recruiter
      .post('/applications', { jobId, resumeId: await h.uploadResume(recruiter, 'Rae'), aiNoticeAcknowledged: true })
      .expect(403);
  });
});

describe('stage transitions', () => {
  it('records history and an audit event for every move', async () => {
    const { applicationId: id } = await h.applyTo(jobId);
    const res = await move(recruiter, id, 'under_review', 0).expect(200);
    expect(res.body.data).toMatchObject({ stage: 'under_review', version: 1 });
    expect(await StageHistoryModel.countDocuments({ organizationId: org.id, applicationId: id })).toBe(2);
    const audit = await AuditLogModel.findOne({ targetId: id, action: 'application.stage_changed' }).lean();
    expect(audit).toMatchObject({
      actorName: 'Rae Recruiter',
      metadata: { from: 'applied', to: 'under_review', humanConfirmed: false },
    });
  });
  it('rejects impossible moves', async () => {
    const { applicationId: id } = await h.applyTo(jobId);
    for (const stage of ['hired', 'offer_extended'])
      expect((await move(recruiter, id, stage, 0, { confirm: true, reason: 'x' }).expect(409)).body.error.code).toBe(
        'INVALID_TRANSITION',
      );
    await move(recruiter, id, 'withdrawn', 0).expect(409);
    await move(recruiter, id, 'nonsense', 0).expect(422);
  });
  it('needs a person to confirm and explain hiring decisions', async () => {
    const { applicationId: id, candidate } = await h.applyTo(jobId);
    expect((await move(recruiter, id, 'rejected', 0).expect(400)).body.error.code).toBe('CONFIRMATION_REQUIRED');
    expect((await move(recruiter, id, 'rejected', 0, { confirm: true }).expect(400)).body.error.code).toBe(
      'REASON_REQUIRED',
    );
    await move(manager, id, 'rejected', 0, { confirm: true, reason: 'Role needs PostgreSQL' }).expect(200);
    await candidate.post(`/applications/mine/${id}/withdraw`).expect(409);
  });
  it('lets only one of two simultaneous changes win', async () => {
    const { applicationId: id } = await h.applyTo(jobId);
    const results = await Promise.all([move(recruiter, id, 'under_review', 0), move(org.admin, id, 'shortlisted', 0)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error).toMatchObject({ code: 'STALE_VERSION', details: { version: 1 } });
    // The losing transaction leaves nothing behind.
    expect(await StageHistoryModel.countDocuments({ organizationId: org.id, applicationId: id })).toBe(2);
    expect(await AuditLogModel.countDocuments({ targetId: id, action: 'application.stage_changed' })).toBe(1);
  });
  it('reports bulk results one by one and refuses bulk decisions', async () => {
    const one = await h.applyTo(jobId);
    const two = await h.applyTo(jobId);
    const items = [
      { id: one.applicationId, expectedVersion: 0 },
      { id: two.applicationId, expectedVersion: 7 },
    ];
    const { body } = await recruiter.post('/applications/bulk-move', { items, stage: 'under_review' }).expect(200);
    expect(body.data).toMatchObject({ moved: 1, results: [{ ok: true }, { ok: false }] });
    expect(
      (await recruiter.post('/applications/bulk-move', { items, stage: 'rejected' }).expect(400)).body.error.code,
    ).toBe('BULK_DECISION_BLOCKED');
    await manager.post('/applications/bulk-move', { items, stage: 'under_review' }).expect(403);
  });
  it('withdraws and cancels upcoming interviews', async () => {
    const { applicationId: id, candidate } = await h.applyTo(jobId);
    const i = await recruiter.post('/interviews', interview(id, inDays(20, 3))).expect(201);
    await candidate.post(`/applications/mine/${id}/withdraw`, { reason: 'New job' }).expect(200);
    expect((await InterviewModel.findOne({ organizationId: org.id, _id: i.body.data.id }))!.status).toBe('cancelled');
  });
});

describe('interviews', () => {
  let id: string;
  let candidate: Client;
  beforeAll(async () => {
    ({ applicationId: id, candidate } = await h.applyTo(jobId, 'Inter Viewee'));
  });

  it('schedules, notifies both sides and returns a calendar file', async () => {
    const { body } = await recruiter.post('/interviews', interview(id, inDays(5))).expect(201);
    await h.drain();
    const mails = h.email.sent.filter((m) => m.attachments?.[0]?.content.includes(body.data.id));
    expect(mails.map((m) => m.to).sort()).toEqual([candidate.email, manager.email].sort());
    expect(mails[0]!.attachments![0]!.content).toContain('BEGIN:VCALENDAR');
    const ics = await candidate.get(`/interviews/mine/${body.data.id}/calendar`).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain(`DTSTART:${inDays(5).replace(/[-:]|\.\d+/g, '')}`);
    const mine = (await candidate.get('/interviews/mine').expect(200)).body.data[0];
    expect(mine.notes).toBeUndefined();
  });
  it('prevents overlapping and duplicate bookings, also under concurrency', async () => {
    const other = await h.applyTo(jobId);
    expect(
      (await recruiter.post('/interviews', interview(other.applicationId, inDays(5))).expect(409)).body.error.code,
    ).toBe('INTERVIEWER_BUSY');
    const slot = inDays(8);
    const [x, y] = [await h.applyTo(jobId), await h.applyTo(jobId)];
    const results = await Promise.all(
      [x, y].map((a) => recruiter.post('/interviews', interview(a.applicationId, slot))),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    await recruiter.post('/interviews', interview(id, inDays(5), recruiter)).expect(409);
  });
  it('rejects the past, bad time zones and unsafe links', async () => {
    await recruiter.post('/interviews', interview(id, inDays(-1))).expect(400);
    await recruiter.post('/interviews', interview(id, inDays(9), manager, { timeZone: 'Mars/Olympus' })).expect(422);
    await recruiter
      .post('/interviews', interview(id, inDays(9), manager, { meetingUrl: 'javascript:alert(1)' }))
      .expect(422);
  });
  it('reschedules with version checks and cancels with a reason', async () => {
    const { data } = (await recruiter.post('/interviews', interview(id, inDays(11))).expect(201)).body;
    const next = { startsAt: inDays(12), durationMinutes: 30, timeZone: 'Asia/Kolkata' };
    const moved = await recruiter.put(`/interviews/${data.id}/schedule`, { ...next, version: 0 }).expect(200);
    expect(moved.body.data).toMatchObject({ version: 1, durationMinutes: 30 });
    await recruiter.put(`/interviews/${data.id}/schedule`, { ...next, version: 0 }).expect(409);
    await recruiter.post(`/interviews/${data.id}/cancel`, {}).expect(422);
    await recruiter.post(`/interviews/${data.id}/cancel`, { reason: 'Interviewer is away' }).expect(200);
    await recruiter.post(`/interviews/${data.id}/cancel`, { reason: 'again' }).expect(409);
  });
  it('sends each reminder once, however often the sweep runs', async () => {
    const a = await h.applyTo(jobId);
    const { data } = (
      await recruiter.post('/interviews', interview(a.applicationId, inDays(15), recruiter)).expect(201)
    ).body;
    const at = (hoursBefore: number) => new Date(new Date(data.startsAt).getTime() - hoursBefore * 3_600_000);
    const count = () =>
      NotificationModel.countDocuments({ userId: a.candidate.userId, category: 'interview_reminder' });
    await h.services.interviews.sendDueReminders(at(23));
    await Promise.all([h.services.interviews.sendDueReminders(at(22)), h.services.interviews.sendDueReminders(at(22))]);
    expect(await count()).toBe(1);
    await h.services.interviews.sendDueReminders(at(0.5));
    await h.services.interviews.sendDueReminders(at(0.4));
    expect(await count()).toBe(2);
  });
  it('keeps feedback independent until each interviewer submits', async () => {
    const a = await h.applyTo(jobId);
    const { data } = (
      await recruiter
        .post(
          '/interviews',
          interview(a.applicationId, inDays(16), manager, { interviewerIds: [manager.userId, recruiter.userId] }),
        )
        .expect(201)
    ).body;
    const fb = {
      ratings: [{ criterion: 'Depth', score: 4 }],
      strengths: 'Clear',
      concerns: 'None',
      recommendation: 'yes',
    };
    await manager.post(`/interviews/${data.id}/feedback`, fb).expect(409);
    await InterviewModel.updateOne(
      { organizationId: org.id, _id: data.id },
      { startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date() },
    );
    await manager.post(`/interviews/${data.id}/feedback`, fb).expect(204);
    await manager.post(`/interviews/${data.id}/feedback`, fb).expect(409);
    expect((await recruiter.get(`/interviews/${data.id}/feedback`)).body.data).toEqual({ hidden: true, items: [] });
    expect((await manager.get(`/interviews/${data.id}/feedback`)).body.data.items).toHaveLength(1);
    await org.admin.post(`/interviews/${data.id}/feedback`, fb).expect(404);
  });
});

describe('notifications and queues', () => {
  it('delivers in-app notifications, counts and read state', async () => {
    const { candidate, applicationId } = await h.applyTo(jobId);
    await move(recruiter, applicationId, 'under_review', 0).expect(200);
    const list = (await candidate.get('/notifications').expect(200)).body.data;
    expect(list[0]).toMatchObject({ category: 'application_status_changed', readAt: null });
    expect(h.realtime.events).toContainEqual({
      target: `user:${candidate.userId}`,
      event: { type: 'notification', id: list[0].id },
    });
    const count = async () => (await candidate.get('/notifications/unread-count')).body.data.count;
    const before = await count();
    await candidate.post(`/notifications/${list[0].id}/read`).expect(204);
    expect(await count()).toBe(before - 1);
    await recruiter.post(`/notifications/${list[0].id}/read`).expect(404);
    await candidate.post('/notifications/read-all').expect(200);
    expect(await count()).toBe(0);
  });
  it('honours preferences', async () => {
    const { candidate, applicationId } = await h.applyTo(jobId);
    const prefs = (await candidate.get('/users/me/notification-preferences')).body.data;
    prefs.application_status_changed = { inApp: true, email: false };
    await candidate.put('/users/me/notification-preferences', prefs).expect(200);
    const sent = h.email.sent.length;
    await move(recruiter, applicationId, 'under_review', 0).expect(200);
    await h.drain();
    expect(h.email.sent.slice(sent).filter((m) => m.to === candidate.email)).toHaveLength(0);
  });
  it('retries failed emails without sending twice', async () => {
    const { candidate, applicationId } = await h.applyTo(jobId);
    h.email.failNext = 2;
    await move(recruiter, applicationId, 'under_review', 0).expect(200);
    const sent = h.email.sent.length;
    await h.drain();
    const mine = () => h.email.sent.slice(sent).filter((m) => m.to === candidate.email);
    expect(mine()).toHaveLength(1);
    const n = (await NotificationModel.findOne({ userId: candidate.userId, category: 'application_status_changed' }))!;
    expect(n.email).toMatchObject({ status: 'sent', attempts: 3 });
    await h.handlers['email.send']({ notificationId: String(n._id) });
    expect(mine()).toHaveLength(1);
  });
  it('gives up on poison jobs after the limit and keeps them for inspection', async () => {
    await h.queue.enqueue('nope' as JobName, {} as never);
    await h.drain();
    expect(h.queue.dead.at(-1)).toMatchObject({ name: 'nope' });
  });
  it('recovers work whose queue message was lost', async () => {
    const c = await h.signUp('Lost Message');
    const f = await c.upload(await h.resumeFor('Lost Message'), 'x.pdf').expect(201);
    h.queue.pending.length = 0;
    expect(await h.services.maintenance.recoverStuckJobs(-1000)).toBeGreaterThan(0);
    await h.drain();
    expect((await FileAssetModel.findById(f.body.data.file.id))!.status).toBe('clean');
  });
});

describe('search, analytics and export', () => {
  it('searches by skill, experience and name with pagination', async () => {
    const { candidate } = await h.applyTo(jobId, 'Zebulon Searchable');
    const profile = (await candidate.get('/candidates/me')).body.data;
    expect(profile.completion.percent).toBeLessThan(100);
    const total = async (q: string) => (await recruiter.get(`/candidates?${q}`).expect(200)).body.meta.total;
    expect(await total('q=zebulon')).toBe(1);
    expect(await total('q=zebulon&skills=cobol')).toBe(0);
    expect((await recruiter.get('/candidates?pageSize=2').expect(200)).body.data).toHaveLength(2);
    await recruiter.get('/candidates?pageSize=5000').expect(422);
    await manager.get('/candidates').expect(403);
    const s = await recruiter
      .post('/candidates/saved-searches', { name: 'Mine', filters: { q: 'zebulon' } })
      .expect(201);
    expect((await org.admin.get('/candidates/saved-searches')).body.data).toEqual([]);
    await recruiter.delete(`/candidates/saved-searches/${s.body.data.id}`).expect(204);
  });
  it('computes analytics from stored records', async () => {
    const own = await h.createOrg('Numbers Co');
    const job = await h.publishJob(own.admin);
    const apps = [await h.applyTo(job), await h.applyTo(job), await h.applyTo(job)];
    await move(own.admin, apps[0]!.applicationId, 'under_review', 0).expect(200);
    await move(own.admin, apps[0]!.applicationId, 'technical_interview', 1).expect(200);
    await move(own.admin, apps[1]!.applicationId, 'rejected', 0, { confirm: true, reason: 'x' }).expect(200);
    const a = (await own.admin.get('/analytics').expect(200)).body.data;
    expect(a.totals).toMatchObject({ activeJobs: 1, applications: 3, hires: 0 });
    const reached = Object.fromEntries(a.funnel.map((f: { stage: string; reached: number }) => [f.stage, f.reached]));
    expect(reached).toMatchObject({ applied: 3, under_review: 1, technical_interview: 1, managerial_interview: 0 });
    expect(a.stageDistribution.find((s: { stage: string }) => s.stage === 'rejected').count).toBe(1);
    expect(a.applicationsPerJob[0]).toMatchObject({ count: 3, interviewed: 1 });
    expect(a.applicationsOverTime.reduce((n: number, d: { count: number }) => n + d.count, 0)).toBe(3);
    const pdf = await own.admin.get('/analytics/reports/summary.pdf').expect(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('neutralizes spreadsheet formulas in exports', async () => {
    await h.applyTo(jobId, '=HYPERLINK("http://evil","x")');
    const res = await recruiter.get('/analytics/reports/applications').expect(200);
    expect(res.headers['content-disposition']).toContain('.csv');
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    await manager.get('/analytics/reports/applications').expect(403);
  });
});

describe('invalid input', () => {
  it('rejects operators, malformed JSON and bad ids', async () => {
    await recruiter.post('/dev-auth/sign-in', { email: { $ne: null } }).expect(400);
    await recruiter.get('/applications?stages[$ne]=applied').expect(400);
    await recruiter.get('/applications/not-an-id').expect(422);
    await recruiter.post('/jobs/manage').set('Content-Type', 'application/json').send('{bad').expect(400);
    const res = await recruiter.get('/nothing-here').expect(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND', requestId: expect.any(String) } });
  });
});

describe('privacy', () => {
  it('erases a person after the grace period and keeps counts', async () => {
    const { candidate, applicationId } = await h.applyTo(jobId, 'Forget Me');
    const files = await FileAssetModel.find({ ownerId: candidate.userId });
    await candidate.post('/users/me/deletion').expect(200);
    expect(await h.services.maintenance.eraseDueUsers()).toBe(0);
    await UserModel.updateOne({ _id: candidate.userId }, { deletionScheduledFor: new Date(Date.now() - 1000) });
    expect(await h.services.maintenance.eraseDueUsers()).toBe(1);
    await candidate.get('/users/me').expect(401);
    for (const f of files) expect(await h.deps.storage.size(f.storageKey)).toBeNull();
    const app = (await recruiter.get(`/applications/${applicationId}`).expect(200)).body.data;
    expect(app.candidate).toMatchObject({ name: 'Deleted candidate', email: 'deleted@invalid.example', skills: [] });
    expect(app.resumeFile).toBeNull();
  });
  it('applies the organization’s retention limit to closed applications only', async () => {
    const own = await h.createOrg('Retention Co');
    const job = await h.publishJob(own.admin);
    const [closed, active] = [await h.applyTo(job, 'Closed One'), await h.applyTo(job, 'Active One')];
    await move(own.admin, closed.applicationId, 'rejected', 0, { confirm: true, reason: 'x' }).expect(200);
    await ApplicationModel.updateMany(
      { organizationId: own.id },
      { stageChangedAt: new Date(Date.now() - 800 * 86_400_000) },
    );
    expect(await h.services.maintenance.applyRetention()).toBe(1);
    const name = async (id: string) => (await own.admin.get(`/applications/${id}`)).body.data.candidate.name;
    expect(await name(closed.applicationId)).toBe('Deleted candidate');
    expect(await name(active.applicationId)).toBe('Active One');
  });
  it('will not delete the only admin of an organization', async () => {
    expect((await org.admin.post('/users/me/deletion').expect(409)).body.error.code).toBe('LAST_ADMIN');
  });
});
