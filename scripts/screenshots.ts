/** Regenerates docs/screenshots from a running local copy with demo data: npm run screenshots */
import { chromium } from '@playwright/test';

const base = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
const domain = 'demo.talentflow.example';
type Shot = { name: string; as?: string; path: string; follow?: string; theme?: 'dark'; mobile?: boolean };
const shots: Shot[] = [
  { name: 'landing', path: '/' },
  { name: 'job-search', path: '/jobs' },
  { name: 'candidate-dashboard', as: 'candidate', path: '/candidate' },
  { name: 'resume-review', as: 'candidate', path: '/candidate/resumes', follow: 'a[href^="/candidate/resumes/"]' },
  { name: 'recruiter-dashboard', as: 'recruiter', path: '/recruiter' },
  { name: 'pipeline', as: 'recruiter', path: '/recruiter/pipeline' },
  {
    name: 'evidence',
    as: 'recruiter',
    path: '/recruiter/candidates?q=asha',
    follow: 'a[href^="/recruiter/applications/"]',
  },
  {
    name: 'evidence-dark',
    as: 'recruiter',
    path: '/recruiter/candidates?q=asha',
    follow: 'a[href^="/recruiter/applications/"]',
    theme: 'dark',
  },
  { name: 'interviews', as: 'recruiter', path: '/recruiter/interviews' },
  { name: 'analytics', as: 'recruiter', path: '/recruiter/analytics' },
  { name: 'role-permissions', as: 'admin', path: '/recruiter/settings' },
  { name: 'service-health', as: 'platform', path: '/admin/health' },
  { name: 'mobile-dashboard', as: 'candidate', path: '/candidate', mobile: true },
];
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
for (const s of shots) {
  const context = await browser.newContext({
    viewport: s.mobile ? { width: 390, height: 844 } : { width: 1360, height: 850 },
    colorScheme: s.theme ?? 'light',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  });
  const page = await context.newPage();
  if (s.as) {
    const r = await fetch(`${base}/api/v1/dev-auth/sign-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${s.as}@${domain}` }),
    });
    const { data } = (await r.json()) as { data: { token: string } };
    await page.addInitScript((t) => sessionStorage.setItem('tf-dev-token', t), data.token);
  }
  await page.goto(base + s.path);
  if (s.follow) await page.locator(s.follow).first().click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `docs/screenshots/${s.name}.png` });
  await context.close();
  console.log(s.name);
}
await browser.close();
