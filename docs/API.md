# API reference

> Generated from the route declarations by `npm run openapi`. Do not edit by hand.

Interactive documentation runs at `/api/docs`, and the OpenAPI 3.1 document at `/api/openapi.json`.

## Basics

- Base path: `/api/v1`
- Send the session token as `Authorization: Bearer <token>`. It is a Clerk session token, or a development token when `AUTH_MODE=dev`.
- Endpoints marked “Organization member” also need `X-Organization-Id`. Membership and role are read from the database, never from the request.
- Dates are ISO 8601 in UTC.
- Lists take `page` and `pageSize`, and return `meta`.
- Endpoints marked idempotent accept an `Idempotency-Key` header and replay the first response for 24 hours.

### Response shapes

```json
{
  "success": true,
  "data": [
    {
      "id": "665f1f77bcf86cd799439011"
    }
  ],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

```json
{
  "success": false,
  "error": {
    "code": "STALE_VERSION",
    "message": "Someone else updated this application. It is now in Under review.",
    "details": {
      "stage": "under_review",
      "version": 4
    },
    "requestId": "5b0c1c1e-6a5e-4f0e-9a43-0c3b0d8a7f10"
  }
}
```

| Status | Meaning |
| --- | --- |
| 400 | The request makes no sense, or a rule refused it |
| 401 | Not signed in, or the session expired |
| 403 | Signed in, but not allowed |
| 404 | Not found, or it belongs to another organization |
| 409 | Conflicts with the current state: duplicate, stale version, invalid stage move, double booking |
| 413 | File too large |
| 422 | Validation failed. `details` names each field |
| 429 | Rate limit |
| 503 | Took too long |

### Example

```bash
TOKEN=$(curl -s localhost:4000/api/v1/dev-auth/sign-in -H "Content-Type: application/json" \
  -d '{"email":"recruiter@demo.talentflow.example"}' | jq -r .data.token)
