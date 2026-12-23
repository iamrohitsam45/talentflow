/**
 * Demo data. Every person, company and document here is invented.
 * Usage: npm run seed            (refuses if demo data exists)
 *        npm run seed -- --reset (drops the database first)
 */
import {
  ApplicationModel,
  AuditLogModel,
  InterviewModel,
  JobModel,
  MemoryQueue,
  NotificationModel,
  NullPublisher,
  OrganizationModel,
  StageHistoryModel,
  UserModel,
  connectDatabase,
  createDeps,
  createJobHandlers,
  createLogger,
  createRedis,
  createServices,
  disconnectDatabase,
  ensureIndexes,
  loadEnv,
  oid,
  type Actor,
  type OrgActor,
} from '@talentflow/server-core';
import { STAGES, type OrgRole, type Stage } from '@talentflow/shared-types';
import { applySchema, feedbackSchema, interviewSchema, jobSchema } from '@talentflow/validation';
import mongoose from 'mongoose';
import { resumePdf } from './synthetic-resume';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('The seed script does not run in production');
if (env.AUTH_MODE !== 'dev')
  console.warn('AUTH_MODE is clerk: demo accounts exist in MongoDB, but nobody can sign in as them.');

const DAY = 86_400_000;
let state = 20260101;
/** Deterministic, so every seed gives the same data. */
const rnd = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const sample = <T>(list: readonly T[], n: number): T[] =>
  [...list]
    .map((v) => [rnd(), v] as const)
    .sort((a, b) => a[0] - b[0])
    .slice(0, n)
    .map(([, v]) => v);

await connectDatabase(env.MONGODB_URI, 10);
if (process.argv.includes('--reset')) {
  await mongoose.connection.dropDatabase();
  if (env.REDIS_URL) {
    const redis = createRedis(env.REDIS_URL, createLogger('seed', 'error'), 'cache');
    const keys = await redis.keys('cache:*');
    if (keys.length) await redis.del(...keys);
    redis.disconnect();
  }
} else if (await UserModel.exists({ externalId: /^dev_seed_/ })) {
  console.log('Demo data already exists. Run "npm run seed -- --reset" to start over.');
  await disconnectDatabase();
  process.exit(0);
}
await ensureIndexes();
const queue = new MemoryQueue();
const logger = createLogger('seed', 'error');
// Demo data never calls a paid AI provider or sends email, whatever the environment says.
const { deps } = createDeps(
  { ...env, REDIS_URL: undefined, QUEUE_DRIVER: 'memory', AI_PROVIDER: 'mock', EMAIL_DRIVER: 'mock' },
  logger,
  new NullPublisher(),
);
deps.queue = queue;
const s = createServices(deps);
const handlers = createJobHandlers(s);
const drain = () => queue.drain(handlers);
await s.settings.update({
  aiEnabled: true,
  aiDailyLimitPerOrg: 500,
  aiDailyLimitPerCandidate: 20,
  maxUploadMb: 10,
  orgCreationEnabled: true,
});

let n = 0;
async function person(name: string, email: string, platformAdmin = false): Promise<Actor> {
  const u = await s.users.syncUser({
    externalId: `dev_seed_${String(++n).padStart(3, '0')}`,
    email,
    name,
    platformAdmin,
    updatedAt: Date.now(),
  });
  return { userId: String(u._id), name, email, isPlatformAdmin: platformAdmin };
}
async function organization(name: string, about: string, people: [string, string, OrgRole][]) {
  const actors: Record<string, Actor> = {};
  for (const [full, email] of people) actors[email] = await person(full, email);
  const admin = actors[people[0]![1]]!;
  const org = await s.organizations.create(admin, name);
  await OrganizationModel.updateOne({ _id: oid(org.id) }, { $set: { about } });
  const adminActor = await s.users.resolveOrgActor(admin, org.id);
  for (const [, email, role] of people.slice(1)) {
    const invite = await s.organizations.invite(adminActor, { email, role });
    await s.organizations.acceptInvitation(actors[email]!, invite.id);
  }
  const member = (email: string): Promise<OrgActor> => s.users.resolveOrgActor(actors[email]!, org.id);
  return { org, member };
}
const D = 'demo.talentflow.example';
await person('Demo Platform Admin', `platform@${D}`, true);
const demoCandidate = await person('Asha Verma', `candidate@${D}`);

