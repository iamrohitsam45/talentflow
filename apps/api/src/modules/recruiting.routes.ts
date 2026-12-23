import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { BadRequestError, LocalStorage, contentDisposition } from '@talentflow/server-core';
import {
  analysisOverrideSchema,
  analyticsQuerySchema,
  applicationListSchema,
  applySchema,
  assignRecruiterSchema,
  bulkMoveSchema,
  cancelInterviewSchema,
  correctResumeSchema,
  createAnalysisSchema,
  createResumeSchema,
  feedbackSchema,
  fileIntentSchema,
  fileUrlQuery,
  idParams,
  interviewListSchema,
  interviewSchema,
  jobCriteriaSchema,
  jobSchema,
  jobSearchSchema,
  jobStatusSchema,
  jobUpdateSchema,
  messageSchema,
  moveStageSchema,
  noteSchema,
  orgJobListSchema,
  recommendationSchema,
  reportParams,
  rescheduleSchema,
  uploadKindSchema,
  withdrawSchema,
} from '@talentflow/validation';
import type { AppContext } from '../context';
import { paged, type RouteBuilder } from '../http/route';

export function jobRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/jobs',
    summary: 'Search open jobs',
    auth: 'optional',
    query: jobSearchSchema,
    rateLimit: 120,
    handler: async ({ actor, query }) => paged(await s.jobs.search(query, actor?.userId)),
  })
    .add({
      method: 'get',
      path: '/jobs/saved',
      summary: 'My saved jobs',
      auth: 'user',
      handler: ({ actor }) => s.jobs.listSaved(actor),
    })
    .add({
      method: 'get',
      path: '/jobs/manage',
      summary: 'List this organization’s jobs',
      auth: 'org',
      permission: 'jobs.read',
      query: orgJobListSchema,
      handler: async ({ actor, query }) => paged(await s.jobs.list(actor, query)),
    })
    .add({
      method: 'post',
      path: '/jobs/manage',
      summary: 'Create a draft job',
      auth: 'org',
      permission: 'jobs.write',
      body: jobSchema,
      status: 201,
      idempotent: true,
      handler: ({ actor, body }) => s.jobs.create(actor, body),
    })
    .add({
      method: 'get',
      path: '/jobs/manage/{id}',
      summary: 'Read a job, including drafts',
      auth: 'org',
      permission: 'jobs.read',
      params: idParams,
      handler: ({ actor, params }) => s.jobs.get(actor, params.id),
    })
    .add({
      method: 'put',
      path: '/jobs/manage/{id}',
      summary: 'Update a job. Fails if `version` is out of date',
      auth: 'org',
      permission: 'jobs.write',
      params: idParams,
      body: jobUpdateSchema,
      handler: ({ actor, params, body }) => s.jobs.update(actor, params.id, body),
    })
    .add({
      method: 'post',
      path: '/jobs/manage/{id}/duplicate',
      summary: 'Copy a job to a new draft',
      auth: 'org',
      permission: 'jobs.write',
      params: idParams,
      status: 201,
      handler: ({ actor, params }) => s.jobs.duplicate(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/jobs/manage/{id}/status',
      summary: 'Publish, close or archive a job',
      auth: 'org',
      permission: 'jobs.publish',
      params: idParams,
      body: jobStatusSchema,
      handler: ({ actor, params, body }) => s.jobs.setStatus(actor, params.id, body.status),
    })
    .add({
      method: 'get',
      path: '/jobs/manage/{id}/criteria',
      summary: 'Read comparison criteria',
      auth: 'org',
      permission: 'jobs.read',
      params: idParams,
      handler: ({ actor, params }) => s.jobs.getCriteria(actor, params.id),
    })
    .add({
      method: 'put',
      path: '/jobs/manage/{id}/criteria',
      summary: 'Replace comparison criteria',
      auth: 'org',
      permission: 'jobs.write',
      params: idParams,
      body: jobCriteriaSchema,
      handler: ({ actor, params, body }) => s.jobs.setCriteria(actor, params.id, body.criteria),
    })
    .add({
      method: 'post',
      path: '/jobs/manage/{id}/criteria/suggestions',
      summary: 'Ask AI to propose skills from the description',
      auth: 'org',
      permission: 'jobs.write',
      params: idParams,
      rateLimit: 10,
      handler: ({ actor, params }) => s.jobs.suggestCriteria(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/jobs/{id}',
      summary: 'Read a published job',
      auth: 'optional',
      params: idParams,
      handler: ({ actor, params }) => s.jobs.getPublic(params.id, actor?.userId),
    })
    .add({
      method: 'put',
      path: '/jobs/{id}/saved',
      summary: 'Save a job',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.jobs.setSaved(actor, params.id, true),
    })
    .add({
      method: 'delete',
      path: '/jobs/{id}/saved',
      summary: 'Remove a saved job',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.jobs.setSaved(actor, params.id, false),
    });
}

export function applicationRoutes(r: RouteBuilder, { services: s }: AppContext) {
  const read = ['applications.read_all', 'applications.read_assigned'] as const;
  r.add({
    method: 'post',
    path: '/applications',
    summary: 'Apply for a job',
    auth: 'user',
    body: applySchema,
    status: 201,
    rateLimit: 20,
    idempotent: true,
    handler: ({ actor, body }) => s.applications.apply(actor, body),
  })
    .add({
      method: 'get',
      path: '/applications/mine',
      summary: 'My applications',
      auth: 'user',
      handler: ({ actor }) => s.applications.listOwn(actor),
    })
    .add({
      method: 'get',
      path: '/applications/mine/{id}',
      summary: 'One of my applications',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.applications.getOwn(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/applications/mine/{id}/withdraw',
      summary: 'Withdraw my application',
      auth: 'user',
      params: idParams,
      body: withdrawSchema,
      handler: ({ actor, params, body }) => s.applications.withdraw(actor, params.id, body.reason),
    })
    .add({
      method: 'get',
      path: '/applications',
      summary: 'List applications I may read',
      auth: 'org',
      permission: [...read],
      query: applicationListSchema,
      rateLimit: 240,
      handler: async ({ actor, query }) => paged(await s.applications.list(actor, query)),
    })
    .add({
      method: 'post',
      path: '/applications/bulk-move',
      summary: 'Move several applications. Hiring decisions are refused',
      auth: 'org',
      permission: 'applications.bulk',
      body: bulkMoveSchema,
      rateLimit: 20,
      handler: ({ actor, body }) => s.applications.bulkMove(actor, body.items, body.stage),
    })
    .add({
      method: 'get',
      path: '/applications/{id}',
      summary: 'Read an application',
      auth: 'org',
      permission: [...read],
      params: idParams,
      handler: ({ actor, params }) => s.applications.get(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/applications/{id}/related',
      summary: 'Other applications by this person here',
      auth: 'org',
      permission: [...read],
      params: idParams,
      handler: ({ actor, params }) => s.applications.related(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/applications/{id}/stage',
      summary: 'Move to another stage. `expectedVersion` prevents silent overwrites',
      auth: 'org',
      permission: ['applications.move', 'applications.decide'],
      params: idParams,
      body: moveStageSchema,
      handler: ({ actor, params, body }) => s.applications.move(actor, params.id, body),
    })
    .add({
      method: 'put',
      path: '/applications/{id}/recruiter',
      summary: 'Assign a recruiter',
      auth: 'org',
      permission: 'applications.assign',
      params: idParams,
      body: assignRecruiterSchema,
      handler: ({ actor, params, body }) => s.applications.assign(actor, params.id, body.recruiterId),
    })
    .add({
      method: 'post',
      path: '/applications/{id}/notes',
      summary: 'Add an internal note',
      auth: 'org',
      permission: 'notes.write',
      params: idParams,
      body: noteSchema,
      status: 204,
      handler: ({ actor, params, body }) => s.applications.addNote(actor, params.id, body.body),
    })
    .add({
      method: 'post',
      path: '/applications/{id}/messages',
      summary: 'Message the candidate',
      auth: 'org',
      permission: 'communications.send',
      params: idParams,
      body: messageSchema,
      status: 204,
      rateLimit: 30,
      handler: ({ actor, params, body }) => s.applications.sendMessage(actor, params.id, body),
    })
    .add({
      method: 'put',
      path: '/applications/{id}/recommendation',
      summary: 'Record a hiring recommendation',
      auth: 'org',
      permission: 'applications.decide',
      params: idParams,
      body: recommendationSchema,
      handler: ({ actor, params, body }) => s.applications.recommend(actor, params.id, body),
    });
}

export function fileRoutes(r: RouteBuilder, { services: s, deps }: AppContext) {
  const upload = multer({
    storage: multer.memoryStorage(),
    // Without this, names such as résumé.pdf arrive garbled.
    defParamCharset: 'utf8',
    limits: { fileSize: deps.env.MULTER_MAX_MB * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
  });
  r.add({
    method: 'post',
    path: '/files',
    summary: `Upload a small file through the API (up to ${deps.env.MULTER_MAX_MB} MB)`,
    auth: 'user',
    status: 201,
    rateLimit: 20,
    upload: true,
    before: [upload.single('file')],
    body: uploadKindSchema,
    handler: ({ actor, body, req }) => {
      if (!req.file) throw new BadRequestError('Choose a file to upload');
      return s.files.uploadDirect(actor, body.kind, req.file);
    },
  })
    .add({
      method: 'post',
      path: '/files/uploads',
      summary: 'Start a direct-to-storage upload and get a signed URL',
      auth: 'user',
      body: fileIntentSchema,
      status: 201,
      rateLimit: 20,
      handler: ({ actor, body }) => s.files.createIntent(actor, body),
    })
    .add({
      method: 'post',
      path: '/files/uploads/{id}/complete',
      summary: 'Finish a direct upload. The content is verified here',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.files.completeUpload(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/files',
      summary: 'My files',
      auth: 'user',
      query: z.object({ kind: z.enum(['resume', 'supporting']).optional() }),
      handler: ({ actor, query }) => s.files.list(actor, query.kind),
    })
    .add({
      method: 'get',
      path: '/files/{id}',
      summary: 'My file’s status',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.files.get(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/files/{id}/url',
      summary: 'Short-lived link to my file',
      auth: 'user',
      params: idParams,
      query: fileUrlQuery,
      rateLimit: 60,
      handler: ({ actor, params, query }) => s.files.ownerUrl(actor, params.id, query.disposition),
    })
    .add({
      method: 'get',
      path: '/files/{id}/staff-url',
      summary: 'Short-lived link to a file in an application I may read',
      auth: 'org',
      permission: ['applications.read_all', 'applications.read_assigned'],
      params: idParams,
      query: fileUrlQuery,
      rateLimit: 60,
      handler: ({ actor, params, query }) => s.files.staffUrl(actor, params.id, query.disposition),
    })
    .add({
      method: 'delete',
      path: '/files/{id}',
      summary: 'Delete my file',
      auth: 'user',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.files.delete(actor, params.id),
    });

  if (deps.storage instanceof LocalStorage) {
    const local = deps.storage;
    const token = z.object({ token: z.string().max(4000) });
    r.add({
      method: 'put',
      path: '/files/local/{token}',
      summary: 'Development stand-in for a presigned S3 PUT',
      auth: 'public',
      params: token,
      status: 204,
      before: [express.raw({ type: () => true, limit: '50mb' })],
      handler: async ({ params, req }) => {
        const t = local.verify(params.token, 'put');
        const body = req.body as Buffer;
        if (t?.op !== 'put' || !Buffer.isBuffer(body) || body.length !== t.size)
          throw new BadRequestError('This upload link is not valid');
        await local.put(t.key, body);
      },
    }).add({
      method: 'get',
      path: '/files/local/{token}',
      summary: 'Development stand-in for a presigned S3 GET',
      auth: 'public',
      params: token,
      produces: 'application/octet-stream',
      handler: async ({ params, res }) => {
        const t = local.verify(params.token, 'get');
        if (t?.op !== 'get') throw new BadRequestError('This link has expired');
        const body = await local.get(t.key);
        res.setHeader('Content-Disposition', contentDisposition(t.disposition, t.filename));
        res.setHeader('Cache-Control', 'private, no-store');
        res.type(t.mimeType).send(body);
      },
    });
  }
}

export function resumeRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/resumes',
    summary: 'My resumes',
    auth: 'user',
    handler: ({ actor }) => s.resumes.list(actor),
  })
    .add({
      method: 'post',
      path: '/resumes',
      summary: 'Create a resume from an uploaded file, optionally replacing another',
      auth: 'user',
      body: createResumeSchema,
      status: 201,
      rateLimit: 20,
      handler: ({ actor, body }) => s.resumes.create(actor, body),
    })
    .add({
      method: 'get',
      path: '/resumes/{id}',
      summary: 'Read a resume and its extracted details',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.resumes.get(actor, params.id),
    })
    .add({
      method: 'put',
      path: '/resumes/{id}/extracted',
      summary: 'Correct extracted details',
      auth: 'user',
      params: idParams,
      body: correctResumeSchema,
      handler: ({ actor, params, body }) => s.resumes.correct(actor, params.id, body as never),
    })
    .add({
      method: 'post',
      path: '/resumes/{id}/primary',
      summary: 'Make this my main resume',
      auth: 'user',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.resumes.setPrimary(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/resumes/{id}/retry',
      summary: 'Process a failed resume again',
      auth: 'user',
      params: idParams,
      status: 202,
      rateLimit: 10,
      handler: ({ actor, params }) => s.resumes.retry(actor, params.id),
    })
    .add({
      method: 'delete',
      path: '/resumes/{id}',
      summary: 'Delete a resume and its file',
      auth: 'user',
      params: idParams,
      status: 204,
      handler: ({ actor, params }) => s.resumes.delete(actor, params.id),
    });
}

export function analysisRoutes(r: RouteBuilder, { services: s }: AppContext) {
  const read = ['applications.read_all', 'applications.read_assigned'] as const;
  r.add({
    method: 'get',
    path: '/resume-analysis',
    summary: 'My private comparisons',
    auth: 'user',
    handler: ({ actor }) => s.analysis.listPrivate(actor),
  })
    .add({
      method: 'post',
      path: '/resume-analysis',
      summary: 'Compare my resume with a job',
      auth: 'user',
      body: createAnalysisSchema,
      status: 202,
      rateLimit: 10,
      handler: ({ actor, body }) => s.analysis.createPrivate(actor, body),
    })
    .add({
      method: 'get',
      path: '/resume-analysis/{id}',
      summary: 'Read one of my comparisons',
      auth: 'user',
      params: idParams,
      handler: ({ actor, params }) => s.analysis.getPrivate(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/resume-analysis/applications/{id}',
      summary: 'Comparison for an application',
      auth: 'org',
      permission: [...read],
      params: idParams,
      handler: ({ actor, params }) => s.analysis.getForApplication(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/resume-analysis/applications/{id}/rerun',
      summary: 'Run the comparison again, for example after changing criteria',
      auth: 'org',
      permission: 'notes.write',
      params: idParams,
      status: 202,
      rateLimit: 20,
      handler: ({ actor, params }) => s.analysis.rerun(actor, params.id),
    })
    .add({
      method: 'put',
      path: '/resume-analysis/applications/{id}/override',
      summary: 'Record a reviewer’s own finding for a skill',
      auth: 'org',
      permission: 'notes.write',
      params: idParams,
      body: analysisOverrideSchema,
      handler: ({ actor, params, body }) => s.analysis.override(actor, params.id, body),
    });
}

export function interviewRoutes(r: RouteBuilder, { services: s }: AppContext) {
  const send = (
    res: { setHeader(k: string, v: string): unknown; type(t: string): { send(b: unknown): unknown } },
    type: string,
    f: { filename: string; content: string | Buffer },
  ) => {
    res.setHeader('Content-Disposition', contentDisposition('attachment', f.filename));
    res.type(type).send(f.content);
  };
  r.add({
    method: 'get',
    path: '/interviews/mine',
    summary: 'My interviews as a candidate',
    auth: 'user',
    handler: ({ actor }) => s.interviews.listOwn(actor),
  })
    .add({
      method: 'get',
      path: '/interviews/mine/{id}/calendar',
      summary: 'Calendar file for my interview',
      auth: 'user',
      params: idParams,
      produces: 'text/calendar',
      handler: async ({ actor, params, res }) => {
        send(res, 'text/calendar', await s.interviews.calendarFile({ candidate: actor }, params.id));
      },
    })
    .add({
      method: 'get',
      path: '/interviews',
      summary: 'List interviews I may see',
      auth: 'org',
      query: interviewListSchema,
      handler: ({ actor, query }) => s.interviews.list(actor, query),
    })
    .add({
      method: 'post',
      path: '/interviews',
      summary: 'Schedule an interview',
      auth: 'org',
      permission: 'interviews.schedule',
      body: interviewSchema,
      status: 201,
      idempotent: true,
      rateLimit: 60,
      handler: ({ actor, body }) => s.interviews.schedule(actor, body),
    })
    .add({
      method: 'put',
      path: '/interviews/{id}/schedule',
      summary: 'Reschedule',
      auth: 'org',
      permission: 'interviews.schedule',
      params: idParams,
      body: rescheduleSchema,
      handler: ({ actor, params, body }) => s.interviews.reschedule(actor, params.id, body),
    })
    .add({
      method: 'post',
      path: '/interviews/{id}/cancel',
      summary: 'Cancel',
      auth: 'org',
      permission: 'interviews.schedule',
      params: idParams,
      body: cancelInterviewSchema,
      handler: ({ actor, params, body }) => s.interviews.cancel(actor, params.id, body.reason),
    })
    .add({
      method: 'post',
      path: '/interviews/{id}/complete',
      summary: 'Mark as completed',
      auth: 'org',
      permission: 'interviews.schedule',
      params: idParams,
      handler: ({ actor, params }) => s.interviews.complete(actor, params.id),
    })
    .add({
      method: 'get',
      path: '/interviews/{id}/calendar',
      summary: 'Calendar file',
      auth: 'org',
      params: idParams,
      produces: 'text/calendar',
      handler: async ({ actor, params, res }) => {
        send(res, 'text/calendar', await s.interviews.calendarFile({ staff: actor }, params.id));
      },
    })
    .add({
      method: 'get',
      path: '/interviews/{id}/feedback',
      summary: 'Feedback. Hidden from interviewers until they submit their own',
      auth: 'org',
      params: idParams,
      handler: ({ actor, params }) => s.interviews.listFeedback(actor, params.id),
    })
    .add({
      method: 'post',
      path: '/interviews/{id}/feedback',
      summary: 'Submit my structured feedback',
      auth: 'org',
      permission: 'interviews.feedback',
      params: idParams,
      body: feedbackSchema,
      status: 204,
      handler: ({ actor, params, body }) => s.interviews.submitFeedback(actor, params.id, body),
    });
}

export function analyticsRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'get',
    path: '/analytics',
    summary: 'Dashboard metrics for a date range',
    auth: 'org',
    permission: 'analytics.read',
    query: analyticsQuerySchema,
    rateLimit: 60,
    handler: ({ actor, query }) => s.analytics.overview(actor, query),
  })
    .add({
      method: 'get',
      path: '/analytics/reports/summary.pdf',
      summary: 'Summary report as PDF',
      auth: 'org',
      permission: 'reports.export',
      query: analyticsQuerySchema,
      rateLimit: 10,
      produces: 'application/pdf',
      handler: async ({ actor, query, res }) => {
        const f = await s.analytics.exportPdf(actor, query);
        res.setHeader('Content-Disposition', contentDisposition('attachment', f.filename));
        res.type('application/pdf').send(f.content);
      },
    })
    .add({
      method: 'get',
      path: '/analytics/reports/{type}',
      summary: 'CSV export',
      auth: 'org',
      permission: 'reports.export',
      params: reportParams,
      query: analyticsQuerySchema,
      rateLimit: 10,
      produces: 'text/csv',
      handler: async ({ actor, params, query, res }) => {
        const f = await s.analytics.exportCsv(actor, params.type, query);
        res.setHeader('Content-Disposition', contentDisposition('attachment', f.filename));
        res.type('text/csv').send(f.content);
      },
    });
}

export function webhookRoutes(r: RouteBuilder, { services: s }: AppContext) {
  r.add({
    method: 'post',
    path: '/webhooks/clerk',
    summary: 'Signed events from Clerk. Verified, replay-protected and processed once',
    auth: 'public',
    rateLimit: 600,
    handler: ({ req }) => {
      const headers = Object.fromEntries(
        ['svix-id', 'svix-timestamp', 'svix-signature'].map((h) => [h, String(req.headers[h] ?? '')]),
      );
      return s.webhooks.handleClerk(
        { ...headers, 'content-type': 'application/json' },
        Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '',
      );
    },
  });
}
