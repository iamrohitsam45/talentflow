# Status

Results from 23 December 2026, on a fresh clone with a clean install (Linux x64, Node 22.24, MongoDB 8.0.40, Redis 7, Chrome).

## Checks

| Check                               | Result                                                               |
| ----------------------------------- | -------------------------------------------------------------------- |
| Secret scan, format, lint, types    | Pass                                                                 |
| Unit and component tests (Vitest)   | 76 passed. 39% of statements in the measured web, UI and shared code |
| API integration tests (Jest)        | 76 passed. 84% of statements in the API and server core              |
| End-to-end tests (Playwright)       | 8 passed                                                             |
| Production builds                   | Pass. Main web bundle 205 KB compressed                              |
| `npm audit --omit=dev`              | No known vulnerabilities on that date                                |
| `terraform validate`, `tflint`      | Pass for both stacks (AWS provider 6.75)                             |
| GitHub workflow syntax (actionlint) | Pass                                                                 |

Unit coverage of the web app is low on purpose: pages are covered by the end-to-end tests, which are not counted in that figure.

## Verified locally

- [x] A candidate registers, uploads a resume, corrects it and applies
- [x] A recruiter publishes a job and reviews applications
- [x] Uploads are scanned, parsed and opened through signed links
- [x] The comparison quotes the resume, and invented claims are dropped
- [x] Stages move by mouse, keyboard and menu, with conflicts detected
- [x] Interviews are scheduled, and clashes refused
- [x] Notifications arrive live, and emails go to the mock sender once
- [x] Analytics match stored records
- [x] Another organization gets 404 or 403 on every attempt
- [x] Production bundles start, refuse invalid sessions and stop cleanly
- [x] axe finds no WCAG A or AA violations on 19 pages, in light and dark

## Not verified

These need accounts or tools that were not available. The code is written and, where possible, tested against stand-ins. **Expect to find small problems the first time.**

| Not tested                                              | What was checked                                                 | Needed                             |
| ------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------- |
| Clerk sign-up, Google, invitations, organization switch | Webhook signatures and syncing, rejection of bad tokens, types   | Clerk test keys                    |
| Anthropic and OpenAI replies                            | Schema rules, validation, retries, evidence checks, using a mock | An API key                         |
| S3, SQS, SES                                            | URL signing, and queue handling with a stand-in                  | An AWS account                     |
| ClamAV                                                  | The network protocol, with a stand-in server                     | `docker compose --profile scan up` |
| Docker images                                           | The same install and start steps, run without Docker             | Docker                             |
| `docker compose up` for MongoDB and Redis               | Compose file syntax. Tests used natively installed servers       | Docker                             |
| Terraform apply, and the deploy workflow                | Validation and syntax only                                       | AWS account, domain, your approval |
| CI on GitHub                                            | Every command was run by hand                                    | A GitHub repository                |
| Behaviour under load                                    | Nothing. No performance figures are claimed                      | A load test                        |

## Phases

- [x] 1. Architecture, workspace, models, local services
- [x] 2. Authentication, authorization, organizations, dashboards
- [x] 3. Jobs, profiles, applications, pipeline
- [x] 4. Uploads, storage, parsing, AI, background jobs
- [x] 5. Interviews, notifications, real time, analytics, export
- [x] 6. Security, accessibility, performance, tests
- [x] 7. Docker, Terraform, GitHub Actions
- [x] 8. Documentation, screenshots, interview guide
- [ ] Live accounts connected and deployed
