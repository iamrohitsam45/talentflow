import type { EvidenceStatus } from '@talentflow/shared-types';
import { Button, Card, Evidence, cn } from '@talentflow/ui';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { EvidenceBadge } from '@/components/analysis';
import { useTitle } from '@/components/common';
import { JobBrowser } from '@/components/jobs';
import { useAuth } from '@/lib/auth';

const EXAMPLE: { skill: string; status: EvidenceStatus; line: number | null; note: string }[] = [
  { skill: 'React', status: 'supported', line: 1, note: 'Used at work, with a result.' },
  { skill: 'Node.js', status: 'supported', line: 2, note: 'Written as “NodeJS”. Recognized as the same skill.' },
  { skill: 'AWS', status: 'needs_verification', line: 4, note: 'Listed, but no example. Worth asking about.' },
  { skill: 'PostgreSQL', status: 'not_found', line: null, note: 'Not in the resume. The candidate may still know it.' },
];
const RESUME = [
  'Software Engineer, Bluepeak Systems, 2021 to present',
  'Rebuilt the customer dashboard in React, cutting load time by 40%',
  'Ran billing services in NodeJS for 12 internal teams',
  'Mentored two new engineers through their first releases',
  'Skills: React, NodeJS, AWS, Git',
];
function EvidenceDemo() {
  const [active, setActive] = useState(0);
  const current = EXAMPLE[active]!;
  return (
    <figure className="overflow-hidden rounded-lg border border-line-strong bg-surface">
      <div className="grid md:grid-cols-[17rem_1fr]">
        <div className="border-line max-md:border-b md:border-r">
          <h2 className="px-5 pt-4 pb-2 text-sm font-bold">The job asks for</h2>
          <ul>
            {EXAMPLE.map((e, i) => (
              <li key={e.skill}>
                <button
                  type="button"
                  aria-pressed={i === active}
                  onClick={() => setActive(i)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-3 border-l-4 border-transparent px-4 py-3 text-left font-semibold hover:bg-sunken',
                    i === active && 'border-brand bg-sunken',
                  )}
                >
                  {e.skill}
                  <EvidenceBadge status={e.status} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="p-5 sm:p-7">
          <h2 className="mb-3 text-sm font-bold">The resume says</h2>
          <ul className="grid gap-2.5 text-[15px] leading-relaxed">
            {RESUME.map((line, i) => (
              <li key={line} className={cn(i === 0 && 'font-semibold')}>
                {i === current.line ? <Evidence>{line}</Evidence> : line}
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="mt-5 border-t border-line pt-4 text-sm">
            <strong>{current.skill}:</strong> {current.note}
          </p>
        </div>
      </div>
      <figcaption className="border-t border-line bg-sunken px-5 py-2.5 text-xs text-muted">
        Example with invented data. Choose a skill to see the line it rests on.
      </figcaption>
    </figure>
  );
}

const Section = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn('mx-auto max-w-6xl px-4 sm:px-6', className)}>{children}</div>
);

export function Landing() {
  useTitle('Hiring with the evidence in view');
  return (
    <>
      <Section className="pt-14 pb-12 sm:pt-20">
        <h1 className="max-w-[18ch] text-[clamp(2.5rem,6.5vw,4.5rem)] leading-[1.02] font-extrabold tracking-[-0.03em]">
          See the line behind every match
        </h1>
        <p className="mt-6 max-w-[58ch] text-lg leading-relaxed text-muted">
          TalentFlow AI compares resumes with a job and shows the exact text each finding rests on. It does not score
          people, and it never rejects anyone. Your team reads, talks and decides.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/sign-up">Start hiring</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link to="/jobs">Browse jobs</Link>
          </Button>
        </div>
        <div className="mt-12">
          <EvidenceDemo />
        </div>
      </Section>
      <div className="border-y border-line bg-surface">
        <Section className="grid gap-x-16 gap-y-10 py-14 md:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold">For hiring teams</h2>
            <p className="mt-3 max-w-prose leading-relaxed">
              Post a job, review applications on a shared board, schedule interviews without clashes and keep a full
              record of who decided what. Hiring managers see only the applications assigned to them.
            </p>
            <Link to="/features" className="mt-4 inline-block font-semibold text-brand underline underline-offset-4">
              Read what is included
            </Link>
          </div>
          <div>
            <h2 className="text-2xl font-bold">For candidates</h2>
            <p className="mt-3 max-w-prose leading-relaxed">
              Compare your resume with a job before you apply, fix anything the software misread, and follow each
              application on a clear timeline. Download or delete your data whenever you like.
            </p>
            <Link to="/privacy" className="mt-4 inline-block font-semibold text-brand underline underline-offset-4">
              Read how your data is used
            </Link>
          </div>
        </Section>
      </div>
    </>
  );
}

const FEATURES: [string, string][] = [
  [
    'A comparison you can check',
    'Every skill is marked as shown in work, listed only, or not in the resume, with the quoted line beside it. The keyword comparison uses fixed rules, so the same resume always gives the same result.',
  ],
  [
    'Corrections by people',
    'Candidates can correct what was read from their resume. Reviewers can correct a finding, with their name and reason next to the original.',
  ],
  [
    'A shared pipeline',
    'Drag applications between ten stages, or move them with the keyboard. If two people change the same application, the second is told instead of overwriting the first.',
  ],
  [
    'Decisions with a name on them',
    'Offers, hires and rejections need a person to confirm them and write down why. They cannot be made in bulk or by software.',
  ],
  [
    'Interviews without clashes',
    'Time zones, calendar files, reminders and rescheduling are handled. Double-booking an interviewer or candidate is blocked. Interviewers write their own feedback before they see anyone else’s.',
  ],
  [
    'Files kept private',
    'Uploads are quarantined until a security check passes, stored privately and opened through links that expire in minutes.',
  ],
  [
    'Numbers from your own records',
    'Funnel, time to review, workload and interview trends come straight from stored applications, and export to CSV or PDF.',
  ],
  [
    'Separate by design',
    'Each organization’s records are isolated in the API and again in the database layer. Admins can adjust what recruiters and hiring managers may do.',
  ],
];
export function Features() {
  useTitle('Features');
  return (
    <Section className="py-14">
      <h1 className="text-4xl font-extrabold tracking-tight">What is included</h1>
      <dl className="mt-10 border-t border-line-strong">
        {FEATURES.map(([title, body]) => (
          <div key={title} className="grid gap-2 border-b border-line py-6 md:grid-cols-[20rem_1fr] md:gap-10">
            <dt className="font-display text-lg font-bold">{title}</dt>
            <dd className="max-w-prose leading-relaxed">{body}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
const Prose = ({ title, children }: { title: string; children: ReactNode }) => {
  useTitle(title);
  return (
    <Section className="py-14">
      <h1 className="text-4xl font-extrabold tracking-tight">{title}</h1>
      <div className="mt-6 grid max-w-prose gap-4 text-[17px] leading-relaxed [&_h2]:mt-5 [&_h2]:text-xl [&_h2]:font-bold [&_ul]:grid [&_ul]:list-disc [&_ul]:gap-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </Section>
  );
};
export const About = () => (
  <Prose title="About TalentFlow AI">
    <p>
      Screening software often gives a number and hides the reason. A recruiter cannot check it, and a candidate cannot
      correct it.
    </p>
    <p>
      TalentFlow AI takes the other approach. Software does the reading and points to the text. People judge what it
      means.
    </p>
    <h2>What it will not do</h2>
    <ul>
      <li>Give a candidate a score or a rank</li>
      <li>Reject, shortlist or hire anyone</li>
      <li>Use names, photos, addresses or personal characteristics to compare people</li>
      <li>State a qualification that is not written in the resume</li>
    </ul>
    <h2>About this project</h2>
    <p>
      This is a portfolio project that shows how such a system can be built. It has not been through the legal, security
      and bias reviews that real recruitment needs. Those reviews are listed in the project’s security document.
    </p>
  </Prose>
);
export const Privacy = () => (
  <Prose title="Privacy">
    <p>
      This page describes how the software behaves. It is a template for a portfolio project, not legal advice. Anyone
      running it for real hiring must replace it with their own reviewed policy.
    </p>
    <h2>What is stored</h2>
    <p>
      Your account details, profile, uploaded files, applications, interviews, messages and notifications. When you
      apply, the employer gets a copy of your profile as it was at that moment, and your resume file.
    </p>
    <h2>How AI is used</h2>
    <ul>
      <li>Software reads your resume to list skills, experience, education and projects.</li>
      <li>Your name, contact details and lines about personal characteristics are removed first.</li>
      <li>
        If an outside AI provider is switched on, the remaining text is sent to it. In the demo, a rule-based stand-in
        is used and nothing leaves the server.
      </li>
      <li>You can correct the result. It never decides the outcome of an application.</li>
    </ul>
    <h2>Who can see your data</h2>
    <p>
      Only organizations you apply to, and within them only people whose role allows it. Platform administrators see
      totals, not applications.
    </p>
    <h2>Your choices</h2>
    <ul>
      <li>Download everything held about you from account settings.</li>
      <li>
        Request deletion. After a waiting period, files and personal details are erased. Employers keep an anonymous
        entry so their counts stay correct.
      </li>
      <li>Choose which emails and notifications you get.</li>
    </ul>
    <h2>How long data is kept</h2>
    <p>
      Each organization sets a limit for closed applications. After it passes, personal details are removed
      automatically.
    </p>
  </Prose>
);
export const Terms = () => (
  <Prose title="Terms">
    <p>This is a template for a portfolio project, not a contract. Replace it with reviewed terms before real use.</p>
    <h2>Using the demo</h2>
    <ul>
      <li>Use invented information only. Do not upload a real person’s resume.</li>
      <li>Do not upload harmful files or try to reach another organization’s records.</li>
      <li>Data may be erased at any time.</li>
    </ul>
    <h2>For hiring teams</h2>
    <ul>
      <li>Your team makes every hiring decision and is responsible for it.</li>
      <li>Comparisons can be wrong or incomplete. Read the resume and speak with the candidate.</li>
      <li>You are responsible for following employment, privacy and AI rules where you hire.</li>
    </ul>
    <h2>No warranty</h2>
    <p>The software is provided as is under the MIT License.</p>
  </Prose>
);
export function PublicJobs() {
  useTitle('Open jobs');
  return (
    <Section className="py-10">
      <h1 className="mb-8 text-4xl font-extrabold tracking-tight">Open jobs</h1>
      <JobBrowser base="/jobs" />
    </Section>
  );
}
function AuthPage({ title, children, other }: { title: string; children: ReactNode; other: ReactNode }) {
  useTitle(title);
  const { status } = useAuth();
  const { search } = useLocation();
  const next = new URLSearchParams(search).get('next');
  if (status === 'signed-in')
    return <Navigate to={next?.startsWith('/') && !next.startsWith('//') ? next : '/app'} replace />;
  return (
    <Section className="flex justify-center py-14">
      <div className="w-full max-w-md">
        <Card className="p-6 sm:p-8">
          <h1 className="mb-5 text-2xl font-bold">{title}</h1>
          {children}
        </Card>
        <p className="mt-4 text-center text-sm">{other}</p>
      </div>
    </Section>
  );
}
export function SignInPage() {
  const { SignInForm } = useAuth();
  const { search } = useLocation();
  return (
    <AuthPage
      title="Sign in"
      other={
        <>
          New here?{' '}
          <Link to={`/sign-up${search}`} className="font-semibold text-brand underline">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm />
    </AuthPage>
  );
}
export function SignUpPage() {
  const { SignUpForm } = useAuth();
  const { search } = useLocation();
  return (
    <AuthPage
      title="Create an account"
      other={
        <>
          Already have one?{' '}
          <Link to={`/sign-in${search}`} className="font-semibold text-brand underline">
            Sign in
          </Link>
        </>
      }
    >
      <SignUpForm />
    </AuthPage>
  );
}
export const NotFound = () => {
  useTitle('Page not found');
  return (
    <Section className="py-24">
      <h1 className="text-4xl font-extrabold tracking-tight">There is no page here</h1>
      <p className="mt-3 text-muted">The link may be old, or the address may have a typo.</p>
      <Button asChild className="mt-6">
        <Link to="/">Go to the home page</Link>
      </Button>
    </Section>
  );
};
