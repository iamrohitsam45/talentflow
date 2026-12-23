# Architecture

TalentFlow AI is a modular monolith with a separate worker. One codebase, two server processes, one database. Splitting further would add network failures and deployment work without solving a problem the project has.

## System

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| CF[CloudFront]
  CF -->|static files| WEB[(S3: web app)]
  CF -->|/api, /socket.io| ALB[Load balancer]
  ALB --> API[API tasks]
  API --> DB[(MongoDB Atlas)]
  API --> R[(Redis)]
  API -->|jobs| Q[[SQS]]
  Q --> W[Worker tasks]
  Q -.->|4 failures| DLQ[[Dead letters]]
  W --> DB
  W -->|events| R
  W --> AV[ClamAV sidecar]
  W --> AI[Anthropic or OpenAI]
  W --> SES[SES]
  B <-->|signed URLs| UP[(S3: uploads)]
  W <--> UP
  CL[Clerk] -->|signed webhooks| API
  B <--> CL
```

Locally, Vite replaces CloudFront, BullMQ on Redis replaces SQS, a folder replaces S3, and the scanner, email and AI are stand-ins. Only adapters change. Everything above them runs the same code.

## Code

```mermaid
flowchart TB
  subgraph api [apps/api]
    RT[Route declarations] --> MW[Middleware]
  end
  subgraph worker [apps/worker]
    JH[Queue consumer]
    CR[Scheduled work]
  end
  subgraph core [packages/server-core]
    S[Services] --> P[Policies]
    S --> RP[Tenant repositories]
    S --> AD[Adapters]
    RP --> M[Models with tenant guard]
  end
  MW --> S
  JH --> S
  CR --> S
  AD --> X[Storage, queue, email, scanner, AI, identity, cache, real-time]
