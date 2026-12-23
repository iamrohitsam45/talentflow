import { lazy, Suspense, type ComponentType } from 'react';
import { SkeletonRows } from '@talentflow/ui';
import { Navigate, Route, Routes } from 'react-router';
import { AppShell } from '@/components/shell';
import { useAuth } from '@/lib/auth';
import { useSession } from '@/lib/session';
import { PublicLayout } from '@/pages/public/layout';

/** Each page is its own chunk, loaded when it is first opened. */
const page = <M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M & string) =>
  lazy(async () => ({ default: (await load())[name] as ComponentType }));
const pub = () => import('@/pages/public/pages');
const cand = () => import('@/pages/candidate/pages');
const resumes = () => import('@/pages/candidate/resumes');
const account = () => import('@/pages/candidate/account');
const rec = () => import('@/pages/recruiter/pages');
const org = () => import('@/pages/recruiter/organization');
const analytics = () => import('@/pages/recruiter/analytics');
const adm = () => import('@/pages/admin/pages');

const P = {
  Landing: page(pub, 'Landing'),
  Features: page(pub, 'Features'),
  About: page(pub, 'About'),
  Jobs: page(pub, 'PublicJobs'),
  Privacy: page(pub, 'Privacy'),
  Terms: page(pub, 'Terms'),
  SignIn: page(pub, 'SignInPage'),
  SignUp: page(pub, 'SignUpPage'),
  NotFound: page(pub, 'NotFound'),
  JobPage: page(() => import('@/pages/public/job'), 'JobPage'),
  CandidateHome: page(cand, 'CandidateDashboard'),
  FindJobs: page(cand, 'FindJobs'),
  Saved: page(cand, 'SavedJobs'),
  Applications: page(cand, 'MyApplications'),
  Application: page(cand, 'MyApplication'),
  Interviews: page(cand, 'MyInterviews'),
  Profile: page(() => import('@/pages/candidate/profile'), 'ProfilePage'),
  Resumes: page(resumes, 'ResumesPage'),
  Resume: page(resumes, 'ResumePage'),
  Analyses: page(resumes, 'AnalysesPage'),
  Analysis: page(resumes, 'AnalysisPage'),
  Settings: page(account, 'AccountSettings'),
  Notifications: page(account, 'NotificationsPage'),
  NewOrg: page(account, 'NewOrganization'),
  RecruiterHome: page(rec, 'RecruiterDashboard'),
  ManageJobs: page(rec, 'ManageJobs'),
  Candidates: page(rec, 'CandidateSearch'),
  JobEditor: page(() => import('@/pages/recruiter/job-editor'), 'JobEditorPage'),
  Pipeline: page(() => import('@/pages/recruiter/pipeline'), 'PipelinePage'),
  StaffApplication: page(() => import('@/pages/recruiter/application'), 'ApplicationPage'),
  Calendar: page(() => import('@/pages/recruiter/interviews'), 'InterviewsPage'),
  Analytics: page(analytics, 'AnalyticsPage'),
  Reports: page(analytics, 'ReportsPage'),
  Team: page(org, 'TeamPage'),
  OrgSettings: page(org, 'OrganizationSettings'),
  OrgAudit: page(org, 'OrganizationAudit'),
  AdminHome: page(adm, 'AdminDashboard'),
  Orgs: page(adm, 'AdminOrganizations'),
  Users: page(adm, 'AdminUsers'),
  AdminAudit: page(adm, 'AdminAudit'),
  Health: page(adm, 'AdminHealth'),
  Platform: page(adm, 'AdminSettings'),
};

/** Sends each person to the workspace they use. */
function Home() {
  const { status } = useAuth();
  const { session, isLoading } = useSession();
  if (status === 'signed-out') return <Navigate to="/sign-in" replace />;
  if (isLoading || !session) return <SkeletonRows className="mx-auto max-w-5xl pt-24" />;
  return (
    <Navigate
      to={session.user.platformRole ? '/admin' : session.activeOrganizationId ? '/recruiter' : '/candidate'}
      replace
    />
  );
}
export function AppRoutes() {
  return (
    <Suspense fallback={<SkeletonRows className="mx-auto max-w-5xl pt-24" />}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<P.Landing />} />
          <Route path="features" element={<P.Features />} />
          <Route path="about" element={<P.About />} />
          <Route path="jobs" element={<P.Jobs />} />
          <Route path="jobs/:id" element={<P.JobPage />} />
          <Route path="privacy" element={<P.Privacy />} />
          <Route path="terms" element={<P.Terms />} />
          <Route path="sign-in/*" element={<P.SignIn />} />
          <Route path="sign-up/*" element={<P.SignUp />} />
          <Route path="*" element={<P.NotFound />} />
        </Route>
        <Route path="app" element={<Home />} />
        <Route path="candidate" element={<AppShell workspace="candidate" />}>
          <Route index element={<P.CandidateHome />} />
          <Route path="jobs" element={<P.FindJobs />} />
          <Route path="jobs/:id" element={<P.JobPage />} />
          <Route path="saved" element={<P.Saved />} />
          <Route path="applications" element={<P.Applications />} />
          <Route path="applications/:id" element={<P.Application />} />
          <Route path="interviews" element={<P.Interviews />} />
          <Route path="profile" element={<P.Profile />} />
          <Route path="resumes" element={<P.Resumes />} />
          <Route path="resumes/:id" element={<P.Resume />} />
          <Route path="analysis" element={<P.Analyses />} />
          <Route path="analysis/:id" element={<P.Analysis />} />
        </Route>
        <Route path="recruiter" element={<AppShell workspace="organization" />}>
          <Route index element={<P.RecruiterHome />} />
          <Route path="jobs" element={<P.ManageJobs />} />
          <Route path="jobs/new" element={<P.JobEditor />} />
          <Route path="jobs/:id" element={<P.JobEditor />} />
          <Route path="pipeline" element={<P.Pipeline />} />
          <Route path="candidates" element={<P.Candidates />} />
          <Route path="applications/:id" element={<P.StaffApplication />} />
          <Route path="interviews" element={<P.Calendar />} />
          <Route path="analytics" element={<P.Analytics />} />
          <Route path="reports" element={<P.Reports />} />
          <Route path="team" element={<P.Team />} />
          <Route path="settings" element={<P.OrgSettings />} />
          <Route path="audit" element={<P.OrgAudit />} />
        </Route>
        <Route path="admin" element={<AppShell workspace="admin" />}>
          <Route index element={<P.AdminHome />} />
          <Route path="organizations" element={<P.Orgs />} />
          <Route path="users" element={<P.Users />} />
          <Route path="audit" element={<P.AdminAudit />} />
          <Route path="health" element={<P.Health />} />
          <Route path="settings" element={<P.Platform />} />
        </Route>
        <Route element={<AppShell workspace="account" />}>
          <Route path="settings" element={<P.Settings />} />
          <Route path="notifications" element={<P.Notifications />} />
          <Route path="organizations/new" element={<P.NewOrg />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