ORG=$(curl -s localhost:4000/api/v1/users/me -H "Authorization: Bearer $TOKEN" | jq -r ".data.organizations[0].id")
curl -s "localhost:4000/api/v1/applications?stages=applied&pageSize=5" -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"
```

## users

The signed-in person

### `GET /users/me`

Session: person, organizations, active role and permissions.

Access: Signed in; status 200.

### `GET /users/me/notification-preferences`

Read notification preferences.

Access: Signed in; status 200.

### `PUT /users/me/notification-preferences`

Replace notification preferences.

Access: Signed in; status 200.

```json
{
  "application_submitted": {
    "inApp": true,
    "email": true
  },
  "application_status_changed": {
    "inApp": true,
    "email": true
  },
  "resume_analysis_completed": {
    "inApp": true,
    "email": true
  },
  "interview_scheduled": {
    "inApp": true,
    "email": true
  },
  "interview_rescheduled": {
    "inApp": true,
    "email": true
  },
  "interview_cancelled": {
    "inApp": true,
    "email": true
  },
  "interview_reminder": {
    "inApp": true,
    "email": true
  },
  "organization_invitation": {
    "inApp": true,
    "email": true
  },
  "recruiter_assignment": {
    "inApp": true,
    "email": true
  },
  "candidate_message": {
    "inApp": true,
    "email": true
  }
}
```

### `GET /users/me/export`

Download all personal data as JSON.

Access: Signed in; 5 requests a minute; returns application/json; status 200.

### `POST /users/me/deletion`

Request account deletion after the grace period.

Access: Signed in; 5 requests a minute; status 200.

### `DELETE /users/me/deletion`

Cancel a pending deletion.

Access: Signed in; status 204.

### `GET /users/me/invitations`

Invitations addressed to me.

Access: Signed in; status 200.

### `POST /users/me/invitations/{id}/accept`

Accept an invitation (development mode; Clerk uses the email link).

Access: Signed in; status 200.

## organizations

Organization, members and invitations

### `POST /organizations`

Create an organization and become its admin.

Access: Signed in; 5 requests a minute; status 201.

```json
{
  "name": "Example name"
}
```

### `GET /organizations/current`

Read the active organization.

Access: Organization member; status 200.

### `PUT /organizations/current`

Update organization settings.

Access: Organization member; needs `org.settings`; status 200.

```json
{
  "name": "Example name",
  "website": "https://example.com",
  "about": "Example about",
  "settings": {
    "retentionDays": 30,
    "aiAnalysisEnabled": true,
    "defaultTimeZone": "Asia/Kolkata"
  }
}
```

### `PUT /organizations/current/permissions`

Configure what recruiters and hiring managers can do.

Access: Organization member; needs `org.settings`; status 200.

```json
{
  "recruiter": [
    "jobs.read"
  ],
  "hiring_manager": [
    "jobs.read"
  ]
}
```

### `GET /organizations/current/members`

List members.

Access: Organization member; status 200.

### `PATCH /organizations/current/members/{id}`

Change a member’s role.

Access: Organization member; needs `org.members`; status 204.

```json
{
  "role": "org_admin"
}
```

### `DELETE /organizations/current/members/{id}`

Remove a member.

Access: Organization member; needs `org.members`; status 204.

### `GET /organizations/current/invitations`

List invitations.

Access: Organization member; needs `org.members`; status 200.

### `POST /organizations/current/invitations`

Invite someone.

Access: Organization member; needs `org.members`; 20 requests a minute; status 201.

```json
{
  "email": "person@example.com",
  "role": "org_admin"
}
```

### `DELETE /organizations/current/invitations/{id}`

Revoke an invitation.

Access: Organization member; needs `org.members`; status 204.

## candidates

Candidate profile and recruiter candidate search

### `GET /candidates/me`

My candidate profile.

Access: Signed in; status 200.

### `PUT /candidates/me`

Update my candidate profile.

Access: Signed in; status 200.

```json
{
  "fullName": "Example fullName",
  "phone": "Example phone",
  "location": "Example location",
  "headline": "Example headline",
  "summary": "Example summary",
  "skills": [
    "React"
  ],
  "yearsExperience": 1,
  "experience": [
    {
      "title": "Example title",
      "company": "Example company",
      "startDate": "Example startDate",
      "endDate": "Example endDate",
      "description": "Example description"
    }
  ],
  "education": [
    {
      "institution": "Example institution",
      "degree": "Example degree",
      "field": "Example field",
      "endYear": "Example endYear"
    }
  ],
  "certifications": [
    {
      "name": "Example name",
      "issuer": "Example issuer"
    }
  ],
  "projects": [
    {
      "name": "Example name",
      "description": "Example description",
      "url": "https://example.com"
    }
  ],
  "portfolioUrl": "https://example.com",
  "githubUrl": "https://example.com",
  "linkedinUrl": "https://example.com",
  "availability": "immediate",
  "preferences": {
    "titles": [
      "Example title"
    ],
    "locations": [
      "Example location"
    ],
    "employmentTypes": [
      "full_time"
    ],
    "workModels": [
      "onsite"
    ]
  }
}
```

### `GET /candidates`

Search people who applied to this organization.

Access: Organization member; needs `candidates.search`; 120 requests a minute; status 200.

Query: `q`, `jobId`, `stages`, `skills`, `minYears`, `maxYears`, `availability`, `recruiterId`, `page`, `pageSize`, `sort`

### `GET /candidates/saved-searches`

My saved searches.

Access: Organization member; needs `candidates.search`; status 200.

### `POST /candidates/saved-searches`

Save a search.

Access: Organization member; needs `candidates.search`; status 201.

```json
{
  "name": "Example name",
  "filters": {
    "q": "Example q",
    "jobId": "665f1f77bcf86cd799439011",
    "stages": [
      "applied"
    ],
    "skills": [
      "React"
    ],
    "minYears": 1,
    "maxYears": 1,
    "availability": [
      "immediate"
    ],
    "recruiterId": "665f1f77bcf86cd799439011"
  }
}
```

### `DELETE /candidates/saved-searches/{id}`

Delete a saved search.

Access: Organization member; needs `candidates.search`; status 204.

## jobs

Public listings and job management

### `GET /jobs`

Search open jobs.

Access: Anyone; more detail when signed in; 120 requests a minute; status 200.

Query: `page`, `pageSize`, `q`, `location`, `maxYears`, `employmentTypes`, `workModels`, `skills`, `sort`

### `GET /jobs/saved`

My saved jobs.

Access: Signed in; status 200.

### `GET /jobs/manage`

List this organization’s jobs.

Access: Organization member; needs `jobs.read`; status 200.

Query: `page`, `pageSize`, `q`, `status`

### `POST /jobs/manage`

Create a draft job.

Access: Organization member; needs `jobs.write`; idempotent; status 201.

```json
{
  "title": "Example title",
  "department": "Example department",
  "descriptionHtml": "Example descriptionHtml",
  "responsibilities": [
    "Example responsibilitie"
  ],
  "requiredSkills": [
    "React"
  ],
  "preferredSkills": [
    "React"
  ],
  "minExperience": 1,
  "maxExperience": 1,
  "education": "Example education",
  "location": "Example location",
  "employmentType": "full_time",
  "workModel": "onsite",
  "compensation": {
    "min": 1,
    "max": 1,
    "currency": "INR",
    "period": "year"
  },
  "deadline": "2027-01-15T10:00:00Z",
  "recruiterIds": [
    "665f1f77bcf86cd799439011"
  ],
  "hiringManagerIds": []
}
```

### `GET /jobs/manage/{id}`

Read a job, including drafts.

Access: Organization member; needs `jobs.read`; status 200.

### `PUT /jobs/manage/{id}`

Update a job. Fails if `version` is out of date.

Access: Organization member; needs `jobs.write`; status 200.

```json
{
  "title": "Example title",
  "department": "Example department",
  "descriptionHtml": "Example descriptionHtml",
  "responsibilities": [
    "Example responsibilitie"
  ],
  "requiredSkills": [
    "React"
  ],
  "preferredSkills": [
    "React"
  ],
  "minExperience": 1,
  "maxExperience": 1,
  "education": "Example education",
  "location": "Example location",
  "employmentType": "full_time",
  "workModel": "onsite",
  "compensation": {
    "min": 1,
    "max": 1,
    "currency": "INR",
    "period": "year"
  },
  "deadline": "2027-01-15T10:00:00Z",
  "recruiterIds": [
    "665f1f77bcf86cd799439011"
  ],
  "hiringManagerIds": [],
  "version": 1
}
```

### `POST /jobs/manage/{id}/duplicate`

Copy a job to a new draft.

Access: Organization member; needs `jobs.write`; status 201.

### `POST /jobs/manage/{id}/status`

Publish, close or archive a job.

Access: Organization member; needs `jobs.publish`; status 200.

```json
{
  "status": "published"
}
```

### `GET /jobs/manage/{id}/criteria`

Read comparison criteria.

Access: Organization member; needs `jobs.read`; status 200.

### `PUT /jobs/manage/{id}/criteria`

Replace comparison criteria.

Access: Organization member; needs `jobs.write`; status 200.

```json
{
  "criteria": [
    {
      "skill": "React",
      "requirement": "required",
      "aliases": []
    }
  ]
}
```

### `POST /jobs/manage/{id}/criteria/suggestions`

Ask AI to propose skills from the description.

Access: Organization member; needs `jobs.write`; 10 requests a minute; status 200.

### `GET /jobs/{id}`

Read a published job.

Access: Anyone; more detail when signed in; status 200.

### `PUT /jobs/{id}/saved`

Save a job.

Access: Signed in; status 200.

### `DELETE /jobs/{id}/saved`

Remove a saved job.

Access: Signed in; status 200.

## applications

Applications and the hiring pipeline

### `POST /applications`

Apply for a job.

Access: Signed in; 20 requests a minute; idempotent; status 201.

```json
{
  "jobId": "665f1f77bcf86cd799439011",
  "resumeId": "665f1f77bcf86cd799439011",
  "supportingFileIds": [],
  "coverLetter": "Example coverLetter",
  "aiNoticeAcknowledged": true
}
```

### `GET /applications/mine`

My applications.

Access: Signed in; status 200.

### `GET /applications/mine/{id}`

One of my applications.

Access: Signed in; status 200.

### `POST /applications/mine/{id}/withdraw`

Withdraw my application.

Access: Signed in; status 200.

```json
{
  "reason": "Example reason"
}
```

### `GET /applications`

List applications I may read.

Access: Organization member; needs `applications.read_all` or `applications.read_assigned`; 240 requests a minute; status 200.

Query: `q`, `jobId`, `stages`, `skills`, `minYears`, `maxYears`, `availability`, `recruiterId`, `page`, `pageSize`, `sort`

### `POST /applications/bulk-move`

Move several applications. Hiring decisions are refused.

Access: Organization member; needs `applications.bulk`; 20 requests a minute; status 200.

```json
{
  "items": [
    {
      "id": "665f1f77bcf86cd799439011",
      "expectedVersion": 1
    }
  ],
  "stage": "applied"
}
```

### `GET /applications/{id}`

Read an application.

Access: Organization member; needs `applications.read_all` or `applications.read_assigned`; status 200.

### `GET /applications/{id}/related`

Other applications by this person here.

Access: Organization member; needs `applications.read_all` or `applications.read_assigned`; status 200.

### `POST /applications/{id}/stage`

Move to another stage. `expectedVersion` prevents silent overwrites.

Access: Organization member; needs `applications.move` or `applications.decide`; status 200.

```json
{
  "stage": "applied",
  "expectedVersion": 1,
  "reason": "Example reason",
  "confirm": false
}
```

### `PUT /applications/{id}/recruiter`

Assign a recruiter.

Access: Organization member; needs `applications.assign`; status 200.

```json
{
  "recruiterId": "665f1f77bcf86cd799439011"
}
```

### `POST /applications/{id}/notes`

Add an internal note.

Access: Organization member; needs `notes.write`; status 204.

```json
{
  "body": "Example body"
}
```

### `POST /applications/{id}/messages`

Message the candidate.

Access: Organization member; needs `communications.send`; 30 requests a minute; status 204.

```json
{
  "subject": "Example subject",
  "body": "Example body"
}
```

### `PUT /applications/{id}/recommendation`

Record a hiring recommendation.

Access: Organization member; needs `applications.decide`; status 200.

```json
{
  "value": "strong_yes",
  "rationale": "Example rationale"
}
```

## resumes

Resume processing and corrections

### `GET /resumes`

My resumes.

Access: Signed in; status 200.

### `POST /resumes`

Create a resume from an uploaded file, optionally replacing another.

Access: Signed in; 20 requests a minute; status 201.

```json
{
  "fileId": "665f1f77bcf86cd799439011",
  "label": "Example label",
  "replaceResumeId": "665f1f77bcf86cd799439011"
}
```

### `GET /resumes/{id}`

Read a resume and its extracted details.

Access: Signed in; status 200.

### `PUT /resumes/{id}/extracted`

Correct extracted details.

Access: Signed in; status 200.

```json
{
  "extracted": {
    "skills": [
      {
        "value": "Example value",
        "evidence": ""
      }
    ],
    "employment": [
      {
        "title": "Example title",
        "company": "Example company",
        "startDate": "Example startDate",
        "endDate": "Example endDate",
        "description": "Example description",
        "evidence": ""
      }
    ],
    "education": [
      {
        "institution": "Example institution",
        "degree": "Example degree",
        "field": "Example field",
        "endYear": "Example endYear",
        "evidence": ""
      }
    ],
    "certifications": [
      {
        "name": "Example name",
        "issuer": "Example issuer",
        "evidence": ""
      }
    ],
    "projects": [
      {
        "name": "Example name",
        "description": "Example description",
        "url": "https://example.com",
        "evidence": ""
      }
    ],
    "accomplishments": [
      {
        "value": "Example value",
        "evidence": ""
      }
    ],
    "statedExperienceYears": {
      "years": 1,
      "evidence": ""
    }
  },
  "applyToProfile": false
}
```

### `POST /resumes/{id}/primary`

Make this my main resume.

Access: Signed in; status 204.

### `POST /resumes/{id}/retry`

Process a failed resume again.

Access: Signed in; 10 requests a minute; status 202.

### `DELETE /resumes/{id}`

Delete a resume and its file.

Access: Signed in; status 204.

## resume-analysis

Evidence-based comparison of a resume with a job

### `GET /resume-analysis`

My private comparisons.

Access: Signed in; status 200.

### `POST /resume-analysis`

Compare my resume with a job.

Access: Signed in; 10 requests a minute; status 202.

```json
{
  "resumeId": "665f1f77bcf86cd799439011",
  "jobId": "665f1f77bcf86cd799439011"
}
```

### `GET /resume-analysis/{id}`

Read one of my comparisons.

Access: Signed in; status 200.

### `GET /resume-analysis/applications/{id}`

Comparison for an application.

Access: Organization member; needs `applications.read_all` or `applications.read_assigned`; status 200.

### `POST /resume-analysis/applications/{id}/rerun`

Run the comparison again, for example after changing criteria.

Access: Organization member; needs `notes.write`; 20 requests a minute; status 202.

### `PUT /resume-analysis/applications/{id}/override`

Record a reviewer’s own finding for a skill.

Access: Organization member; needs `notes.write`; status 200.

```json
{
  "skill": "React",
  "evidenceStatus": "supported",
  "note": "Example note"
}
```

## interviews

Scheduling and feedback

### `GET /interviews/mine`

My interviews as a candidate.

Access: Signed in; status 200.

### `GET /interviews/mine/{id}/calendar`

Calendar file for my interview.

Access: Signed in; returns text/calendar; status 200.

### `GET /interviews`

List interviews I may see.

Access: Organization member; status 200.

Query: `from`, `to`, `applicationId`

### `POST /interviews`

Schedule an interview.

Access: Organization member; needs `interviews.schedule`; 60 requests a minute; idempotent; status 201.

```json
{
  "applicationId": "665f1f77bcf86cd799439011",
  "type": "phone_screen",
  "startsAt": "2027-01-15T10:00:00Z",
  "durationMinutes": 45,
  "timeZone": "Asia/Kolkata",
  "meetingUrl": "https://example.com",
  "interviewerIds": [
    "665f1f77bcf86cd799439011"
  ],
  "notes": "Example notes"
}
```

### `PUT /interviews/{id}/schedule`

Reschedule.

Access: Organization member; needs `interviews.schedule`; status 200.

```json
{
  "startsAt": "2027-01-15T10:00:00Z",
  "durationMinutes": 45,
  "timeZone": "Asia/Kolkata",
  "meetingUrl": "https://example.com",
  "reason": "Example reason",
  "version": 1
}
```

### `POST /interviews/{id}/cancel`

Cancel.

Access: Organization member; needs `interviews.schedule`; status 200.

```json
{
  "reason": "Example reason"
}
```

### `POST /interviews/{id}/complete`

Mark as completed.

Access: Organization member; needs `interviews.schedule`; status 200.

### `GET /interviews/{id}/calendar`

Calendar file.

Access: Organization member; returns text/calendar; status 200.

### `GET /interviews/{id}/feedback`

Feedback. Hidden from interviewers until they submit their own.

Access: Organization member; status 200.

### `POST /interviews/{id}/feedback`

Submit my structured feedback.

Access: Organization member; needs `interviews.feedback`; status 204.

```json
{
  "ratings": [
    {
      "criterion": "Example criterion",
      "score": 1,
      "note": "Example note"
    }
  ],
  "strengths": "Example strengths",
  "concerns": "Example concerns",
  "recommendation": "strong_yes"
}
```

## notifications

In-app notifications

### `GET /notifications`

My notifications.

Access: Signed in; status 200.

Query: `page`, `pageSize`, `unread`

### `GET /notifications/unread-count`

Unread count.

Access: Signed in; status 200.

### `POST /notifications/read-all`

Mark all as read.

Access: Signed in; status 200.

### `POST /notifications/{id}/read`

Mark one as read.

Access: Signed in; status 204.

## analytics

Dashboards and exports

### `GET /analytics`

Dashboard metrics for a date range.

Access: Organization member; needs `analytics.read`; 60 requests a minute; status 200.

Query: `from`, `to`, `jobId`

### `GET /analytics/reports/summary.pdf`

Summary report as PDF.

Access: Organization member; needs `reports.export`; 10 requests a minute; returns application/pdf; status 200.

Query: `from`, `to`, `jobId`

### `GET /analytics/reports/{type}`

CSV export.

Access: Organization member; needs `reports.export`; 10 requests a minute; returns text/csv; status 200.

Query: `from`, `to`, `jobId`

## files

Secure uploads and downloads

### `POST /files`

Upload a small file through the API (up to 5 MB).

Access: Signed in; 20 requests a minute; status 201.

Body: `multipart/form-data` with `file` and `kind` (`resume` or `supporting`).

### `POST /files/uploads`

Start a direct-to-storage upload and get a signed URL.

Access: Signed in; 20 requests a minute; status 201.

```json
{
  "kind": "resume",
  "filename": "Example filename",
  "mimeType": "application/pdf",
  "size": 1
}
```

### `POST /files/uploads/{id}/complete`

Finish a direct upload. The content is verified here.

Access: Signed in; status 200.

### `GET /files`

My files.

Access: Signed in; status 200.

Query: `kind`

### `GET /files/{id}`

My file’s status.

Access: Signed in; status 200.

### `GET /files/{id}/url`

Short-lived link to my file.

Access: Signed in; 60 requests a minute; status 200.

Query: `disposition`

### `GET /files/{id}/staff-url`

Short-lived link to a file in an application I may read.

Access: Organization member; needs `applications.read_all` or `applications.read_assigned`; 60 requests a minute; status 200.

Query: `disposition`

### `DELETE /files/{id}`

Delete my file.

Access: Signed in; status 204.

### `PUT /files/local/{token}`

Development stand-in for a presigned S3 PUT.

Access: Anyone; status 204.

### `GET /files/local/{token}`

Development stand-in for a presigned S3 GET.

Access: Anyone; returns application/octet-stream; status 200.

## audit-logs

Append-only history

### `GET /audit-logs`

Organization audit log.

Access: Organization member; needs `org.audit`; status 200.

Query: `page`, `pageSize`, `action`

## webhooks

Signed Clerk events

### `POST /webhooks/clerk`

Signed events from Clerk. Verified, replay-protected and processed once.

Access: Anyone; 600 requests a minute; status 200.

## admin

Platform administration

### `GET /admin/overview`

Platform totals and AI usage.

Access: Platform admin; status 200.

### `GET /admin/health`

Live service health.

Access: Platform admin; status 200.

### `GET /admin/organizations`

List organizations.

Access: Platform admin; status 200.

Query: `page`, `pageSize`, `q`

### `PATCH /admin/organizations/{id}`

Suspend or restore an organization.

Access: Platform admin; status 204.

```json
{
  "status": "active",
  "reason": "Example reason"
}
```

### `GET /admin/users`

List users.

Access: Platform admin; status 200.

Query: `page`, `pageSize`, `q`

### `PATCH /admin/users/{id}`

Suspend or restore a user.

Access: Platform admin; status 204.

```json
{
  "status": "active",
  "reason": "Example reason"
}
```

### `GET /admin/settings`

Platform settings.

Access: Platform admin; status 200.

### `PUT /admin/settings`

Update platform settings.

Access: Platform admin; status 200.

```json
{
  "aiEnabled": true,
  "aiDailyLimitPerOrg": 1,
  "aiDailyLimitPerCandidate": 1,
  "maxUploadMb": 1,
  "orgCreationEnabled": true
}
```

### `GET /admin/audit-logs`

Platform-level audit events.

Access: Platform admin; status 200.

Query: `page`, `pageSize`, `action`

## dev-auth

Local development sign-in. Not registered when AUTH_MODE=clerk

### `GET /dev-auth/users`

Demo accounts.

Access: Anyone; status 200.

### `POST /dev-auth/sign-in`

Sign in locally.

Access: Anyone; 60 requests a minute; status 200.

```json
{
  "email": "person@example.com"
}
```

### `POST /dev-auth/sign-up`

Create a local account.

Access: Anyone; 30 requests a minute; status 201.

```json
{
  "email": "person@example.com",
  "name": "Example name"
}
```
