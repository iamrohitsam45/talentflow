import type { Deps, Services } from '@talentflow/server-core';
import type { Redis } from 'ioredis';
import type { Middleware } from './middleware';

export interface AppContext {
  deps: Deps;
  services: Services;
  redis: Redis | null;
  middleware: Middleware;
  /** Drop a user's sockets so they reconnect with fresh permissions. */
  disconnectUser: (userId: string) => void;
}
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
      actor?: import('@talentflow/server-core').Actor;
      orgActor?: import('@talentflow/server-core').OrgActor;
    }
  }
}
