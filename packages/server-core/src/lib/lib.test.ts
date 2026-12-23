// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env';
import { csvCell, toCsv } from './csv';
import { htmlToText, sanitizeRichText } from './html';
import { buildIcs } from './ics';
import { createLogger } from './logger';

describe('csv', () => {
  it.each([
    ['=1+1', "'=1+1"],
    ['+cmd', "'+cmd"],
    ['-2+3', "'-2+3"],
    ['@SUM(A1)', "'@SUM(A1)"],
    [' =x', "' =x"],
    ['\t=x', "'\t=x"],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    [-5, '-5'],
    [null, ''],
  ])('writes %j as %j', (value, expected) => expect(csvCell(value)).toBe(expected));
  it('starts with a byte order mark and uses CRLF', () => expect(toCsv(['a'], [['é']])).toBe('\uFEFFa\r\né\r\n'));
});
describe('rich text', () => {
  it('keeps formatting and drops anything active', () => {
    const out = sanitizeRichText(
      '<h2>Hi</h2><script>x</script><a href="javascript:x" onclick="y">a</a><a href="https://e.com">b</a><iframe src="//x"></iframe>',
    );
    expect(out).toContain('<h2>Hi</h2>');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).not.toMatch(/script|onclick|iframe/);
  });
  it('turns blocks into lines', () => expect(htmlToText('<p>A &amp; B</p><ul><li>C</li></ul>')).toBe('A & B\nC'));
});
describe('calendar files', () => {
  it('escapes text, folds long lines and writes UTC', () => {
    const ics = buildIcs({
      uid: 'u',
      sequence: 2,
      start: new Date('2027-01-05T05:30:00Z'),
      end: new Date('2027-01-05T06:30:00Z'),
      summary: `Interview, round; one ${'é'.repeat(60)}`,
      organizerEmail: 'a@b.c',
    });
    expect(ics).toContain('DTSTART:20270105T053000Z');
    expect(ics).toContain('Interview\\, round\\; one');
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
});
describe('configuration', () => {
  it('names bad settings without printing their values', () => {
    try {
      loadEnv({ AUTH_MODE: 'clerk', CLERK_SECRET_KEY: 'sk_live_topsecret', QUEUE_DRIVER: 'memory' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain('CLERK_PUBLISHABLE_KEY');
      expect((e as Error).message).not.toContain('topsecret');
    }
  });
});
describe('logging', () => {
  it('redacts credentials and candidate data', () => {
    const lines: string[] = [];
    const logger = createLogger('t', 'info');
    const stream = logger[
      Object.getOwnPropertySymbols(logger).find((s) => s.description === 'pino.stream') as never
    ] as { write: (s: string) => void };
    const original = stream.write;
    stream.write = (s) => void lines.push(s);
    logger.info(
      {
        req: { headers: { authorization: 'Bearer abc' } },
        email: 'a@b.c',
        user: { phone: '123' },
        resumeText: 'secret',
      },
      'x',
    );
    stream.write = original;
    expect(lines.join('')).not.toMatch(/Bearer|a@b\.c|"123"|secret/);
  });
});