const lumen = await organization('Lumenfield Labs (demo)', 'An invented product company used for demonstrations.', [
  ['Rekha Iyer', `admin@${D}`, 'org_admin'],
  ['Karan Malhotra', `recruiter@${D}`, 'recruiter'],
  ['Sofia Mendes', `recruiter2@${D}`, 'recruiter'],
  ['Daniel Osei', `manager@${D}`, 'hiring_manager'],
  ['Mei Tanaka', `manager2@${D}`, 'hiring_manager'],
]);
const harbor = await organization(
  'Harborline Health (demo)',
  'A second invented company, for checking that organizations stay separate.',
  [
    ['Omar Farouk', `admin@harborline.${D}`, 'org_admin'],
    ['Julia Novak', `recruiter@harborline.${D}`, 'recruiter'],
  ],
);
const admin = await lumen.member(`admin@${D}`);
const karan = await lumen.member(`recruiter@${D}`);
const sofia = await lumen.member(`recruiter2@${D}`);
const daniel = await lumen.member(`manager@${D}`);
const mei = await lumen.member(`manager2@${D}`);
const omar = await harbor.member(`admin@harborline.${D}`);
void admin;

const job = (o: {
  title: string;
  department: string;
  about: string;
  required: string[];
  preferred: string[];
  min: number;
  max: number;
  location: string;
  model: 'onsite' | 'hybrid' | 'remote';
  pay: [number, number];
  duties: string[];
  days: number | null;
}) =>
  jobSchema.parse({
    title: o.title,
    department: o.department,
    descriptionHtml: `<p>${o.about}</p><h3>How we work</h3><p>Small teams own a product area from idea to production. We review each other’s work and write things down.</p>`,
    responsibilities: o.duties,
    requiredSkills: o.required,
    preferredSkills: o.preferred,
    minExperience: o.min,
    maxExperience: o.max,
    education: 'A degree in a related field, or equivalent experience',
    location: o.location,
    employmentType: 'full_time',
    workModel: o.model,
    compensation: { min: o.pay[0], max: o.pay[1], currency: 'INR', period: 'year' },
    deadline: o.days ? new Date(Date.now() + o.days * DAY).toISOString() : null,
  });
