import { defineConfig } from '@playwright/test';

/** Runs the real web app, API and worker against their own database, Redis index and ports. */
const web = 'http://localhost:5273';
export const env = {
  NODE_ENV: 'development',
  LOG_LEVEL: 'warn',
  API_PORT: '4100',
  WEB_PORT: '5273',
  WEB_ORIGIN: web,
  API_PUBLIC_URL: web,
  API_PROXY_TARGET: 'http://localhost:4100',
  MONGODB_URI:
    process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/talentflow_e2e?replicaSet=rs0&directConnection=true',
  REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:6379/5',
  AUTH_MODE: 'dev',
  VITE_AUTH_MODE: 'dev',
  STORAGE_DRIVER: 'local',
  LOCAL_STORAGE_DIR: '.storage/e2e',
  QUEUE_DRIVER: 'bullmq',
  EMAIL_DRIVER: 'mock',
  SCANNER_DRIVER: 'heuristic',
  AI_PROVIDER: 'mock',
  RATE_LIMIT_ENABLED: 'false',
};
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report' }]],
  use: {
    baseURL: web,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  webServer: {
    command: 'npm run seed -- --reset && npm run dev',
    cwd: '../..',
    env,
    url: `${web}/api/v1/dev-auth/users`,
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
