import { describe, expect, it } from 'vitest';
import {
  ADMIN_ONLY_PERMISSIONS,
  ALL_PERMISSIONS,
  DECISION_STAGES,
  STAGES,
  STAGE_TRANSITIONS,
  canTransition,
  resolvePermissions,
} from './index';

describe('stage machine', () => {
  it('never lets staff withdraw an application', () => {
    for (const s of STAGES) expect(canTransition(s, 'withdrawn')).toBe(false);
  });
  it('needs an interview before an offer, and an offer before a hire', () => {
    expect(STAGES.filter((s) => canTransition(s, 'offer_extended')).every((s) => s.endsWith('interview'))).toBe(true);
    expect(STAGES.filter((s) => canTransition(s, 'hired'))).toEqual(['offer_extended']);
  });
  it('has no moves to the same stage and none out of hired or withdrawn', () => {
    for (const s of STAGES) expect(STAGE_TRANSITIONS[s]).not.toContain(s);
    expect([...STAGE_TRANSITIONS.hired, ...STAGE_TRANSITIONS.withdrawn]).toEqual([]);
  });
  it('treats offers, hires and rejections as decisions', () => {
    expect(DECISION_STAGES).toEqual(['offer_extended', 'hired', 'rejected']);
  });
});
describe('permissions', () => {
  it('gives admins everything, whatever is configured', () => {
    expect(resolvePermissions('org_admin', { recruiter: [] }).size).toBe(ALL_PERMISSIONS.length);
  });
  it('drops admin-only permissions even if they were stored for another role', () => {
    expect([...resolvePermissions('recruiter', { recruiter: ['jobs.read', ...ADMIN_ONLY_PERMISSIONS] })]).toEqual([
      'jobs.read',
    ]);
  });
});