const specs = [
  {
    by: karan,
    managers: [daniel],
    age: 85,
    spec: job({
      title: 'Senior Full Stack Engineer',
      department: 'Engineering',
      about: 'Build the web platform our customers use every day, across a React front end and Node.js services.',
      required: ['React', 'TypeScript', 'Node.js', 'MongoDB', 'REST APIs'],
      preferred: ['AWS', 'Docker', 'Redis'],
      min: 4,
      max: 8,
      location: 'Bengaluru',
      model: 'hybrid',
      pay: [2800000, 4200000],
      days: 40,
      duties: [
        'Design and ship features across the stack',
        'Improve reliability and performance of our APIs',
        'Mentor other engineers through reviews',
      ],
    }),
  },
  {
    by: karan,
    managers: [daniel],
    age: 78,
    spec: job({
      title: 'iOS Engineer',
      department: 'Mobile',
      about: 'Own our iPhone app, from new SwiftUI screens to accessibility and release quality.',
      required: ['Swift', 'SwiftUI', 'REST APIs', 'Git'],
      preferred: ['UIKit', 'Accessibility', 'CI/CD'],
      min: 2,
      max: 6,
      location: 'Bengaluru',
      model: 'hybrid',
      pay: [1800000, 3000000],
      days: 25,
      duties: [
        'Build and maintain SwiftUI features',
        'Work with design on accessible interactions',
        'Keep crash rates low',
      ],
    }),
  },
  {
    by: sofia,
    managers: [mei],
    age: 70,
    spec: job({
      title: 'Data Engineer',
      department: 'Data',
      about: 'Build the pipelines behind our reporting and product analytics.',
      required: ['Python', 'SQL', 'Spark', 'Airflow'],
      preferred: ['Snowflake', 'dbt', 'Kafka'],
      min: 3,
      max: 7,
      location: 'Hyderabad',
      model: 'remote',
      pay: [2200000, 3600000],
      days: 30,
      duties: ['Model data for analysts', 'Own pipeline quality and cost', 'Document datasets'],
    }),
  },
  {
    by: sofia,
    managers: [mei],
    age: 60,
    spec: job({
      title: 'Product Designer',
      department: 'Design',
      about: 'Design flows for complex tools and make them feel simple.',
      required: ['Figma', 'Accessibility'],
      preferred: ['HTML', 'CSS'],
      min: 3,
      max: 8,
      location: 'Pune',
      model: 'hybrid',
      pay: [1800000, 3200000],
      days: 50,
      duties: ['Run research with customers', 'Design and test flows', 'Care for our design system'],
    }),
  },
  {
    by: karan,
    managers: [daniel, mei],
    age: 45,
    spec: job({
      title: 'DevOps Engineer',
      department: 'Platform',
      about: 'Give product teams a fast, safe path to production on AWS.',
      required: ['AWS', 'Terraform', 'Docker', 'CI/CD'],
      preferred: ['Kubernetes', 'Python'],
      min: 3,
      max: 8,
      location: 'Remote, India',
      model: 'remote',
      pay: [2400000, 3800000],
      days: null,
      duties: ['Run our AWS infrastructure as code', 'Improve deployment speed and safety', 'Join the on-call rota'],
    }),
  },
  {
    by: omar,
    managers: [],
    age: 50,
    spec: job({
      title: 'Backend Engineer',
      department: 'Engineering',
      about: 'Build scheduling services for clinics.',
      required: ['Java', 'Spring Boot', 'PostgreSQL'],
      preferred: ['Kafka', 'AWS'],
      min: 3,
      max: 7,
      location: 'Chennai',
      model: 'onsite',
      pay: [2000000, 3200000],
      days: 35,
      duties: ['Build and run Java services', 'Keep data safe', 'Write clear documentation'],
    }),
  },
];
const jobs: {
  id: string;
  org: string;
  by: OrgActor;
  managers: OrgActor[];
  publishedAt: Date;
  required: string[];
  preferred: string[];
}[] = [];
for (const { by, managers, age, spec } of specs) {
  const created = await s.jobs.create(by, {
    ...spec,
    recruiterIds: [by.userId],
    hiringManagerIds: managers.map((m) => m.userId),
  });
  await s.jobs.setStatus(by, created.id, 'published');
  const publishedAt = new Date(Date.now() - age * DAY);
  await JobModel.collection.updateOne({ _id: oid(created.id) }, { $set: { publishedAt, createdAt: publishedAt } });
  jobs.push({
    id: created.id,
    org: by.organizationId,
    by,
    managers,
    publishedAt,
    required: spec.requiredSkills,
    preferred: spec.preferredSkills,
  });
}
await s.jobs.create(
  sofia,
  job({
    title: 'QA Automation Engineer',
    department: 'Engineering',
    about: 'Draft: help us trust every release.',
    required: ['Playwright', 'TypeScript'],
    preferred: ['CI/CD'],
    min: 2,
    max: 5,
    location: 'Bengaluru',
    model: 'hybrid',
    pay: [1400000, 2400000],
    days: null,
    duties: ['Own our end-to-end suite'],
  }),
);

const first = [
  'Aarav',
  'Nadia',
  'Tomás',
  'Ishita',
  'Liam',
  'Zanele',
  'Vikram',
  'Elena',
  'Rohan',
  'Hana',
  'Farid',
  'Grace',
  'Arjun',
  'Lucía',
  'Yusuf',
  'Meera',
  'Noah',
  'Divya',
  'Mateo',
  'Aiko',
  'Sanjay',
  'Freya',
  'Kabir',
  'Amara',
  'Neil',
  'Pooja',
  'Jonas',
  'Leila',
  'Dev',
  'Clara',
  'Imran',
  'Tara',
];
const last = [
  'Kapoor',
  'Rahman',
  'Silva',
  'Nair',
  'Walsh',
  'Dlamini',
  'Reddy',
  'Petrova',
  'Desai',
  'Sato',
  'Aziz',
  'Mensah',
  'Pillai',
  'Ortega',
  'Demir',
  'Joshi',
  'Berg',
  'Menon',
  'Rojas',
  'Mori',
  'Gupta',
  'Lind',
  'Bose',
  'Okafor',
  'Fernandes',
  'Shetty',
  'Keller',
  'Haddad',
  'Chawla',
  'Weber',
  'Qureshi',
  'Sen',
];
const companies = [
  'Bluepeak Systems',
  'Cartwheel Software',
  'Northlane Digital',
  'Papertrail Apps',
  'Quarry Analytics',
  'Riverstone Tech',
];
const cities = ['Bengaluru', 'Hyderabad', 'Pune', 'Chennai', 'Mumbai', 'Remote'];
const flow: Stage[] = [
  'applied',
  'under_review',
  'shortlisted',
  'technical_interview',
  'managerial_interview',
  'hr_interview',
  'offer_extended',
  'hired',
];
const year = new Date().getFullYear();

