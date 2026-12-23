import type { RealtimeEvent } from '@talentflow/shared-types';

/**
 * Events carry ids only. Clients refetch through the REST API, which applies the full authorization
 * rules, so a socket can never reveal a record the user may not read.
 */
export interface RealtimePublisher {
  toUsers(userIds: string[], event: RealtimeEvent): void;
  /** Staff who can read every application in the organization. */
  toRecruiting(organizationId: string, event: RealtimeEvent): void;
}
export const userRoom = (id: string) => `user:${id}`;
export const recruitingRoom = (orgId: string) => `org:${orgId}:recruiting`;

/** Works with both a Socket.IO server and the Redis emitter used by the worker. */
interface Emitter {
  to(room: string | string[]): { emit(event: string, payload: unknown): unknown };
}
export class SocketPublisher implements RealtimePublisher {
  constructor(private readonly io: Emitter) {}
  toUsers(ids: string[], event: RealtimeEvent) {
    const rooms = [...new Set(ids)].map(userRoom);
    if (rooms.length) this.io.to(rooms).emit('event', event);
  }
  toRecruiting(orgId: string, event: RealtimeEvent) {
    this.io.to(recruitingRoom(orgId)).emit('event', event);
  }
}
export class NullPublisher implements RealtimePublisher {
  readonly events: { target: string; event: RealtimeEvent }[] = [];
  toUsers(ids: string[], event: RealtimeEvent) {
    ids.forEach((id) => this.events.push({ target: userRoom(id), event }));
  }
  toRecruiting(orgId: string, event: RealtimeEvent) {
    this.events.push({ target: recruitingRoom(orgId), event });
  }
}
