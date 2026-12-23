# Interview guide

Read the code beside each answer. An interviewer will ask “show me”, and an answer you cannot open in the editor is worse than no answer.

## In one minute

> TalentFlow AI is a multi-tenant recruitment system in TypeScript: React, Express, MongoDB and a background worker. Most screening tools give a score and hide the reason. Mine shows the line of the resume behind each finding, and only a person can reject someone. The parts I find most interesting are tenant isolation, which is enforced in three places, and how AI output is checked: every claim must quote the document, or it is discarded.

Be straightforward about two things if they come up. It was built with an AI coding assistant, so talk about the decisions, what you checked and what you would change. And it has not been deployed to AWS or used by real recruiters.

## Decisions to be able to defend

| Decision                                        | Why                                                                | Cost                                          |
| ----------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------- |
| Modular monolith and one worker                 | One database, one deployment, real transactions                    | The API scales as a whole                     |
| MongoDB                                         | Profiles, resumes and analyses are nested and read as one document | Reporting needs longer pipelines than SQL     |
| Copy the profile into the application           | Keeps search inside one tenant, and fixes what was sent            | Duplicate data. Erasure must clean every copy |
| Fixed rules for matching, AI for reading        | Results can be explained and repeated                              | Misses skills described in unusual words      |
| Version numbers instead of locks                | Conflicts are rare, and nobody holds a lock while thinking         | The second person must redo the change        |
| Events carry ids only                           | Permission checks stay in one place                                | One more request for each event               |
| Repository and database hook both check tenancy | One forgotten filter should not be a data leak                     | Cross-tenant work needs an explicit reason    |

## Problems found while building

These are real, and each has a test.

1. **Keyboard dragging did nothing.** The board scrolls, and dnd-kit's keyboard sensor scrolls the container before it moves the card, so the card never left its column. The arrow keys now choose the column directly. Found by an end-to-end test.
2. **Confirming a resume failed.** The driver stored missing optional fields as `null`, and the form then sent `null` to a schema that wanted text or nothing. Unit and API tests passed. Only the full browser journey found it.
3. **The production build contained development React.** `NODE_ENV=development` in `.env` was read by Vite. Removing it took the main bundle from 280 KB to 205 KB compressed.
4. **A blank time zone in India.** Browsers list `Asia/Calcutta`, and the database had `Asia/Kolkata`.

## Forty questions

### Design

**1. Walk me through what happens when a candidate uploads a resume.**
The browser checks the first bytes, then sends the file to the API, or straight to storage if it is over 4 MB. The API checks the type from content, stores it in quarantine and queues a scan. The worker scans it, moves it out of quarantine, extracts the text, removes personal details, asks the AI for structured data, discards anything it cannot find in the document, and sends a live event. The candidate then corrects and confirms.

**2. Why not microservices?**
Applying for a job writes an application, history, an audit entry and notifications in one transaction. Split across services, that becomes a distributed problem with no benefit at this size. The worker is separate because it has a different load, a different memory need and must not slow down requests.

**3. How would you split it later?**
Resume processing first. It already talks through a queue and has its own scaling needs. The adapters and service boundaries show where to cut.

**4. Why is shared server code in a package and not in the API?**
The worker runs the same services. Without the package, it would import from the API or copy code.

**5. Which patterns did you use, and where?**
Adapters for outside systems, repositories for tenant-scoped data, constructor injection in `container.ts`, a state machine for stages, and notifications that act as an outbox for email.

**6. What did you leave out on purpose?**
A dependency injection library, a generic event bus and a base service class. Each would add indirection with one user.

### Multi-tenancy and access

**7. How do you stop one organization from reading another's data?**
Three layers. The middleware loads the membership for the requested organization from the database. Repositories take the organization as a required argument and apply it last. A Mongoose hook throws if a tenant query has no `organizationId`. A test tries 17 operations from another organization's admin and expects 404 for each.

**8. Why 404 and not 403?**
403 would confirm that the record exists.

**9. The client sends the organization id in a header. Is that not trusting the client?**
It says which organization to open, like a URL. Membership and role are then looked up for the verified user. A wrong id gives 403.

**10. Why check permissions in the route and again in the service?**
The route check is a quick refusal and feeds the documentation. The service check protects other callers, and only the service can check a particular record.

**11. How do custom role permissions work?**
Defaults live in code. An organization stores overrides, and `resolvePermissions` combines them on each request. It removes admin-only permissions even if they were stored, so bad data cannot raise anyone's access.

**12. Why one database for everyone, and not one each?**
It is cheaper and simpler to run, and one migration covers everyone. The risk is a missing filter, which the three layers address. A customer with strict rules could get their own database.

### Authentication

**13. Why use Clerk and still store users?**
Clerk handles passwords, verification, Google and sessions. I need local rows to reference in documents, to check permissions without a network call, and to use in transactions.

**14. How do the two stay in step?**
Signed webhooks. If a request arrives first, the user is fetched from Clerk. Each update carries Clerk's timestamp, and an older one is ignored.

**15. How are webhooks protected?**
The signature covers the raw body, which is why that route is registered before the JSON parser. A timestamp older than five minutes is refused. The event id has a unique index, so a duplicate inside that window does nothing.

**16. What if processing a webhook fails halfway?**
The event is marked failed and the API returns an error, so Clerk sends it again. A failed event can be claimed again, and so can one stuck in processing for a minute.

**17. How do you test without Clerk, and why is that not a security hole?**
A development mode signs local tokens. The configuration check refuses it when `NODE_ENV` is production, and its routes are not registered in Clerk mode. Both are tested.