async function buildCandidate(actor: Actor, target: (typeof jobs)[number], strength: number) {
  const skills = [
    ...sample(target.required, Math.max(1, Math.round(target.required.length * strength))),
    ...sample(target.preferred, Math.round(target.preferred.length * strength)),
    'Git',
  ];
  const unique = [...new Set(skills)];
  const years = 2 + Math.floor(rnd() * 8);
  const proven = unique.slice(0, Math.ceil(unique.length * 0.7));
  const [a, b] = sample(companies, 2) as [string, string];
  const title = (await JobModel.findOne({ _id: oid(target.id), organizationId: oid(target.org) })
    .select('title')
    .lean())!.title.replace(/^Senior /, '');
  const bullets = proven.map((k, i) =>
    i === 0
      ? `Built customer-facing features with ${k}, cutting support requests by ${10 + Math.floor(rnd() * 30)}%`
      : `Used ${k} in production for a team of ${3 + Math.floor(rnd() * 9)}`,
  );
  const pdf = await resumePdf({
    name: actor.name,
    email: actor.email,
    headline: title,
    summary: `${title} with ${years} years of experience building software for growing teams.`,
    skills: unique,
    jobs: [
      { title, company: a, dates: `${year - Math.ceil(years / 2)} - Present`, bullets },
      {
        title: `Associate ${title}`,
        company: b,
        dates: `${year - years} - ${year - Math.ceil(years / 2)}`,
        bullets: ['Fixed defects and wrote tests', 'Worked with support to reproduce issues'],
      },
    ],
    projects: [{ name: 'Neighbourhood Library', description: `A small lending app made with ${proven[0]}` }],
    education: `Example Institute of Technology - B.E. Computer Science - ${year - years}`,
    certifications: rnd() > 0.6 ? ['Cloud Fundamentals - Example Academy'] : undefined,
  });
  await s.users.updateProfile(actor, {
    fullName: actor.name,
    location: pick(cities),
    headline: title,
    summary: `${title} with ${years} years of experience.`,
    skills: unique,
    yearsExperience: years,
    experience: [
      {
        title,
        company: a,
        startDate: String(year - Math.ceil(years / 2)),
        endDate: 'Present',
        description: bullets.join('\n'),
      },
    ],
    education: [
      {
        institution: 'Example Institute of Technology',
        degree: 'B.E. Computer Science',
        field: undefined,
        endYear: String(year - years),
      },
    ],
    certifications: [],
    projects: [{ name: 'Neighbourhood Library', description: 'A small lending app', url: undefined }],
    phone: undefined,
    portfolioUrl: undefined,
    githubUrl: 'https://example.com/demo-profile',
    linkedinUrl: undefined,
    availability: pick(['immediate', 'two_weeks', 'one_month', 'two_months_plus'] as const),
    preferences: { titles: [title], locations: [], employmentTypes: ['full_time'], workModels: [] },
  });
  const up = await s.files.uploadDirect(actor, 'resume', {
    buffer: pdf,
    originalname: `${actor.name.replace(' ', '-')}-resume.pdf`,
  });
  const resume = await s.resumes.create(actor, { fileId: up.file.id });
  await drain();
  return resume.id;
}

