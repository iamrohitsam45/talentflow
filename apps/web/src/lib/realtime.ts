import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeEvent } from '@talentflow/shared-types';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useAppSelector } from '@/app/store';
import { useAuth } from './auth';

/** Which cached queries an event makes stale. Events carry ids only; data is refetched with full checks. */
export const affectedKeys = (e: RealtimeEvent): string[][] =>
  ({
    notification: [['notifications']],
    'application.updated': [['applications'], ['application'], ['my-applications'], ['application-analysis']],
    'resume.updated': [['resumes']],
    'file.updated': [['files'], ['resumes']],
    'analysis.updated': [['analyses']],
    'interview.updated': [['interviews'], ['my-interviews']],
  })[e.type];

export function useRealtime() {
  const { status, getToken } = useAuth();
  const organizationId = useAppSelector((s) => s.ui.organizationId);
  const client = useQueryClient();
  useEffect(() => {
    if (status !== 'signed-in') return;
    const socket = io({
      // Called on every attempt, so a reconnect always presents a fresh token.
      auth: (cb) => void getToken().then((token) => cb({ token, organizationId })),
      transports: ['websocket', 'polling'],
    });
    socket.on('event', (e: RealtimeEvent) => {
      for (const queryKey of affectedKeys(e)) void client.invalidateQueries({ queryKey });
    });
    let seen = false;
    socket.on('connect', () => {
      // Anything missed while offline is fetched now.
      if (seen) void client.invalidateQueries();
      seen = true;
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') setTimeout(() => socket.connect(), 1000);
    });
    return () => void socket.disconnect();
  }, [status, organizationId, getToken, client]);
}
