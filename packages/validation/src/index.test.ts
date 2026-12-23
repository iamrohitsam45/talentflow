import { describe, expect, it } from 'vitest';
import {
  applicationListSchema,
  applySchema,
  candidateProfileSchema,
  httpUrl,
  interviewSchema,
  jobSchema,
} from './index';

const id = '665f1f77bcf86cd799439011';
describe('validation', () => {
  it('accepts only web links', () => {
    expect(httpUrl.safeParse('https://example.com/me').success).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'example.com'])
      expect(httpUrl.safeParse(bad).success).toBe(false);
  });
  it('removes repeated skills whatever their case', () => {
    const skills = candidateProfileSchema.shape.skills.parse(['React', 'react', ' REACT ', 'Node.js']);
    expect(skills).toEqual(['React', 'Node.js']);
  });
  it('requires the AI notice', () => {
    expect(applySchema.safeParse({ jobId: id, resumeId: id, aiNoticeAcknowledged: false }).success).toBe(false);
  });
  it('rejects pay and experience ranges that run backwards', () => {
    const job = {
      title: 'A',
      department: 'B',
      descriptionHtml: '<p>c</p>',
      responsibilities: [],
      requiredSkills: [],
      preferredSkills: [],
      minExperience: 5,
      maxExperience: 2,
      location: 'D',
      employmentType: 'full_time',
      workModel: 'remote',
      compensation: { min: 10, max: 5, currency: 'inr', period: 'year' },
    };
    const paths = jobSchema.safeParse(job).error!.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('compensation.max');
    expect(jobSchema.safeParse({ ...job, compensation: null }).error!.issues[0]!.path).toEqual(['maxExperience']);
  });
  it('parses list filters from a query string and bounds page size', () => {
    expect(applicationListSchema.parse({ stages: 'applied,hired', skills: 'react' })).toMatchObject({
      stages: ['applied', 'hired'],
      skills: ['react'],
      page: 1,
    });
    expect(applicationListSchema.safeParse({ stages: 'applied,bogus' }).success).toBe(false);
    expect(applicationListSchema.safeParse({ pageSize: '9999' }).success).toBe(false);
  });
  it('needs a real time zone and at least one interviewer', () => {
    const r = interviewSchema.safeParse({
      applicationId: id,
      type: 'hr',
      startsAt: '2027-01-01T10:00:00Z',
      durationMinutes: 30,
      timeZone: 'Nowhere/Land',
      interviewerIds: [],
    });
    expect(r.error!.issues.map((i) => i.path[0]).sort()).toEqual(['interviewerIds', 'timeZone']);
  });
});
