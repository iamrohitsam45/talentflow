# TalentFlow AI

Recruitment software that shows the line of the resume behind every finding, and leaves the decision to people.

![License: MIT](https://img.shields.io/badge/license-MIT-7A2148)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6)
![Node](https://img.shields.io/badge/node-%E2%89%A5%2022.22-1A6144)

Organizations post jobs, review applications on a shared board, schedule interviews and report on hiring. Candidates apply, follow their progress, and check or correct what software read from their resume. There are no candidate scores or ranks, and nothing in the code can reject anyone automatically.

> This is a portfolio project with invented demo data. It has not had the legal, security and bias reviews that real recruitment needs. They are listed in [SECURITY.md](docs/SECURITY.md#before-real-use).

![An application with quoted evidence for each skill](docs/screenshots/evidence.png)

## Contents

[Features](#features) · [Screenshots](#screenshots) · [Stack](#stack) · [Run it locally](#run-it-locally) · [Environment](#environment-variables) · [Tests](#tests) · [Layout](#project-layout) · [Deployment](#deployment) · [Troubleshooting](#troubleshooting)

## Features

**Evidence, not scores.** Each required skill is marked _shown in work_, _verify_ or _not in resume_, with the quoted line. The comparison uses fixed rules, so the same resume and job always give the same result. AI is used only to read documents and suggest wording, and every claim it makes must quote the document or it is thrown away.

**Pipeline.** Ten stages with drag and drop, full keyboard control, live updates and optimistic moves. If two recruiters change one application, the second is told instead of overwriting the first. Offers, hires and rejections need a person to confirm them and give a reason, and cannot be done in bulk.

**Interviews.** Calendar, time zones, calendar files, rescheduling and reminders. Double-booking an interviewer or candidate is refused by the database, even under simultaneous requests. Interviewers see each other's feedback only after giving their own.

**Files.** Drag and drop with progress. Small files go through the API, larger ones straight to storage with a signed URL. Everything is quarantined until a security check passes, then opened through links that expire in two minutes.

**Five roles.** Candidate, recruiter, hiring manager, organization admin and platform admin. Admins can change what recruiters and hiring managers may do.

**Privacy.** Download or erase your data, retention limits for each organization, an append-only audit log, and personal details removed before AI sees any text.

**Also:** candidate search with saved searches, analytics with CSV and PDF export, notifications in the app and by email, light and dark themes.

## Screenshots

|                                                             |                                                   |
| ----------------------------------------------------------- | ------------------------------------------------- |
| ![Pipeline](docs/screenshots/pipeline.png)                  | ![Analytics](docs/screenshots/analytics.png)      |
| ![Resume review](docs/screenshots/resume-review.png)        | ![Interviews](docs/screenshots/interviews.png)    |
| ![Candidate home](docs/screenshots/candidate-dashboard.png) | ![Dark theme](docs/screenshots/evidence-dark.png) |

## Stack

| Area     | Tools                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Web      | React, TypeScript, Vite, Tailwind CSS, shadcn-style components on Radix, Redux Toolkit, TanStack Query, React Hook Form, Zod, dnd-kit, Recharts |
| API      | Node.js, Express 5, Mongoose, Socket.IO, Zod, OpenAPI, Pino                                                                                     |
| Data     | MongoDB (replica set), Redis, S3                                                                                                                |
| Jobs     | BullMQ locally, SQS on AWS                                                                                                                      |
| Accounts | Clerk with organizations. A local development mode needs no account                                                                             |
| AI       | Anthropic or OpenAI behind one interface, plus a rule-based mock                                                                                |
| Tests    | Vitest, React Testing Library, Jest, Supertest, Playwright, axe                                                                                 |
| Delivery | Docker, Terraform, GitHub Actions, ECS Fargate, CloudFront                                                                                      |

## Run it locally

You need [Node 22.22 or newer](https://nodejs.org) and **either** [Docker Desktop](https://www.docker.com/products/docker-desktop/) **or** MongoDB and Redis installed. No paid accounts are needed.

Without Docker, on a Mac with Homebrew:

```bash
brew tap mongodb/brew
brew install mongodb-community redis
```

There is no need to start them. The commands below do that, and keep their data in `.data/`. If you already run MongoDB for something else, it is left alone and TalentFlow uses its own on port 27117.

Then:

```bash
npm install
npm run setup   # creates .env, starts MongoDB and Redis, loads demo data
npm run dev     # web, API and worker together
```

Open <http://localhost:5173> and choose a demo account on the sign-in page.

| Account                                    | Role                                                            |
| ------------------------------------------ | --------------------------------------------------------------- |
| `candidate@demo.talentflow.example`        | Candidate                                                       |
| `recruiter@demo.talentflow.example`        | Recruiter                                                       |
| `manager@demo.talentflow.example`          | Hiring manager                                                  |
| `admin@demo.talentflow.example`            | Organization admin                                              |
| `platform@demo.talentflow.example`         | Platform admin                                                  |
| `admin@harborline.demo.talentflow.example` | Admin of a second organization, to see that data stays separate |

API documentation is at <http://localhost:4000/api/docs>.

| Command                   | What it does                                                                    |
| ------------------------- | ------------------------------------------------------------------------------- |
| `npm run infra:up`        | Start MongoDB and Redis (`npm run dev` also does this). `infra:down` stops them |
| `npm run seed -- --reset` | Erase the local database and reload demo data                                   |
| `npm run build`           | Production builds of all three apps                                             |
| `npm run analyze`         | Bundle size report in `apps/web/stats.html`                                     |
| `npm run openapi`         | Regenerate `docs/API.md`                                                        |
| `npm run screenshots`     | Retake the screenshots                                                          |

### Use real services

Each one is optional and independent. Set the values in `.env` and restart.

| To turn on                     | Set                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Clerk accounts, Google sign-in | `AUTH_MODE=clerk`, `VITE_AUTH_MODE=clerk`, and the keys. Steps in [ARCHITECTURE.md](docs/ARCHITECTURE.md#setting-up-clerk) |
| Claude                         | `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`                                                                               |
| OpenAI                         | `AI_PROVIDER=openai`, `OPENAI_API_KEY`, `OPENAI_MODEL`                                                                     |
| S3                             | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `AWS_REGION`, and AWS credentials in your shell                                          |
| SES                            | `EMAIL_DRIVER=ses`, `EMAIL_FROM` (a verified address)                                                                      |
| ClamAV                         | `docker compose --profile scan up -d clamav`, then `SCANNER_DRIVER=clamav`                                                 |

## Environment variables

Every variable is listed with a comment in [`.env.example`](.env.example). They are checked when the API and worker start, and a bad value stops them with its name and the reason. In production the app refuses to run with development sign-in, the default signing secret, the in-memory queue or no real malware scanner.

## Tests

```bash
npm run test:unit         # Vitest: rules, validation, components, adapters
npm run test:integration  # Jest and Supertest against real MongoDB
npm run test:e2e          # Playwright against the whole running system
```

Integration and end-to-end tests need `npm run infra:up`. End-to-end tests also need `npx playwright install chromium` once. They use their own database, Redis index and ports, so your demo data is safe.

The latest recorded results, and what has not been tested, are in [STATUS.md](docs/STATUS.md).

## Project layout

```text
apps/
  web/              React app
  api/              Express API, Socket.IO server, integration tests
  worker/           Background jobs and scheduled work
packages/
  server-core/      Models, repositories, services and adapters, shared by the API and worker
  shared-types/     Roles, permissions, stage rules and response types
  validation/       Zod schemas used by both the forms and the API
  ui/               Design system components
  config/           TypeScript settings
infrastructure/
  terraform/        Full AWS deployment
  terraform-ec2/    One low-cost server
docker/             Images and Caddy configuration
docs/               Guides, API reference, screenshots
scripts/            Setup, demo data, builds, secret scan
tests/e2e/          Playwright tests
.github/workflows/  Checks and deployment
```

## Deployment

[AWS_DEPLOYMENT.md](docs/AWS_DEPLOYMENT.md) covers the full setup, a low-cost single server, costs, rollback and how to delete everything. Nothing in this repository creates cloud resources by itself.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Security and privacy](docs/SECURITY.md)
- [AWS deployment](docs/AWS_DEPLOYMENT.md)
- [Interview guide](docs/INTERVIEW_GUIDE.md)
- [Status and test results](docs/STATUS.md)
- [Changelog](CHANGELOG.md)

## Troubleshooting

| Problem                                      | Fix                                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ECONNREFUSED` on port 6379 or 27017         | Redis or MongoDB is not running. `npm run infra:up` starts them, or says what to install                         |
| “MongoDB must be a replica set”              | You are using a plain MongoDB. `npm run infra:up` sets up a suitable one beside it                               |
| `getaddrinfo ENOTFOUND mongo`                | Add `directConnection=true` to `MONGODB_URI`                                                                     |
| Uploads stay on “Security check in progress” | The worker is not running. `npm run dev` starts it. Service health in the admin area shows its last sign of life |
| “Development auth cannot run in production”  | Expected. Set `AUTH_MODE=clerk`                                                                                  |
| Invalid environment configuration            | The message names each variable. Compare with `.env.example`                                                     |

## License

[MIT](LICENSE)

# talentflow
