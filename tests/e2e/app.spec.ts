import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { resumePdf } from '../../scripts/synthetic-resume';

const D = 'demo.talentflow.example';
async function signIn(
  browser: Browser,
  who: string,
  options: Parameters<Browser['newContext']>[0] = {},
): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(`${who}@${D}`);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/(candidate|recruiter|admin)$/);
  return page;
}
const card = (page: Page, stage: string, name: string) =>
  page.getByRole('region', { name: stage, exact: true }).getByRole('listitem').filter({ hasText: name });

test('from sign-up to interview: candidate, recruiter and hiring manager', async ({ browser }) => {
  const person = 'Quinn Testerly';
  const candidate = await (await browser.newContext()).newPage();
  const recruiter = await signIn(browser, 'recruiter');

  await test.step('candidate signs up and uploads a resume', async () => {
    await candidate.goto('/sign-up');
    await candidate.getByLabel('Full name').fill(person);
    await candidate.getByLabel('Email').fill(`quinn.${Date.now()}@example.com`);
    await candidate.getByRole('button', { name: 'Create account' }).click();
    await expect(candidate.getByRole('heading', { name: 'Hello, Quinn' })).toBeVisible();
    await candidate.goto('/candidate/resumes');
    await candidate
      .getByLabel('Upload a resume')
      .setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
    await expect(candidate.getByText('Choose a PDF or DOCX file.')).toBeVisible();
    const buffer = await resumePdf({
      name: person,
      email: 'quinn@example.com',
      headline: 'Full stack engineer',
      summary: 'Engineer with 6 years of experience.',
      skills: ['React', 'NodeJS', 'MongoDB'],
      jobs: [
        {
          title: 'Engineer',
          company: 'Bluepeak Systems',
          dates: '2020 - Present',
          bullets: [
            'Built customer tools with React and TypeScript, saving 30% of support time',
            'Ran services in NodeJS',
          ],
        },
      ],
      projects: [{ name: 'Trail Map', description: 'Offline maps' }],
      education: 'Example University - B.E. - 2019',
    });
    await candidate
      .getByLabel('Upload a resume')
      .setInputFiles({ name: 'quinn.pdf', mimeType: 'application/pdf', buffer });
    // Scanned, parsed and pushed to the page by the worker, without a reload.
    await expect(candidate.getByText('Ready for your review')).toBeVisible();
    await candidate.getByRole('link', { name: 'Review details' }).click();
    await expect(candidate.getByLabel('Company').first()).toHaveValue('Bluepeak Systems');
    await candidate.getByRole('button', { name: 'Confirm details' }).click();
    await expect(candidate.getByText('Confirmed by you')).toBeVisible();
  });

  await test.step('candidate previews the file through a signed link', async () => {
    await candidate.getByRole('button', { name: 'Preview' }).click();
    await expect(candidate.locator('iframe')).toHaveAttribute('src', /\/files\/local\//);
    await candidate.getByRole('button', { name: 'Close', exact: true }).click();
  });

  await test.step('candidate applies', async () => {
    await candidate.goto('/candidate/jobs?q=full%20stack');
    await candidate.getByRole('link', { name: 'Senior Full Stack Engineer' }).click();
    await candidate.getByRole('button', { name: 'Apply for this job' }).click();
    const dialog = candidate.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Send application' }).click();
    await expect(dialog.getByText('Confirm that you have read the AI notice')).toBeVisible();
    await dialog.getByLabel('I have read how AI is used').check();
    await dialog.getByRole('button', { name: 'Send application' }).click();
    await expect(candidate.getByRole('heading', { name: 'Progress' })).toBeVisible();
  });

  await test.step('recruiter is told live and reads the evidence', async () => {
    await expect(recruiter.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeVisible();
    await recruiter.goto(`/recruiter/candidates?q=${encodeURIComponent(person)}`);
    await recruiter.getByRole('link', { name: person }).click();
    await expect(
      recruiter.locator('mark').filter({ hasText: 'Built customer tools with React' }).first(),
    ).toBeVisible();
    await expect(recruiter.getByText('4 of 5 mentioned in the resume')).toBeVisible();
  });

  await test.step('recruiter drags the card, and the candidate sees it live', async () => {
    await recruiter.goto('/recruiter/pipeline');
    const handle = card(recruiter, 'Applied', person).getByRole('button', { name: `Drag ${person}` });
    const target = recruiter.getByRole('region', { name: 'Under review', exact: true });
    const [from, to] = [(await handle.boundingBox())!, (await target.boundingBox())!];
    await recruiter.mouse.move(from.x + 5, from.y + 5);
    await recruiter.mouse.down();
    await recruiter.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
    await recruiter.mouse.move(to.x + 120, to.y + 120, { steps: 15 });
    await recruiter.mouse.up();
    await expect(card(recruiter, 'Under review', person)).toBeVisible();
    await expect(
      candidate.getByText('Your application for Senior Full Stack Engineer is being reviewed.'),
    ).toBeVisible();
  });

  await test.step('recruiter moves it again with the keyboard only', async () => {
    const handle = card(recruiter, 'Under review', person).getByRole('button', { name: `Drag ${person}` });
    await handle.focus();
    await recruiter.keyboard.press('Space');
    await recruiter.waitForTimeout(200);
    await recruiter.keyboard.press('ArrowRight');
    await recruiter.waitForTimeout(200);
    await recruiter.keyboard.press('Space');
    await expect(card(recruiter, 'Shortlisted', person)).toBeVisible();
  });

  await test.step('recruiter schedules an interview, and a clash is refused', async () => {
    await card(recruiter, 'Shortlisted', person).getByRole('link', { name: person }).click();
    const when = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const book = async () => {
      await recruiter.getByRole('button', { name: 'Schedule interview' }).first().click();
      const dialog = recruiter.getByRole('dialog');
      await dialog.getByLabel('Date and time').fill(`${when}T10:00`);
      await dialog.getByLabel(/Daniel Osei/).check();
      await dialog.getByRole('button', { name: 'Schedule interview' }).click();
      return dialog;
    };
    await expect(await book()).toBeHidden();
    const second = await book();
    await expect(recruiter.getByText('Daniel Osei already has an interview at that time')).toBeVisible();
    await second.getByRole('button', { name: 'Close' }).click();
    await candidate.goto('/candidate/interviews');
    await expect(candidate.getByText('Technical interview: Senior Full Stack Engineer')).toBeVisible();
    const download = candidate.waitForEvent('download');
    await candidate.getByRole('button', { name: 'Add to calendar' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.ics$/);
  });

  await test.step('hiring manager sees only assigned work and records a recommendation', async () => {
    const manager = await signIn(browser, 'manager');
    await expect(manager.getByRole('link', { name: 'Analytics' })).toHaveCount(0);
    await manager.goto(new URL(recruiter.url()).pathname);
    await manager.getByRole('button', { name: 'Record recommendation' }).click();
    await manager.getByRole('dialog').getByLabel('Why').fill('Clear examples of React work');
    await manager.getByRole('button', { name: 'Save recommendation' }).click();
    await expect(manager.getByText('Clear examples of React work')).toBeVisible();
  });

  await test.step('rejection needs a written reason that the candidate never sees', async () => {
    await recruiter.reload();
    await recruiter.getByRole('button', { name: 'Change stage' }).click();
    await recruiter.getByRole('menuitem', { name: 'Rejected' }).click();
    const confirm = recruiter.getByRole('button', { name: 'Reject candidate' });
    await expect(confirm).toBeDisabled();
    await recruiter.getByLabel('Reason').fill('Internal reason text');
    await confirm.click();
    await expect(recruiter.getByText('Moved to rejected')).toBeVisible();
    await candidate.goto('/candidate/applications');
    await candidate.getByRole('link', { name: 'Senior Full Stack Engineer' }).click();
    await expect(candidate.getByText(/decided not to move forward/)).toBeVisible();
    await expect(candidate.getByText('Internal reason text')).toHaveCount(0);
  });
});

test('recruiter creates and publishes a job that the public can find', async ({ browser, page }) => {
  const recruiter = await signIn(browser, 'recruiter');
  const title = `Support Engineer ${Date.now()}`;
  await recruiter.goto('/recruiter/jobs/new');
  await recruiter.getByRole('button', { name: 'Publish job' }).click();
  await expect(recruiter.getByText('Job title is required')).toBeVisible();
  await recruiter.getByLabel('Job title').fill(title);
  await recruiter.getByLabel('Department').fill('Support');
  await recruiter.getByLabel('Location').fill('Pune');
  await recruiter.getByRole('textbox', { name: 'Job description' }).fill('Help customers and fix problems.');
  await recruiter.getByLabel('Required technical skills').fill('SQL');
  await recruiter.keyboard.press('Enter');
  await recruiter.getByRole('button', { name: 'Publish job' }).click();
  await recruiter.waitForURL('**/recruiter/jobs');
  await page.goto(`/jobs?q=${encodeURIComponent(title)}`);
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByText('Help customers and fix problems.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to apply' })).toBeVisible();
});

test('two recruiters cannot overwrite each other', async ({ browser }) => {
  const [a, b] = [await signIn(browser, 'recruiter'), await signIn(browser, 'admin')];
  await a.goto('/recruiter/candidates?stages=applied');
  const link = a.locator('a[href^="/recruiter/applications/"]').first();
  const url = (await link.getAttribute('href'))!;
  const id = url.split('/').pop()!;
  await b.goto(url);
  await expect(b.getByRole('button', { name: 'Change stage' })).toBeVisible();
  // Freeze one screen: no live updates, so it still holds the old version.
  await b.route('**/socket.io/**', (r) => r.abort());
  await b.context().setOffline(true);
  await a.goto(url);
  await a.getByRole('button', { name: 'Change stage' }).click();
  await a.getByRole('menuitem', { name: 'Under review' }).click();
  await expect(a.getByText('Moved to under review')).toBeVisible();
  await b.context().setOffline(false);
  await b.route(`**/api/v1/applications/${id}`, (r) => r.abort());
  await b.getByRole('button', { name: 'Change stage' }).click();
  await b.getByRole('menuitem', { name: 'Shortlisted' }).click();
  await expect(b.getByText('Someone else updated this application. It is now in Under review.')).toBeVisible();
});

test('another organization sees none of it', async ({ browser }) => {
  const inside = await signIn(browser, 'recruiter');
  await inside.goto('/recruiter/candidates');
  const url = (await inside.locator('a[href^="/recruiter/applications/"]').first().getAttribute('href'))!;
  const page = await (await browser.newContext()).newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(`recruiter@harborline.${D}`);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Harborline Health (demo)')).toBeVisible();
  await page.goto(url);
  await expect(page.getByText('Application not found')).toBeVisible();
});

test('reports download, and admins configure and audit', async ({ browser }) => {
  const recruiter = await signIn(browser, 'recruiter');
  await recruiter.goto('/recruiter/reports');
  const download = recruiter.waitForEvent('download');
  await recruiter.getByRole('button', { name: 'Download CSV' }).first().click();
  expect((await download).suggestedFilename()).toMatch(/^talentflow-applications-.*\.csv$/);
  const admin = await signIn(browser, 'admin');
  await admin.goto('/recruiter/audit');
  await expect(admin.getByText('report exported').first()).toBeVisible();
  await admin.goto('/recruiter/settings');
  await admin.getByLabel('View analytics for Hiring manager').check();
  await admin.getByRole('button', { name: 'Save permissions' }).click();
  await expect(admin.getByText('Permissions saved')).toBeVisible();
  const manager = await signIn(browser, 'manager');
  await expect(manager.getByRole('link', { name: 'Analytics', exact: true })).toBeVisible();
});

test('platform admin sees live health and can suspend an organization', async ({ browser, page }) => {
  const admin = await signIn(browser, 'platform');
  await admin.goto('/admin/health');
  await expect(admin.getByText('Not responding')).toHaveCount(0);
  await expect(admin.getByText('Background worker')).toBeVisible();
  await admin.goto('/admin/organizations');
  const row = admin.getByRole('row', { name: /Harborline/ });
  await row.getByRole('button', { name: 'Suspend' }).click();
  await admin.getByLabel('Reason').fill('End-to-end test');
  await admin.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await expect(row.getByText('Suspended')).toBeVisible();
  await page.goto('/jobs?q=Backend%20Engineer');
  await expect(page.getByText('No jobs match these filters')).toBeVisible();
});

const PAGES: [string | null, string[]][] = [
  [null, ['/', '/jobs', '/features', '/privacy', '/sign-in']],
  ['candidate', ['/candidate', '/candidate/profile', '/candidate/resumes', '/candidate/analysis', '/settings']],
  [
    'recruiter',
    [
      '/recruiter',
      '/recruiter/pipeline',
      '/recruiter/candidates',
      '/recruiter/interviews',
      '/recruiter/analytics',
      '/recruiter/jobs/new',
    ],
  ],
  ['admin', ['/recruiter/team', '/recruiter/settings', '/recruiter/audit']],
];
for (const colorScheme of ['light', 'dark'] as const)
  test(`no WCAG A or AA violations found by axe, no page errors, no sideways scroll (${colorScheme})`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    for (const [who, paths] of PAGES) {
      const page = who
        ? await signIn(browser, who, { colorScheme })
        : await (await browser.newContext({ colorScheme })).newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      for (const path of paths) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(violations.map((v) => `${path} ${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          path,
        ).toBeLessThanOrEqual(0);
      }
      expect(errors).toEqual([]);
      await page.context().close();
    }
  });
