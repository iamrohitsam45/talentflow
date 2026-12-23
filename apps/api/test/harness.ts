import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  HeuristicScanner,
  LocalStorage,
  MemoryCache,
  MemoryQueue,
  MockAiProvider,
  MockEmail,
  NullPublisher,
  connectDatabase,
  createIdentity,
  createJobHandlers,
  createLogger,
  disconnectDatabase,
  ensureIndexes,
  loadEnv,
  type Env,
} from '@talentflow/server-core';
import type { OrgRole } from '@talentflow/shared-types';
import mongoose from 'mongoose';
import supertest from 'supertest';
import { resumePdf } from '../../../scripts/synthetic-resume';
import { createApp } from '../src/app';

export const WEBHOOK_SECRET = `whsec_${Buffer.from('test-webhook-secret-0123456789').toString('base64')}`;
export const PDF = 'application/pdf';

export async function createHarness(overrides: Record<string, string> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'tf-test-'));
  const base = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
  const uri = base.replace(/\/(\?|$)/, `/tf_test_${randomBytes(5).toString('hex')}$1`);
  const env: Env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    MONGODB_URI: uri,
    QUEUE_DRIVER: 'memory',
    AUTH_MODE: 'dev',
    LOCAL_STORAGE_DIR: dir,
    CLERK_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RATE_LIMIT_ENABLED: 'false',
    MULTER_MAX_MB: '1',
    AI_MAX_RETRIES: '1',
    ...overrides,
  });
  await connectDatabase(env.MONGODB_URI, 10);
  await ensureIndexes();
  const queue = new MemoryQueue();
  const email = new MockEmail();
  const ai = new MockAiProvider();
  const realtime = new NullPublisher();
  const deps = {
    env,
    logger: createLogger('test', 'silent'),
    queue,
    email,
    ai,
    realtime,
    cache: new MemoryCache(),
    scanner: new HeuristicScanner(),
    identity: createIdentity(env),
    storage: new LocalStorage(dir, env.SIGNING_SECRET, 'http://localhost', env.DOWNLOAD_URL_TTL_SECONDS),
  };
  const { app, services, routes, openapi } = createApp({ deps });
  const handlers = createJobHandlers(services);
  const http = supertest(app);

  /** A signed-in person. `org` adds the active-organization header. */
  class Client {
    constructor(
      readonly token: string,
      readonly userId: string,
      readonly email: string,
      readonly orgId?: string,
    ) {}
    in(orgId: string) {
      return new Client(this.token, this.userId, this.email, orgId);
    }
    private send(method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string) {
      const r = http[method](`/api/v1${url}`).set('Authorization', `Bearer ${this.token}`);
      return this.orgId ? r.set('X-Organization-Id', this.orgId) : r;
    }
    get = (url: string) => this.send('get', url);
    post = (url: string, body: object = {}) => this.send('post', url).send(body);
    put = (url: string, body: object = {}) => this.send('put', url).send(body);
    patch = (url: string, body: object = {}) => this.send('patch', url).send(body);
    delete = (url: string) => this.send('delete', url);
    upload = (buffer: Buffer, filename: string, kind = 'resume') =>
      this.send('post', '/files').field('kind', kind).attach('file', buffer, { filename, contentType: PDF });
  }
  let n = 0;
  async function signUp(name: string): Promise<Client> {
    const address = `${name.toLowerCase().replace(/\W+/g, '')}.${++n}@example.com`;
    const { body } = await http.post('/api/v1/dev-auth/sign-up').send({ email: address, name }).expect(201);
    const me = await http.get('/api/v1/users/me').set('Authorization', `Bearer ${body.data.token}`).expect(200);
    return new Client(body.data.token, me.body.data.user.id, address);
  }
  async function createOrg(name: string) {
    const owner = await signUp(`${name} Admin`);
    const { body } = await owner.post('/organizations', { name }).expect(201);
    const id = body.data.id as string;
    const admin = owner.in(id);
    const add = async (person: string, role: OrgRole) => {
      const c = await signUp(person);
      const invite = await admin.post('/organizations/current/invitations', { email: c.email, role }).expect(201);
      await c.post(`/users/me/invitations/${invite.body.data.id}/accept`).expect(200);
      return c.in(id);
    };
    return { id, admin, add };
  }
  const jobInput = (o: object = {}) => ({
    title: 'Full Stack Engineer',
    department: 'Engineering',
    descriptionHtml: '<p>Build our platform with React and Node.js. Kubernetes is nice to have.</p>',
    responsibilities: ['Ship features'],
    requiredSkills: ['React', 'Node.js', 'PostgreSQL'],
    preferredSkills: ['AWS'],
    minExperience: 3,
    maxExperience: 6,
    location: 'Bengaluru',
    employmentType: 'full_time',
    workModel: 'hybrid',
    recruiterIds: [],
    hiringManagerIds: [],
    ...o,
  });
  async function publishJob(staff: Client, o: object = {}): Promise<string> {
    const { body } = await staff.post('/jobs/manage', jobInput(o)).expect(201);
    await staff.post(`/jobs/manage/${body.data.id}/status`, { status: 'published' }).expect(200);
    return body.data.id as string;
  }
  const resumeFor = (name: string, extraLines: string[] = []) =>
    resumePdf({
      name,
      email: 'someone@example.com',
      headline: 'Engineer',
      summary: 'Engineer with 5 years of experience.',
      skills: ['ReactJS', 'NodeJS', 'AWS'],
      jobs: [
        {
          title: 'Software Engineer',
          company: 'Bluepeak Systems',
          dates: '2021 - Present',
          bullets: ['Built dashboards with React, cutting load time by 40%', 'Ran services in NodeJS'],
        },
      ],
      projects: [{ name: 'Trail Map', description: 'Offline maps' }],
      education: 'Example University - B.E. Computer Science - 2020',
      extraLines,
    });
  const drain = () => queue.drain(handlers);
  async function uploadResume(c: Client, name = 'Resume Person', extra: string[] = []): Promise<string> {
    const file = await c.upload(await resumeFor(name, extra), 'resume.pdf').expect(201);
    const { body } = await c.post('/resumes', { fileId: file.body.data.file.id }).expect(201);
    await drain();
    return body.data.id as string;
  }
  async function applyTo(jobId: string, name = 'Applicant Person') {
    const c = await signUp(name);
    await c.get('/candidates/me').expect(200);
    const resumeId = await uploadResume(c, name);
    const { body } = await c.post('/applications', { jobId, resumeId, aiNoticeAcknowledged: true }).expect(201);
    await drain();
    return { candidate: c, resumeId, applicationId: body.data.id as string };
  }
  const signWebhook = (payload: string, o: { id?: string; timestamp?: number; secret?: string } = {}) => {
    const id = o.id ?? `msg_${randomBytes(8).toString('hex')}`;
    const ts = String(o.timestamp ?? Math.floor(Date.now() / 1000));
    const key = Buffer.from((o.secret ?? WEBHOOK_SECRET).slice(6), 'base64');
    return {
      'svix-id': id,
      'svix-timestamp': ts,
      'svix-signature': `v1,${createHmac('sha256', key).update(`${id}.${ts}.${payload}`).digest('base64')}`,
    };
  };
  return {
    env,
    app,
    http,
    services,
    routes,
    openapi,
    queue,
    email,
    ai,
    realtime,
    deps,
    handlers,
    signUp,
    createOrg,
    jobInput,
    publishJob,
    resumeFor,
    uploadResume,
    applyTo,
    drain,
    signWebhook,
    async close() {
      await mongoose.connection.dropDatabase();
      await disconnectDatabase();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;
export type Client = Awaited<ReturnType<Harness['signUp']>>;
export const inDays = (d: number, hour = 6) => {
  const t = new Date(Date.now() + d * 86_400_000);
  t.setUTCHours(hour, 0, 0, 0);
  return t.toISOString();
};