```

| Layer        | Where                          | Job                                                                                      |
| ------------ | ------------------------------ | ---------------------------------------------------------------------------------------- |
| Routes       | `apps/api/src/modules`         | Declare method, path, access, permission, schemas and limits, and hand over to a service |
| Middleware   | `apps/api/src/middleware`      | Authentication, rate limits, idempotency, errors                                         |
| Services     | `server-core/src/services`     | Business rules and transactions                                                          |
| Policies     | `server-core/src/policies`     | Who may do what, and which records they may see                                          |
| Repositories | `server-core/src/repositories` | Queries that cannot be written without an organization                                   |
| Models       | `server-core/src/models`       | Schemas, indexes, tenant guard                                                           |
| Adapters     | `server-core/src/adapters`     | One interface for each outside system, with real and local versions                      |
| Resume logic | `server-core/src/resume`       | Pure functions: text extraction, redaction, matching, evidence checks                    |

**Controllers.** Each route's typed `handler` is its controller. It lives beside the declaration instead of in a separate file, because it is usually one line that calls a service.

**Dependency injection** is plain constructors, wired in [`container.ts`](../packages/server-core/src/container.ts). Tests pass different adapters.

### One declaration for each endpoint

```ts
r.add({
  method: 'post',
  path: '/applications/{id}/notes',
  summary: 'Add an internal note',
  auth: 'org',
  permission: 'notes.write',
  params: idParams,
  body: noteSchema,
  status: 204,
  handler: ({ actor, params, body }) => s.applications.addNote(actor, params.id, body.body),
});
```

`auth` is required by the type, so nobody can add an endpoint without deciding who may call it. The same declaration produces validation, the rate limit, the response envelope and the documentation. A test calls every non-public route without a token and expects 401.

## Database

```mermaid
erDiagram
  User ||--o{ OrganizationMembership : has
  Organization ||--o{ OrganizationMembership : has
  Organization ||--o{ Invitation : sends
  User ||--o| CandidateProfile : has
  User ||--o{ FileAsset : owns
  User ||--o{ Resume : owns
  FileAsset ||--o| Resume : "is the file of"
  Organization ||--o{ Job : posts
  Job ||--|| JobCriteria : has
  Job ||--o{ Application : receives
  User ||--o{ Application : submits
  Resume ||--o{ Application : "is sent with"
  Application ||--o| ResumeAnalysis : has
  Resume ||--o{ ResumeAnalysis : "is compared in"
  Application ||--o{ ApplicationStageHistory : records
  Application ||--o{ RecruiterNote : has
  Application ||--o{ CandidateMessage : has
  Application ||--o{ Interview : has
  Interview ||--o{ InterviewFeedback : receives
  User ||--o{ Notification : gets
  User ||--o{ SavedJob : saves
  User ||--o{ SavedSearch : saves
  Organization ||--o{ AuditLog : keeps
  Organization ||--o{ AIUsage : uses
```

`WebhookEvent`, `IdempotencyRecord`, `PlatformSetting` and `Heartbeat` stand alone.

### Decisions

**An application holds a snapshot of the profile.** The organization reads and searches what the candidate sent, never the live profile. That keeps candidate search inside one tenant, and later edits do not change an application that was already sent.

**Tenant isolation has three layers.** The API confirms membership on every request. Repositories require an organization id. A Mongoose hook throws if a query on a tenant collection has no `organizationId`, unless the code names a reason such as `{ crossTenant: 'reminder sweep' }`. Searching for `crossTenant` lists every exception.

**Uniqueness lives in indexes.** One application for each person and job, one pending invitation for each email, one feedback for each interviewer. The code turns the database error into a clear message, so simultaneous requests cannot slip through.

### Transactions

Used where several documents must change together: applying, moving a stage (application, history, audit entry, notification), scheduling, job updates that change who can see applications, accepting invitations, erasure and retention.

### Deletion and retention

| Data                | What happens                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Account             | Deleted after a grace period (`DELETION_GRACE_DAYS`, 14 by default). Applications become anonymous rows                               |
| Closed applications | Made anonymous after the organization's own limit (730 days by default). Notes, messages, feedback and analyses are deleted           |
| Files               | Deleted with the resume or account. A file sent to an employer stays until the application is made anonymous or the account is erased |
| Unfinished uploads  | 1 day                                                                                                                                 |
| Notifications       | 180 days                                                                                                                              |
| Webhook events      | 30 days                                                                                                                               |
| Idempotency records | 1 day                                                                                                                                 |
| Audit log           | Kept. It holds ids and states, not resume text or contact details                                                                     |

## Authentication

```mermaid
sequenceDiagram
  participant B as Browser
  participant C as Clerk
  participant A as API
  participant D as MongoDB
  B->>C: Sign in
  C-->>B: Short-lived session token
  B->>A: Request, token, X-Organization-Id
  A->>A: Verify signature, expiry and origin
  A->>D: Find user, membership, role permissions
  Note over A,D: The header only says which organization to open
  alt Not an active member, or permission missing
    A-->>B: 403
  else Allowed
    A-->>B: Data
  end
  C->>A: Webhook: user or membership changed
  A->>A: Verify signature and timestamp, claim event id
  A->>D: Update the mirror
```

Clerk owns identities. MongoDB keeps a copy so that permission checks are fast and transactional. If a first request arrives before the webhook, the API fetches the user from Clerk. Updates carry Clerk's timestamp, so one that arrives late cannot undo a newer one.

Clerk supplies sign-up, sign-in, email verification, password recovery, Google and session management. In development mode a separate provider signs local tokens, and the configuration check stops the app from starting that way in production.

### Setting up Clerk

1. Create an application at [clerk.com](https://clerk.com). Turn on email and Google.
2. Turn on Organizations. Add two custom roles, `org:recruiter` and `org:hiring_manager`. Any unknown role gets the least access.
3. In `.env`, set `AUTH_MODE=clerk`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `VITE_AUTH_MODE=clerk` and `VITE_CLERK_PUBLISHABLE_KEY`.
4. Add a webhook to `https://<your address>/api/v1/webhooks/clerk` for `user.*`, `organization.*`, `organizationMembership.*` and `organizationInvitation.*`. Put its signing secret in `CLERK_WEBHOOK_SECRET`. For local testing, expose port 4000 with a tunnel.
5. To make someone a platform admin, set their **public metadata** in the Clerk dashboard to `{ "platformRole": "platform_admin" }`. Users cannot edit this themselves.

## Resume processing

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant S as Storage
  participant Q as Queue
  participant W as Worker
  participant M as AI
  B->>A: Upload, or ask for a signed URL
  A->>A: Check size and real file type
  A->>S: Save under quarantine/
  A->>Q: file.scan
  Q->>W: file.scan
  W->>W: Scan
  alt Unsafe
    W->>S: Delete
  else Clean
    W->>S: Move to files/
    W->>Q: resume.process
  end
  Q->>W: resume.process
  W->>W: Extract text, drop hidden characters and instruction-like lines
  W->>W: Remove name, contacts, personal characteristics
  W->>M: Text between random markers, fixed schema
  M-->>W: Claims, each with a quote
  W->>W: Validate schema, discard claims whose quote is not in the document
  W-->>B: Live update: ready to review
  B->>A: Candidate corrects and confirms
```

The comparison is a separate step that uses no AI. It searches the text for each skill and its variants, and records whether the match is in work, projects or certifications, only in a list, or absent.

## Background jobs

| Job              | Repeating it is safe because                                        |
| ---------------- | ------------------------------------------------------------------- |
| `file.scan`      | It acts only on quarantined files, and finishes a half-done move    |
| `resume.process` | It acts only on unprocessed resumes, never on corrected ones        |
| `analysis.run`   | It recalculates from stored inputs and keeps reviewers' corrections |
| `email.send`     | An atomic claim lets one worker send each email                     |

Queues deliver at least once, so every job must tolerate repeats. A failure is retried up to four times with growing delays, then kept as failed (BullMQ) or moved to the dead-letter queue (SQS). Errors that cannot improve, such as a corrupt file, are not retried.

The database is the source of truth, not the queue. Every minute the worker looks for files, resumes, analyses and emails that have waited too long and queues them again, so losing Redis loses no work. Reminders use the same approach: they are found by time, not scheduled ahead, so rescheduling needs no cancelled jobs.

One gap remains. If a worker dies after SES accepts an email but before that is recorded, the email is sent again five minutes later. Closing it would need support from the email service.

## Real time

Events carry only ids, for example `{ type: 'application.updated', applicationId }`. The browser then refetches through the API, which applies every permission check. A socket mistake can reveal that something changed, never what. Redis passes events between API tasks and from the worker. Connections are closed after 30 minutes to repeat the checks, and right away when someone is removed.

## Concurrency

| Risk                                | Protection                                                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Two recruiters move one candidate   | The write matches on the version that was read. The loser gets 409 with the current stage            |
| Two bookings for one interviewer    | Each booking updates the interviewer's membership row, so MongoDB makes them run one after the other |
| A double click or a retried request | Unique indexes and `Idempotency-Key`                                                                 |

## Performance

- Indexes follow the real queries: organization first, then the filter, then the sort.
- Public job listings are cached in Redis for a minute. Any job change moves to a new version key, which drops the whole cache at once.
- Medians are calculated in MongoDB with `$median`, so no raw rows are loaded.
- Pages are separate chunks. The editor, charts and board load when first opened.
- The candidate list draws only the rows on screen.

Search uses case-insensitive matching inside one organization. That suits tens of thousands of applications. Beyond that, move text search to Atlas Search.

No load tests have been run, so no throughput figures are claimed.
