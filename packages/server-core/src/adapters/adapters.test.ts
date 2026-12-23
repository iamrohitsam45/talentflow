// @vitest-environment node
import { createServer, type AddressInfo } from 'node:net';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractedResumeSchema } from '@talentflow/validation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PermanentJobError } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { toStrictSchema } from './ai/providers';
import { roleFromClerk } from './identity';
import { startSqsConsumer, type JobHandlers } from './queue';
import { ClamAvScanner } from './scanner';
import { LocalStorage, S3Storage, contentDisposition } from './storage';

/** These check our side of each protocol against stand-ins. They do not prove that a live account works. */
describe('S3', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('signs short-lived URLs bound to type, size and file name', async () => {
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    const s3 = new S3Storage('ap-south-1', 'bucket', 120);
    const up = await s3.presignUpload('quarantine/u/1', 'application/pdf', 5000);
    const upUrl = new URL(up.url);
    expect(upUrl.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(up.url).not.toContain('checksum');
    const down = new URL(
      await s3.presignDownload('files/1', { filename: 'a.pdf', mimeType: 'application/pdf', disposition: 'inline' }),
    );
    expect(down.searchParams.get('X-Amz-Expires')).toBe('120');
    expect(down.searchParams.get('response-content-disposition')).toContain('inline; filename="a.pdf"');
  });
  it('writes safe download headers', () => {
    expect(contentDisposition('attachment', 'a"\r\nX: y.pdf')).not.toMatch(/[\r\n]|a"/);
  });
});
describe('local storage', () => {
  it('refuses paths outside its folder and tokens for another action', async () => {
    const s = new LocalStorage(await mkdtemp(path.join(tmpdir(), 'tf-')), 'a-signing-secret-123', 'http://x', 60);
    await expect(s.put('../../etc/x', Buffer.from('x'))).rejects.toThrow('Invalid storage key');
    const token = (await s.presignDownload('files/1', { filename: 'a', mimeType: 'b', disposition: 'inline' }))
      .split('/')
      .pop()!;
    expect(s.verify(token, 'get')).not.toBeNull();
    expect(s.verify(token, 'put')).toBeNull();
    expect(s.verify(token.slice(0, -2), 'get')).toBeNull();
  });
});
describe('SQS consumer', () => {
  it('deletes finished and hopeless messages, and leaves failures for redelivery', async () => {
    const queue = ['ok', 'flaky', 'hopeless'].map((id) => ({
      ReceiptHandle: id,
      Body: JSON.stringify({ name: 'file.scan', payload: { fileId: id } }),
    }));
    const deleted: string[] = [];
    const client = {
      destroy: vi.fn(),
      send: vi.fn(async (command: { input: { ReceiptHandle?: string } }) => {
        if (command.input.ReceiptHandle) return void deleted.push(command.input.ReceiptHandle);
        const next = queue.shift();
        if (!next) await new Promise((r) => setTimeout(r, 5));
        return { Messages: next ? [next] : [] };
      }),
    };
    const handlers = {
      'file.scan': async ({ fileId }: { fileId: string }) => {
        if (fileId === 'flaky') throw new Error('try later');
        if (fileId === 'hopeless') throw new PermanentJobError('corrupt');
      },
    } as unknown as JobHandlers;
    const consumer = startSqsConsumer({
      region: 'x',
      url: 'q',
      handlers,
      concurrency: 1,
      logger: createLogger('t', 'silent'),
      client: client as never,
    });
    await vi.waitFor(() => expect(deleted).toEqual(['ok', 'hopeless']));
    await consumer.close();
    expect(client.destroy).toHaveBeenCalled();
  });
});
describe('ClamAV', () => {
  const clamd = async (reply: string) => {
    const received: Buffer[] = [];
    const server = createServer({ allowHalfOpen: true }, (socket) => {
      socket.on('data', (d) => {
        received.push(d);
        if (Buffer.concat(received).subarray(-4).equals(Buffer.alloc(4))) socket.end(reply);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return {
      scanner: new ClamAvScanner('127.0.0.1', (server.address() as AddressInfo).port),
      received,
      close: () => server.close(),
    };
  };
  it('streams the whole file and reads the verdict', async () => {
    const good = await clamd('stream: OK\0');
    expect(await good.scanner.scan(Buffer.alloc(100_000, 1))).toEqual({ clean: true });
    // Command, two length-prefixed chunks, then a zero length.
    expect(Buffer.concat(good.received).length).toBe(10 + 4 + 65_536 + 4 + 34_464 + 4);
    good.close();
    const bad = await clamd('stream: Win.Test FOUND\0');
    expect(await bad.scanner.scan(Buffer.from('x'))).toEqual({ clean: false, reason: 'Malware detected: Win.Test' });
    bad.close();
  });
  it('fails closed when the scanner is unavailable or confused', async () => {
    await expect(new ClamAvScanner('127.0.0.1', 1).scan(Buffer.from('x'))).rejects.toThrow();
    const odd = await clamd('INSTREAM size limit exceeded. ERROR\0');
    await expect(odd.scanner.scan(Buffer.from('x'))).rejects.toThrow('Unexpected reply');
    odd.close();
  });
});
describe('AI schema', () => {
  it('meets structured-output rules: closed objects, every key required, no range limits', () => {
    const check = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(check);
      if (!n || typeof n !== 'object') return;
      const o = n as Record<string, unknown>;
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false);
        expect(o.required).toEqual(Object.keys(o.properties as object));
      }
      expect(o).not.toHaveProperty('maxLength');
      expect(o).not.toHaveProperty('default');
      Object.values(o).forEach(check);
    };
    check(toStrictSchema(extractedResumeSchema));
  });
});
describe('Clerk roles', () => {
  it('maps known roles and gives unknown ones the least access', () => {
    expect(['org:admin', 'org:recruiter', 'org:hiring_manager', 'org:member', 'anything'].map(roleFromClerk)).toEqual([
      'org_admin',
      'recruiter',
      'hiring_manager',
      'hiring_manager',
      'hiring_manager',
    ]);
  });
});
