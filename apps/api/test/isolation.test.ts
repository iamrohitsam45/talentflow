import { ApplicationModel, JobModel } from '@talentflow/server-core';
import { createHarness, inDays, type Client, type Harness } from './harness';

let h: Harness;
let a: {
  recruiter: Client;
  manager: Client;
  job: string;
  application: string;
  candidate: Client;
  file: string;
  interview: string;
};
let intruder: Client;
beforeAll(async () => {
  h = await createHarness();
  const orgA = await h.createOrg('Org A');
  const orgB = await h.createOrg('Org B');
  const recruiter = await orgA.add('A Recruiter', 'recruiter');
  const manager = await orgA.add('A Manager', 'hiring_manager');
  const job = await h.publishJob(recruiter);
  const { applicationId, candidate } = await h.applyTo(job);
  const detail = await recruiter.get(`/applications/${applicationId}`).expect(200);
  const interview = await recruiter
    .post('/interviews', {
      applicationId,
      type: 'technical',
      startsAt: inDays(3),
      durationMinutes: 60,
      timeZone: 'Asia/Kolkata',
      interviewerIds: [recruiter.userId],
    })
    .expect(201);
  a = {
    recruiter,
    manager,
    job,
    application: applicationId,
    candidate,
    file: detail.body.data.resumeFile.id,
    interview: interview.body.data.id,
  };
  intruder = orgB.admin;
});
afterAll(() => h.close());

describe('organization isolation', () => {
  it('hides every record of another organization, even from its admins', async () => {
    const id = a.application;
    const attempts: [string, Promise<{ status: number }>][] = [
      ['job', intruder.get(`/jobs/manage/${a.job}`)],
      ['criteria', intruder.get(`/jobs/manage/${a.job}/criteria`)],
      ['edit job', intruder.put(`/jobs/manage/${a.job}`, { ...h.jobInput(), version: 1 })],
      ['close job', intruder.post(`/jobs/manage/${a.job}/status`, { status: 'closed' })],
      ['application', intruder.get(`/applications/${id}`)],
      ['related', intruder.get(`/applications/${id}/related`)],
      ['move', intruder.post(`/applications/${id}/stage`, { stage: 'under_review', expectedVersion: 0 })],
      ['note', intruder.post(`/applications/${id}/notes`, { body: 'x' })],
      ['message', intruder.post(`/applications/${id}/messages`, { subject: 'x', body: 'x' })],
      ['recommendation', intruder.put(`/applications/${id}/recommendation`, { value: 'yes', rationale: 'x' })],
      ['analysis', intruder.get(`/resume-analysis/applications/${id}`)],
      [
        'override',
        intruder.put(`/resume-analysis/applications/${id}/override`, {
          skill: 'React',
          evidenceStatus: 'supported',
          note: 'x',
        }),
      ],
      ['file', intruder.get(`/files/${a.file}/staff-url`)],
      [
        'schedule',
        intruder.post('/interviews', {
          applicationId: id,
          type: 'hr',
          startsAt: inDays(4),
          durationMinutes: 30,
          timeZone: 'UTC',
          interviewerIds: [intruder.userId],
        }),
      ],
      ['cancel', intruder.post(`/interviews/${a.interview}/cancel`, { reason: 'x' })],
      ['feedback', intruder.get(`/interviews/${a.interview}/feedback`)],
      ['calendar', intruder.get(`/interviews/${a.interview}/calendar`)],
    ];
    for (const [name, request] of attempts) expect([name, (await request).status]).toEqual([name, 404]);
  });
  it('refuses the other organization’s id in the header', async () => {
    const orgA = a.recruiter.orgId!;
    for (const url of [
      '/applications',
      '/candidates',
      '/analytics',
      '/audit-logs',
      '/organizations/current/members',
      '/analytics/reports/applications',
    ])
      expect([url, (await intruder.in(orgA).get(url)).status]).toEqual([url, 403]);
  });
  it('returns nothing from lists, search, analytics and exports', async () => {
    expect((await intruder.get('/applications').expect(200)).body.meta.total).toBe(0);
    expect((await intruder.get('/candidates?q=Applicant').expect(200)).body.data).toEqual([]);
    expect((await intruder.get(`/analytics?jobId=${a.job}`).expect(200)).body.data.totals.applications).toBe(0);
    expect((await intruder.get('/analytics/reports/applications').expect(200)).text).not.toContain('Applicant');
    expect((await intruder.get('/interviews').expect(200)).body.data).toEqual([]);
  });
  it('rejects people from another organization as interviewers or job owners', async () => {
    await a.recruiter.post('/jobs/manage', h.jobInput({ hiringManagerIds: [intruder.userId] })).expect(400);
    await a.recruiter
      .post('/interviews', {
        applicationId: a.application,
        type: 'hr',
        startsAt: inDays(5),
        durationMinutes: 30,
        timeZone: 'UTC',
        interviewerIds: [intruder.userId],
      })
      .expect(400);
  });
  it('makes an unscoped database query throw', async () => {
    await expect(ApplicationModel.find({ stage: 'applied' })).rejects.toThrow('Tenant guard');
    await expect(JobModel.updateMany({}, { title: 'x' })).rejects.toThrow('Tenant guard');
    await expect(ApplicationModel.aggregate([{ $match: { stage: 'applied' } }])).rejects.toThrow('Tenant guard');
  });
});

describe('record-level access', () => {
  it('limits hiring managers to applications assigned to them', async () => {
    await a.manager.get(`/applications/${a.application}`).expect(404);
    await a.manager.get(`/files/${a.file}/staff-url`).expect(404);
    expect((await a.manager.get('/applications').expect(200)).body.meta.total).toBe(0);
    const job = (await a.recruiter.get(`/jobs/manage/${a.job}`)).body.data;
    await a.recruiter
      .put(`/jobs/manage/${a.job}`, { ...h.jobInput(), hiringManagerIds: [a.manager.userId], version: job.version })
      .expect(200);
    await a.manager.get(`/applications/${a.application}`).expect(200);
    await a.manager.get(`/files/${a.file}/staff-url`).expect(200);
    await a.manager
      .post(`/applications/${a.application}/stage`, { stage: 'under_review', expectedVersion: 0 })
      .expect(403);
  });
  it('keeps candidates out of each other’s records', async () => {
    const other = await h.signUp('Other Candidate');
    await other.get(`/applications/mine/${a.application}`).expect(404);
    await other.get(`/files/${a.file}/url`).expect(404);
    await other.delete(`/files/${a.file}`).expect(404);
    await other.post('/applications', { jobId: a.job, resumeId: a.file, aiNoticeAcknowledged: true }).expect(404);
    await a.candidate.get(`/files/${a.file}/url`).expect(200);
    // Being signed in is not membership.
    await other.in(a.recruiter.orgId!).get('/applications').expect(403);
  });
  it('never shows staff notes or reasons to the candidate', async () => {
    await a.recruiter.post(`/applications/${a.application}/notes`, { body: 'PRIVATE-NOTE' }).expect(204);
    await a.recruiter
      .post(`/applications/${a.application}/stage`, {
        stage: 'rejected',
        expectedVersion: 0,
        confirm: true,
        reason: 'PRIVATE-REASON',
      })
      .expect(200);
    const mine = JSON.stringify((await a.candidate.get(`/applications/mine/${a.application}`).expect(200)).body);
    const exported = JSON.stringify((await a.candidate.get('/users/me/export').expect(200)).body);
    for (const text of [mine, exported]) expect(text).not.toMatch(/PRIVATE-/);
  });
});