/** Apply through the real service, then move the timestamps back so charts have history. */
async function applyInPast(
  actor: Actor,
  resumeId: string,
  target: (typeof jobs)[number],
  reach: number,
  outcome: 'active' | 'rejected' | 'withdrawn',
  daysAgo: number,
) {
  const app = await s.applications.apply(
    actor,
    applySchema.parse({
      jobId: target.id,
      resumeId,
      aiNoticeAcknowledged: true,
      coverLetter: 'I would like to talk about this role. (Demo text)',
    }),
  );
  await drain();
  let at = Date.now() - daysAgo * DAY + rnd() * DAY * 0.4;
  const id = oid(app.id);
  const org = oid(target.org);
  await StageHistoryModel.collection.updateMany({ applicationId: id }, { $set: { createdAt: new Date(at) } });
  const submittedAt = new Date(at);
  let firstReviewedAt: Date | null = null;
  let stage: Stage = 'applied';
  // Hired is final, so only people who stopped earlier can be rejected or withdraw.
  const path: Stage[] = flow.slice(1, (outcome === 'active' ? reach : Math.min(reach, 5)) + 1);
  if (outcome !== 'active') path.push(outcome);
  for (const to of path) {
    const next = at + (0.3 + rnd() * 4) * DAY;
    if (next > Date.now()) break;
    await StageHistoryModel.collection.insertOne({
      organizationId: org,
      applicationId: id,
      jobId: oid(target.id),
      from: stage,
      to,
      reason: ['rejected', 'offer_extended', 'hired'].includes(to) ? 'Demo reason recorded by a person' : undefined,
      msInPrevious: next - at,
      actorId: oid(to === 'withdrawn' ? actor.userId : target.by.userId),
      actorName: to === 'withdrawn' ? actor.name : target.by.name,
      createdAt: new Date(next),
      updatedAt: new Date(next),
    } as never);
    if (to !== 'withdrawn') firstReviewedAt ??= new Date(next);
    at = next;
    stage = to;
  }
  await ApplicationModel.collection.updateOne(
    { _id: id },
    {
      $set: {
        stage,
        stageChangedAt: new Date(at),
        submittedAt,
        firstReviewedAt,
        version: path.length,
        createdAt: submittedAt,
      },
    },
  );
  const interviewed = STAGES.indexOf(stage) >= 3 || outcome !== 'active';
  if (interviewed && reach >= 3 && target.managers[0]) {
    const start = new Date(Math.min(at, Date.now() - DAY) - DAY);
    start.setUTCHours(5 + Math.floor(rnd() * 6), rnd() > 0.5 ? 30 : 0, 0, 0);
    await InterviewModel.collection.insertOne({
      organizationId: org,
      applicationId: id,
      jobId: oid(target.id),
      jobTitle: app.job.title,
      candidateId: oid(actor.userId),
      candidateName: actor.name,
      type: 'technical',
      status: rnd() > 0.15 ? 'completed' : 'cancelled',
      startsAt: start,
      endsAt: new Date(start.getTime() + 3_600_000),
      timeZone: 'Asia/Kolkata',
      interviewerIds: [oid(target.managers[0].userId)],
      history: [{ action: 'scheduled', at: submittedAt, startsAt: start }],
      remindersSent: [24, 1],
      version: 1,
      createdBy: oid(target.by.userId),
      createdAt: submittedAt,
      updatedAt: start,
    } as never);
  }
  return app.id;
}

const reaches = [0, 0, 1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7];
for (let i = 0; i < first.length; i++) {
  const actor = await person(`${first[i]} ${last[i]}`, `person${i + 1}@candidates.${D}`);
  const target = jobs[i % jobs.length]!;
  const resumeId = await buildCandidate(actor, target, 0.45 + rnd() * 0.55);
  const targets = [
    target,
    ...sample(
      jobs.filter((j) => j !== target && j.org === target.org),
      i % 3 === 0 ? 1 : 0,
    ),
  ];
  for (const t of targets) {
    const age = Math.max(1, Math.floor(rnd() * ((Date.now() - t.publishedAt.getTime()) / DAY - 2)));
    const roll = rnd();
    await applyInPast(
      actor,
      resumeId,
      t,
      pick(reaches),
      roll < 0.2 ? 'rejected' : roll < 0.26 ? 'withdrawn' : 'active',
      age,
    );
  }
}