### Data and concurrency

**18. Two recruiters move the same candidate at once. What happens?**
Each request has the version it saw. The update matches on id and version, so only one succeeds. The other gets 409 with the current stage, and its transaction rolls back, leaving no stray history. The board puts the card back and explains.

**19. How do you prevent double-booking?**
Checking for an overlap and then inserting has a gap between the two. So the transaction first increments a counter on each interviewer's membership. Two overlapping bookings then write the same document, MongoDB aborts one, and its retry sees the other booking.

**20. Why does a transaction callback have to be repeatable?**
The driver runs it again after a temporary conflict. Emails and socket events therefore happen after the commit, never inside.

**21. What is the outbox idea here?**
The notification is saved in the same transaction as the stage change, with its email marked pending. The queue message is sent after. If the process dies in between, a sweep finds pending emails and queues them.

**22. How did you choose indexes?**
From the queries. `{ organizationId, jobId, stage, stageChangedAt }` serves the board: equality fields first, then the sort. Partial unique indexes enforce rules such as one pending invitation for each email.

**23. What is slow in this design?**
Text search, because a case-insensitive match in the middle of a word cannot use an index well. It is limited to one organization. Atlas Search is the next step.

**24. How does erasure work if applications must still be counted?**
Files are deleted first, so an interrupted run can be repeated. Then one transaction deletes personal records and turns applications into anonymous rows. S3 versioning is off for uploads, or erased files would survive as old versions.

### AI

**25. How do you stop the model from inventing qualifications?**
The schema requires a quote for every item. `verifyEvidence` checks that the quote is in the document and that the value is too. Anything else is dropped, and the number dropped is shown.

**26. And prompt injection?**
Several layers: remove hidden characters, take out instruction-like lines, wrap the text in randomly named markers, tell the model it is data, give it no tools, and force a schema. Most important, the output cannot do anything. A person reads it.

**27. Why is there no match score?**
A number looks precise and hides its reasons, and people follow it. A count of skills found, with quotes, can be checked. It also avoids an automatic ranking of applicants.

**28. How do you deal with bias?**
Names, contacts and stated characteristics are removed first, and matching uses only job skills. That does not prove the result is fair. Wording and career paths differ between groups, so real use needs testing on outcomes.

**29. How do you handle AI failures and cost?**
A timeout, a limited number of retries with growing delays, and retries only for errors that can improve. Each call records tokens, time and result. There are daily limits. If AI is down, the comparison still works and the candidate can fill in details by hand.

**30. How would you change provider?**
Set `AI_PROVIDER`. Each provider implements one method. Prompts, validation, retries and metering are shared.

### Files and background work

**31. Why two upload paths?**
Multer is simple but holds the file in the API's memory, so it is limited to 5 MB. Larger files go to S3 with a signed URL and never touch the API. Both end in the same quarantine.

**32. With a signed URL, how do you know what was uploaded?**
You do not, until you look. The complete step checks that the object exists, compares its size and reads its real type. The scan later confirms that the hash has not changed.

**33. BullMQ and SQS behave differently. How do you handle that?**
Both deliver at least once, so jobs must be repeatable. Neither does anything clever in the shared interface. SQS cannot delay beyond 15 minutes, so reminders are found by a query every minute instead of being scheduled.

**34. What if a job always fails?**
Four attempts, then it is kept as failed or moved to the dead-letter queue, which raises an alarm. A corrupt file is a permanent error and is not retried.

### Frontend

**35. Why both Redux and TanStack Query?**
They hold different things. Query holds server data, with caching and refetching. Redux holds what only the browser knows: theme, workspace, board filters and selection. If the app had less of the second, I would drop Redux.

**36. How do optimistic updates work on the board?**
Cancel running fetches, save the current data, move the card, and send the request. On failure, put the saved data back. On success, store the new version. Then refetch either way.

**37. What did you do for accessibility?**
Labels and errors tied to inputs, visible focus, keyboard dragging and a Move menu, a table for every chart, and respect for reduced motion. Tests run axe on 19 pages in both themes. That finds only some problems, so I would still test with people who use assistive technology.

### Testing and AWS

**38. What is your testing approach?**
Unit tests for rules that are pure functions. Most effort goes into API tests against a real MongoDB, because unique indexes and transactions are the behaviour, and mocks would hide mistakes. A few browser tests cover whole journeys. They found two bugs that everything else missed.

**39. Explain the AWS design.**
CloudFront serves the app from a private bucket and passes `/api` to a load balancer, so there is one address and no CORS. The load balancer accepts only CloudFront, and only with a secret header. API and worker run on Fargate in private subnets. SQS connects them, with a dead-letter queue. GitHub deploys with OIDC, and ECS rolls back by itself if health checks fail. I validated the Terraform but have not applied it.

**40. What would you do before real use?**
Independent security and bias reviews, legal advice where the tool is used, a load test, Atlas Search, tracing across API and worker, and testing with recruiters. The list is in `SECURITY.md`.

## Scaling, if they push

- **API:** has no local state, so add tasks. Redis shares rate limits and socket events.
- **Worker:** scales on queue length. The AI provider's rate limit is likely to be the first ceiling.
- **Database:** read replicas for analytics first, then precomputed daily totals. Sharding would use `organizationId`, which is already first in every tenant index.
- **Hot spots:** one very large organization, and the public job list, which is already cached.

## Practice

1. Draw the system from memory.
2. Open `application.service.ts` and explain `transition` line by line.
3. Break something: remove `organizationId` from a query and see which test fails.
4. Add a small feature, for example a “phone screen” stage, and count the files you touched.
