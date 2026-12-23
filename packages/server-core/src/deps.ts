import type { AiProvider } from './adapters/ai/types';
import type { CacheAdapter } from './adapters/cache';
import type { EmailAdapter } from './adapters/email';
import type { IdentityProvider } from './adapters/identity';
import type { JobQueue } from './adapters/queue';
import type { RealtimePublisher } from './adapters/realtime';
import type { MalwareScanner } from './adapters/scanner';
import type { StorageAdapter } from './adapters/storage';
import type { Env } from './config/env';
import type { Logger } from './lib/logger';

/** Everything that touches the outside world. Tests swap these; services never construct them. */
export interface Deps {
  env: Env;
  logger: Logger;
  storage: StorageAdapter;
  email: EmailAdapter;
  queue: JobQueue;
  cache: CacheAdapter;
  scanner: MalwareScanner;
  ai: AiProvider;
  identity: IdentityProvider;
  realtime: RealtimePublisher;
}
