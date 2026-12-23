import { connect } from 'node:net';
import type { Env } from '../../config/env';

export interface ScanResult {
  clean: boolean;
  reason?: string;
}
export interface MalwareScanner {
  readonly name: string;
  scan(file: Buffer): Promise<ScanResult>;
}

const EICAR = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';

/**
 * Structural checks for active content a resume never needs. This is not antivirus: it runs in
 * front of ClamAV in production and on its own only in development and tests.
 */
export class HeuristicScanner implements MalwareScanner {
  readonly name: string = 'heuristic';
  async scan(file: Buffer): Promise<ScanResult> {
    const raw = file.toString('latin1');
    if (raw.includes(EICAR)) return { clean: false, reason: 'Matches the EICAR antivirus test signature' };
    if (raw.startsWith('%PDF')) {
      // Compressed streams are skipped so random bytes cannot look like a /JS key.
      const objects = raw.replace(/stream\r?\n[\s\S]*?endstream/g, '');
      if (/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia)\b/.test(objects))
        return { clean: false, reason: 'PDF contains scripts, launch actions or embedded files' };
    } else if (/vbaProject\.bin|word\/embeddings\/oleObject/i.test(raw)) {
      return { clean: false, reason: 'Document contains macros or embedded objects' };
    }
    return { clean: true };
  }
}

/** Streams the file to clamd with the INSTREAM protocol. Any error fails closed: the file stays quarantined. */
export class ClamAvScanner extends HeuristicScanner {
  override readonly name = 'clamav';
  constructor(
    private readonly host: string,
    private readonly port: number,
  ) {
    super();
  }
  override async scan(file: Buffer): Promise<ScanResult> {
    const structural = await super.scan(file);
    if (!structural.clean) return structural;
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(this.port, this.host);
      const chunks: Buffer[] = [];
      socket.setTimeout(60_000, () => socket.destroy(new Error('clamd timed out')));
      socket.on('error', reject);
      socket.on('data', (d) => chunks.push(d));
      socket.on('end', () => resolve(Buffer.concat(chunks).toString()));
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < file.length; i += 65_536) {
          const chunk = file.subarray(i, i + 65_536);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
    if (/\bOK\b/.test(reply)) return { clean: true };
    const found = /stream: (.+) FOUND/.exec(reply);
    if (found) return { clean: false, reason: `Malware detected: ${found[1]}` };
    throw new Error('Unexpected reply from clamd');
  }
}
export const createScanner = (env: Env): MalwareScanner =>
  env.SCANNER_DRIVER === 'clamav' ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT) : new HeuristicScanner();
