# Security and privacy

## Threat model

| Threat                              | Protection                                                                                                                                                      | Tested                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Reading another organization's data | Membership check on each request, repositories that require an organization, a database hook that throws on unscoped queries. Other tenants' records return 404 | Yes                       |
| Claiming a higher role              | Roles come from the database. Nothing about roles is read from the request                                                                                      | Yes                       |
| Forged or replayed webhooks         | Signature over the raw body, five-minute time limit, unique event ids                                                                                           | Yes                       |
| Stolen session                      | Clerk's short-lived tokens. API responses use no cookies of their own, so cross-site request forgery does not apply                                             | Expiry                    |
| Malicious upload                    | Type checked from content, size limits, quarantine, scanning, private storage, short-lived links                                                                | Yes, with test signatures |
| Zip bomb                            | Declared size checked before opening, page and time limits                                                                                                      | Yes                       |
| Script injection                    | Job text sanitized when saved and again when shown, React escaping, Content-Security-Policy on AWS                                                              | Yes                       |
| NoSQL injection                     | Strict schemas, and keys containing `$` or `.` are refused                                                                                                      | Yes                       |
| Spreadsheet formula injection       | Cells that start a formula are written as text                                                                                                                  | Yes                       |
| Instructions hidden in a resume     | See [below](#prompt-injection)                                                                                                                                  | Yes                       |
| Invented qualifications             | Claims without a matching quote are discarded                                                                                                                   | Yes                       |
| Server-side request forgery         | The server never fetches an address that a user supplies. Links are stored and shown only                                                                       | By design                 |
| Lost updates                        | Version checks and transactions                                                                                                                                 | Yes                       |
| Abuse and cost                      | Limits for each user and endpoint, daily AI limits for each organization and candidate                                                                          | Yes                       |
| Secrets in the repository           | Pre-commit and CI scan, ignored `.env`, Secrets Manager on AWS                                                                                                  | Yes                       |

## Access

| Role               | Reads                                                                   | Decides                                             |
| ------------------ | ----------------------------------------------------------------------- | --------------------------------------------------- |
| Candidate          | Own records                                                             | Applies, withdraws, corrects                        |
| Hiring manager     | Applications for jobs or interviews they are assigned to                | Recommends. May record offers, hires and rejections |
| Recruiter          | All of the organization's applications                                  | Moves stages, schedules, records decisions          |
| Organization admin | Everything in the organization, and its audit log                       | Members, permissions, settings                      |
| Platform admin     | Accounts, totals and service health. **Not** candidates or applications | Suspends accounts, sets limits                      |

Admins can change what recruiters and hiring managers may do. Managing members, settings and the audit log cannot be given to other roles.

Removing someone takes effect on their next request and closes their live connection.

## Files

1. The content decides the type. The name and the browser's claim are not trusted.
2. New files go to `quarantine/`. Nobody can open them, including their owner.
3. The worker checks that the bytes have not changed, then scans them. Unsafe files are deleted.
4. If the scanner is down, files wait. They are never let through.
5. Links are created only after an access check, and expire after `DOWNLOAD_URL_TTL_SECONDS` (120 by default). Anyone who has a link can use it until then.

The `heuristic` scanner looks for scripts, launch actions, embedded files and macros. **It is not antivirus.** Production requires ClamAV, and even that will miss new malware.

## AI

### What it does

It lists what a resume says, suggests skills from a job description, and suggests clearer wording to candidates. It does not score, rank, recommend, reject or change a stage. The comparison with a job uses fixed rules, not AI.

### Before text is sent

The person's name, email, phone and links are removed, with any line labelled as date of birth, age, gender, marital status, nationality, religion, caste, race, disability, address or similar.

This is pattern matching. A characteristic mentioned in ordinary prose can remain, so the model is also told not to report one, and there is no field in the schema for it. Employment dates stay, and can hint at age.

### Prompt injection

No single defence is enough, so there are several:

1. Hidden and zero-width characters are removed.
2. Lines that read like instructions to a model are taken out, and the candidate is told.
3. The text sits between markers with a random name that a document cannot guess.
4. The system prompt says the document is data.
5. The model has no tools and must answer in a fixed schema.
6. Every claim must quote the document.
7. The result cannot change anything by itself. A person reads it first.

A document can still influence which of its own true statements are picked out. That is why the original file is always one click away.

### Limits

- A skill described in unusual words is reported as missing. The interface says so.
- Known variants are mostly English technical terms.
- The mock provider only understands common resume layouts, and is labelled wherever its output appears.

## Logs

Logs hold the method, path and status, never query strings, bodies or tokens. A filter also removes fields such as `email`, `phone`, `token` and `resumeText` if someone logs them by mistake. The audit log records ids, states and counts.

## People's rights

| Right                  | How                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Know                   | A notice before applying explains how AI is used, and must be acknowledged                                              |
| Access and portability | Account settings, Download my data (JSON). Internal staff notes are not included. Check whether local law requires them |
| Correct                | Profile, and everything read from a resume                                                                              |
| Erase                  | Account settings, Delete my account                                                                                     |
| Object                 | Organizations can turn off resume comparison                                                                            |

## Before real use

This has had no outside review. Before handling real applicants, at least:

**Legal**

- [ ] Employment and AI rules where you hire. For example, the EU AI Act treats recruitment tools as high risk, and New York City requires bias audits for some hiring tools
- [ ] Privacy law, such as India's DPDP Act or the GDPR: legal basis, notices, impact assessment, retention, and transfers between countries
- [ ] Agreements with Clerk, MongoDB, AWS and the AI provider, including whether they keep or train on data
- [ ] Replace the template privacy policy and terms

**Fairness**

- [ ] Test extraction and matching on varied resumes: layouts, regions, career breaks, non-native English
- [ ] Check outcomes by group, with advice on how to do that lawfully
- [ ] Offer an accessible alternative and a way to ask for human review

**Security**

- [ ] Independent penetration test, above all of tenant isolation
- [ ] Multi-factor authentication for staff, in Clerk
- [ ] AWS WAF, GuardDuty and CloudTrail
- [ ] A tested backup and restore, including how erasure applies to backups
- [ ] An incident plan and a contact for reporting problems
- [ ] Accessibility testing with people. Automated checks find only some problems

## Reporting a problem

Please report security problems privately, through GitHub's “Report a vulnerability”, not in a public issue.
