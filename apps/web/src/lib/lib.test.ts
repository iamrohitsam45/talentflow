import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoToZoned, zonedToIso } from '@/components/interviews';
import { clearSelected, createStore, setFilters, setOrganization, store, toggleSelected } from '@/app/store';
import { api, ApiError, configureApi, query } from './api';
import { formatPay, timeAgo, timeZones } from './format';
import { affectedKeys } from './realtime';
import { precheck } from './upload';

afterEach(() => vi.unstubAllGlobals());
const respond = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

describe('API client', () => {
  it('sends the session token and organization, and unwraps data', async () => {
    configureApi({ getToken: async () => 'tok', onExpired: () => {} });
    store.dispatch(setOrganization('org1'));
    respond(200, { success: true, data: { id: 1 } });
    expect(await api.get('/x')).toEqual({ id: 1 });
    expect(vi.mocked(fetch).mock.calls[0]).toMatchObject([
      '/api/v1/x',
      { headers: { Authorization: 'Bearer tok', 'X-Organization-Id': 'org1' } },
    ]);
  });
  it('signs out when the session has expired', async () => {
    const onExpired = vi.fn();
    configureApi({ getToken: async () => 'old', onExpired });
    respond(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'Sign in to continue' } });
    await expect(api.get('/x')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(onExpired).toHaveBeenCalledOnce();
  });
  it('explains when the server cannot be reached or answers with something else', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError();
      }),
    );
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'OFFLINE' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 502 })),
    );
    await expect(api.get('/x')).rejects.toBeInstanceOf(ApiError);
  });
  it('leaves empty values out of queries', () =>
    expect(query({ a: '', b: null, c: ['x', 'y'], d: 0 })).toBe('?c=x%2Cy&d=0'));
});
describe('time zones', () => {
  it('converts wall-clock time exactly, including daylight saving', () => {
    expect(zonedToIso('2027-01-15T10:00', 'Asia/Kolkata')).toBe('2027-01-15T04:30:00.000Z');
    expect(zonedToIso('2027-07-15T10:00', 'America/New_York')).toBe('2027-07-15T14:00:00.000Z');
    expect(zonedToIso('2027-01-15T10:00', 'America/New_York')).toBe('2027-01-15T15:00:00.000Z');
    expect(isoToZoned('2027-01-15T04:30:00.000Z', 'Asia/Kolkata')).toBe('2027-01-15T10:00');
  });
  it('offers current zone names', () => {
    expect(timeZones()).toContain('Asia/Kolkata');
    expect(timeZones()).not.toContain('Asia/Calcutta');
  });
});
describe('formatting', () => {
  it('writes pay in the local style', () => {
    expect(formatPay({ min: 2400000, max: 3800000, currency: 'INR', period: 'year' })).toBe(
      '₹24,00,000 to ₹38,00,000 a year',
    );
    expect(formatPay(null)).toBeNull();
  });
  it('writes relative time', () => expect(timeAgo(new Date(0).toISOString(), 3 * 3600_000)).toBe('3 hours ago'));
});
describe('board state', () => {
  it('keeps the version seen when selecting, and clears on filter changes', () => {
    const s = createStore();
    s.dispatch(toggleSelected({ id: 'a', version: 3 }));
    expect(s.getState().board.selected).toEqual({ a: 3 });
    s.dispatch(setFilters({ q: 'x' }));
    expect(s.getState().board.selected).toEqual({});
    s.dispatch(toggleSelected({ id: 'a', version: 1 }));
    s.dispatch(clearSelected());
    expect(s.getState().board.selected).toEqual({});
  });
});
describe('live updates', () => {
  it('refreshes the right data', () =>
    expect(affectedKeys({ type: 'application.updated', applicationId: 'a', jobId: 'j' })).toContainEqual([
      'applications',
    ]));
});
describe('upload pre-check', () => {
  it('looks at content, not the name', async () => {
    expect(await precheck(new File(['%PDF-1.7 x'], 'a.pdf'))).toBeNull();
    expect(await precheck(new File(['MZ'], 'a.pdf'))).toMatch(/PDF or DOCX/);
    expect(await precheck(new File([], 'a.pdf'))).toMatch(/empty/);
  });
});
