import { z } from 'zod';
import type { RegisteredRoute } from './route';

const TAG_TEXT: Record<string, string> = {
  users: 'The signed-in person',
  organizations: 'Organization, members and invitations',
  candidates: 'Candidate profile and recruiter candidate search',
  jobs: 'Public listings and job management',
  applications: 'Applications and the hiring pipeline',
  resumes: 'Resume processing and corrections',
  'resume-analysis': 'Evidence-based comparison of a resume with a job',
  interviews: 'Scheduling and feedback',
  notifications: 'In-app notifications',
  analytics: 'Dashboards and exports',
  files: 'Secure uploads and downloads',
  'audit-logs': 'Append-only history',
  webhooks: 'Signed Clerk events',
  admin: 'Platform administration',
  'dev-auth': 'Local development sign-in. Not registered when AUTH_MODE=clerk',
};
const schemaOf = (s: z.ZodType) => {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  return schema;
};
const parameters = (s: z.ZodType | undefined, where: 'path' | 'query') => {
  if (!s) return [];
  const { properties = {}, required = [] } = schemaOf(s) as {
    properties?: Record<string, object>;
    required?: string[];
  };
  return Object.entries(properties).map(([name, schema]) => ({
    name,
    in: where,
    required: where === 'path' || required.includes(name),
    schema,
  }));
};

/** Build a small valid-looking body from the schema, so examples cannot drift from validation. */
export function exampleFor(node: Record<string, unknown> | undefined, name = ''): unknown {
  if (!node) return null;
  if ('const' in node) return node.const;
  if (Array.isArray(node.enum)) return node.enum[0];
  if ('default' in node && name !== 'recruiterIds') return node.default;
  const union = (node.anyOf ?? node.oneOf) as Record<string, unknown>[] | undefined;
  if (union) return exampleFor(union.find((u) => u.type !== 'null' && u.const !== '') ?? union[0], name);
  switch (node.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries((node.properties ?? {}) as Record<string, Record<string, unknown>>).map(([k, v]) => [
          k,
          exampleFor(v, k),
        ]),
      );
    case 'array':
      return [exampleFor(node.items as Record<string, unknown>, name.replace(/s$/, ''))];
    case 'integer':
    case 'number':
      return Math.max(Number(node.minimum ?? node.exclusiveMinimum ?? 0), name.includes('duration') ? 45 : 1);
    case 'boolean':
      return true;
    default:
      if (node.format === 'date-time') return '2027-01-15T10:00:00Z';
      if (node.format === 'email') return 'person@example.com';
      if (/id$/i.test(name) || String(node.pattern ?? '').includes('a-f')) return '665f1f77bcf86cd799439011';
      if (/url|website/i.test(name)) return 'https://example.com';
      if (name === 'timeZone' || name === 'defaultTimeZone') return 'Asia/Kolkata';
      if (name === 'currency') return 'INR';
      if (/skill/i.test(name)) return 'React';
      return `Example ${name || 'text'}`;
  }
}
export const exampleBody = (s: z.ZodType) => exampleFor(schemaOf(s));

export function buildOpenApi(routes: RegisteredRoute[], serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  const error = (description: string) => ({
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  });
  for (const { method, path, tag, config: c } of routes) {
    const secured = c.auth !== 'public' && c.auth !== 'optional';
    const headers = [
      ...(c.auth === 'org'
        ? [
            {
              name: 'X-Organization-Id',
              in: 'header',
              required: true,
              schema: { type: 'string' },
              description: 'Organization to act in. Membership is verified.',
            },
          ]
        : []),
      ...(c.idempotent ? [{ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' } }] : []),
    ];
    const status = String(c.status ?? 200);
    const needs = c.permission
      ? `Needs permission: ${[c.permission]
          .flat()
          .map((p) => `\`${p}\``)
          .join(' or ')}.`
      : '';
    (paths[path] ??= {})[method] = {
      tags: [tag],
      summary: c.summary,
      description: [`Access: ${c.auth}.`, needs, c.rateLimit ? `Limit: ${c.rateLimit} per minute.` : '']
        .filter(Boolean)
        .join(' '),
      operationId: `${method}_${path.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '')}`,
      security: secured ? [{ bearer: [] }] : [],
      parameters: [...parameters(c.params, 'path'), ...parameters(c.query, 'query'), ...headers],
      ...(c.upload
        ? {
            requestBody: {
              required: true,
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    required: ['file', 'kind'],
                    properties: {
                      file: { type: 'string', format: 'binary' },
                      kind: { enum: ['resume', 'supporting'] },
                    },
                  },
                },
              },
            },
          }
        : c.body
          ? {
              requestBody: {
                required: true,
                content: { 'application/json': { schema: schemaOf(c.body), example: exampleBody(c.body) } },
              },
            }
          : {}),
      responses: {
        [status]:
          status === '204'
            ? { description: 'Done' }
            : c.produces
              ? { description: 'File', content: { [c.produces]: { schema: { type: 'string', format: 'binary' } } } }
              : {
                  description: 'Success',
                  content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } },
                },
        ...(secured ? { 401: error('Not signed in or the session expired'), 403: error('Not allowed') } : {}),
        ...(c.params ? { 404: error('Not found, or it belongs to another organization') } : {}),
        ...(c.body || c.query ? { 422: error('Validation failed. `details` lists each field') } : {}),
        429: error('Rate limit reached'),
      },
    };
  }
  const tags = [...new Set(routes.map((r) => r.tag))];
  return {
    openapi: '3.1.0',
    info: {
      title: 'TalentFlow AI API',
      version: '1.0.0',
      description: 'Every response is `{ success, data, meta? }` or `{ success: false, error }`.',
    },
    servers: [{ url: `${serverUrl}/api/v1` }],
    tags: tags.map((name) => ({ name, description: TAG_TEXT[name] ?? '' })),
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Clerk session token, or a development token',
        },
      },
      schemas: {
        Success: {
          type: 'object',
          required: ['success', 'data'],
          properties: {
            success: { const: true },
            data: {},
            meta: {
              type: 'object',
              properties: {
                page: { type: 'integer' },
                pageSize: { type: 'integer' },
                total: { type: 'integer' },
                totalPages: { type: 'integer' },
              },
            },
          },
        },
        Error: {
          type: 'object',
          required: ['success', 'error'],
          properties: {
            success: { const: false },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                details: {},
                requestId: { type: 'string' },
              },
            },
          },
        },
      },
    },
  };
}