// The demo candidate has one live application with an upcoming interview.
const ashaResume = await buildCandidate(demoCandidate, jobs[0]!, 0.8);
const ashaApp = await applyInPast(demoCandidate, ashaResume, jobs[0]!, 3, 'active', 9);
await s.jobs.setSaved(demoCandidate, jobs[4]!.id, true);
await s.jobs.setSaved(demoCandidate, jobs[1]!.id, true);
await s.analysis.createPrivate(demoCandidate, { resumeId: ashaResume, jobId: jobs[4]!.id });
await drain();
const soon = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 30, 0, 0);
  return d.toISOString();
};
await s.interviews.schedule(
  karan,
  interviewSchema.parse({
    applicationId: ashaApp,
    type: 'technical',
    startsAt: soon(2, 5),
    durationMinutes: 60,
    timeZone: 'Asia/Kolkata',
    meetingUrl: 'https://meet.example.com/demo-room',
    interviewerIds: [daniel.userId],
    notes: 'Focus on API design.',
  }),
);
const open = await ApplicationModel.find({
  organizationId: oid(karan.organizationId),
  stage: { $in: ['technical_interview', 'managerial_interview', 'hr_interview'] },
  candidateId: { $ne: oid(demoCandidate.userId) },
}).limit(4);
for (const [i, a] of open.entries())
  await s.interviews.schedule(
    karan,
    interviewSchema.parse({
      applicationId: String(a._id),
      type: i % 2 ? 'managerial' : 'technical',
      startsAt: soon(1 + i, 7 + i),
      durationMinutes: 45,
      timeZone: 'Asia/Kolkata',
      meetingUrl: 'https://meet.example.com/demo-room',
      interviewerIds: [(i % 2 ? mei : daniel).userId],
    }),
  );
const done = await InterviewModel.find({ organizationId: oid(karan.organizationId), status: 'completed' }).limit(6);
for (const d of done) {
  const by = String(d.interviewerIds[0]) === daniel.userId ? daniel : mei;
  await s.interviews.submitFeedback(
    by,
    String(d._id),
    feedbackSchema.parse({
      ratings: [
        { criterion: 'Technical depth', score: 3 + Math.floor(rnd() * 3) },
        { criterion: 'Problem solving', score: 3 + Math.floor(rnd() * 3) },
        { criterion: 'Communication', score: 4 },
      ],
      strengths: 'Explained trade-offs clearly with examples from real work. (Demo text)',
      concerns: 'Limited exposure to our scale. (Demo text)',
      recommendation: pick(['yes', 'strong_yes', 'no'] as const),
    }),
  );
}
await s.applications.addNote(
  karan,
  ashaApp,
  'Strong portfolio. Ask about the caching work in the interview. (Demo note)',
);
await s.applications.sendMessage(karan, ashaApp, {
  subject: 'Preparing for your interview',
  body: 'Hi Asha, thank you for applying. The interview will be a conversation about systems you have built. Reply to your calendar invite if the time does not suit you.',
});
await drain();

// Old notifications are noise. Keep the demo candidate's and the latest few for staff.
await NotificationModel.collection.updateMany(
  { userId: { $nin: [oid(demoCandidate.userId)] }, category: 'application_submitted' },
  { $set: { readAt: new Date() } },
);
await NotificationModel.collection.updateMany(
  { 'email.status': { $in: ['pending', 'sending'] } },
  { $set: { 'email.status': 'none' } },
);

const [users, applications, audits] = await Promise.all([
  UserModel.countDocuments(),
  ApplicationModel.collection.countDocuments(),
  AuditLogModel.countDocuments(),
]);
console.log(`Demo data ready: ${users} people, ${jobs.length + 1} jobs, ${applications} applications, ${audits} audit events.
Failed jobs: ${queue.dead.length}
Sign in with (development mode has no passwords):
  candidate@${D}   candidate
  recruiter@${D}   recruiter
  manager@${D}     hiring manager
  admin@${D}       organization admin
  platform@${D}    platform admin`);
if (queue.dead.length) console.log(queue.dead);
await deps.queue.close();
await disconnectDatabase();
process.exit(0);
