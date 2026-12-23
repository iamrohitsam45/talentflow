/** Writes docs/API.md and docs/openapi.json from the route declarations, so they cannot fall behind the code. */
import { writeFileSync } from 'node:fs';
import {
  HeuristicScanner,
  LocalStorage,
  MemoryCache,
  MemoryQueue,
  MockAiProvider,
  MockEmail,
  NullPublisher,
  createIdentity,
  createLogger,
  loadEnv,
} from '@talentflow/server-core';
import { createApp } from '../apps/api/src/app';
import { exampleBody } from '../apps/api/src/http/openapi';

const env = loadEnv({ QUEUE_DRIVER: 'memory' });
const { routes, openapi } = createApp({
  deps: {
    env,
    logger: createLogger('docs', 'silent'),
    queue: new MemoryQueue(),
    email: new MockEmail(),
    ai: new MockAiProvider(),
    realtime: new NullPublisher(),
    cache: new MemoryCache(),
    scanner: new HeuristicScanner(),
    identity: createIdentity(env),
    storage: new LocalStorage('.storage', env.SIGNING_SECRET, 'http://localhost:5173', 120),
  },
});
const ACCESS = {
  public: 'Anyone',
  optional: 'Anyone; more detail when signed in',
  user: 'Signed in',
  org: 'Organization member',
  platform: 'Platform admin',
};
const out = [
  '# API reference',
  '',
  '> Generated from the route declarations by `npm run openapi`. Do not edit by hand.',
  '',
  'Interactive documentation runs at `/api/docs`, and the OpenAPI 3.1 document at `/api/openapi.json`.',
  '',
  '## Basics',
  '',
  '- Base path: `/api/v1`',
  '- Send the session token as `Authorization: Bearer <token>`. It is a Clerk session token, or a development token when `AUTH_MODE=dev`.',
  '- Endpoints marked “Organization member” also need `X-Organization-Id`. Membership and role are read from the database, never from the request.',
  '- Dates are ISO 8601 in UTC.',
  '- Lists take `page` and `pageSize`, and return `meta`.',
  '- Endpoints marked idempotent accept an `Idempotency-Key` header and replay the first response for 24 hours.',
  '',
  '### Response shapes',
  '',
  '```json',
  JSON.stringify(
    {
      success: true,
      data: [{ id: '665f1f77bcf86cd799439011' }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    },
    null,
    2,
  ),
  '```',
  '',
  '```json',
  JSON.stringify(
    {
      success: false,
      error: {
        code: 'STALE_VERSION',
        message: 'Someone else updated this application. It is now in Under review.',
        details: { stage: 'under_review', version: 4 },
        requestId: '5b0c1c1e-6a5e-4f0e-9a43-0c3b0d8a7f10',
      },
    },
    null,
    2,
  ),
  '```',
  '',
  '| Status | Meaning |',
  '| --- | --- |',
  '| 400 | The request makes no sense, or a rule refused it |',
  '| 401 | Not signed in, or the session expired |',
  '| 403 | Signed in, but not allowed |',
  '| 404 | Not found, or it belongs to another organization |',
  '| 409 | Conflicts with the current state: duplicate, stale version, invalid stage move, double booking |',
  '| 413 | File too large |',
  '| 422 | Validation failed. `details` names each field |',
  '| 429 | Rate limit |',
  '| 503 | Took too long |',
  '',
  '### Example',
  '',
  '```bash',
  'TOKEN=$(curl -s localhost:4000/api/v1/dev-auth/sign-in -H "Content-Type: application/json" \\',
  '  -d \'{"email":"recruiter@demo.talentflow.example"}\' | jq -r .data.token)',
  'ORG=$(curl -s localhost:4000/api/v1/users/me -H "Authorization: Bearer $TOKEN" | jq -r ".data.organizations[0].id")',
  'curl -s "localhost:4000/api/v1/applications?stages=applied&pageSize=5" -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"',
  '```',
  '',
];
for (const tag of openapi.tags) {
  out.push(`## ${tag.name}`, '', tag.description, '');
  for (const { method, path, config: c } of routes.filter((r) => r.tag === tag.name)) {
    const notes = [
      `Access: ${ACCESS[c.auth]}`,
      c.permission &&
        `needs ${[c.permission]
          .flat()
          .map((p) => `\`${p}\``)
          .join(' or ')}`,
      c.rateLimit && `${c.rateLimit} requests a minute`,
      c.idempotent && 'idempotent',
      c.produces && `returns ${c.produces}`,
      `status ${c.status ?? 200}`,
    ].filter(Boolean);
    out.push(`### \`${method.toUpperCase()} ${path}\``, '', `${c.summary}.`, '', `${notes.join('; ')}.`, '');
    if (c.query)
      out.push(
        `Query: ${Object.keys((c.query as { shape?: object }).shape ?? {})
          .map((k) => `\`${k}\``)
          .join(', ')}`,
        '',
      );
    if (c.upload) out.push('Body: `multipart/form-data` with `file` and `kind` (`resume` or `supporting`).', '');
    else if (c.body) out.push('```json', JSON.stringify(exampleBody(c.body), null, 2), '```', '');
  }
}
writeFileSync('docs/API.md', `${out.join('\n').trimEnd()}\n`);
writeFileSync('docs/openapi.json', `${JSON.stringify(openapi, null, 2)}\n`);
console.log(`Documented ${routes.length} endpoints.`);
process.exit(0);
