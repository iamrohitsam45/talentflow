import { createHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ RATE_LIMIT_ENABLED: 'true' });
});
afterAll(() => h.close());

describe('HTTP surface', () => {
  it('sets security headers and restricts CORS', async () => {
    const res = await h.http.get('/health/ready').set('Origin', 'https://evil.example').expect(200);
    expect(res.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'strict-transport-security': expect.any(String),
      'content-security-policy': expect.stringContaining("frame-ancestors 'self'"),
    });
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBe(h.env.WEB_ORIGIN);
  });
  it('rate limits', async () => {
    const c = await h.signUp('Fast Clicker');
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await c.get('/users/me/export')).status);
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes.slice(5)).toEqual([429, 429]);
  });
  it('documents every route', async () => {
    const { body } = await h.http.get('/api/openapi.json').expect(200);
    const documented = Object.values(body.paths as Record<string, object>).reduce(
      (n, p) => n + Object.keys(p).length,
      0,
    );
    expect(documented).toBe(h.routes.length);
    await h.http.get('/api/docs/').expect(200);
  });
});
