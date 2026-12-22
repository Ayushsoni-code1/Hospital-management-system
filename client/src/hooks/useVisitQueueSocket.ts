import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiFetch, refreshAuthSession } from '../lib/api';
import type { VisitQueueResponse, VisitRecord } from '../types/visit';

export type SocketConnectionState = 'connecting' | 'connected' | 'disconnected';

export function sortVisitQueue(visits: VisitRecord[]): VisitRecord[] {
  return [...visits].sort((a, b) => {
    const aHas = typeof a.token === 'number';
    const bHas = typeof b.token === 'number';
    if (aHas && bHas) {
      if (a.token! !== b.token!) return a.token! - b.token!;
    } else if (aHas !== bHas) {
      return aHas ? -1 : 1;
    }
    const aTime = new Date(a.checkInAt ?? a.createdAt).getTime();
    const bTime = new Date(b.checkInAt ?? b.createdAt).getTime();
    return aTime - bTime;
  });
}

export function applyVisitUpdateToQueueData(
  current: VisitQueueResponse | undefined,
  updatedVisit: VisitRecord,
  doctorFilter: string,
): VisitQueueResponse | undefined {
  if (!current) return current;

  const matchesDoctor = doctorFilter === 'all' || updatedVisit.doctorId === doctorFilter;
  const isToday = updatedVisit.date === current.date;

  let nextVisits = current.visits;
  if (isToday) {
    const without = current.visits.filter((v) => v.id !== updatedVisit.id);
    nextVisits = matchesDoctor ? sortVisitQueue([...without, updatedVisit]) : without;
  }

  let nextFlagged = current.flaggedVisits;
  if (updatedVisit.date < current.date) {
    const withoutFlagged = current.flaggedVisits.filter((v) => v.id !== updatedVisit.id);
    nextFlagged =
      updatedVisit.needsReview && matchesDoctor
        ? [updatedVisit, ...withoutFlagged]
        : withoutFlagged;
  }

  return {
    ...current,
    visits: nextVisits,
    flaggedVisits: nextFlagged,
  };
}

export function applySnapshotToQueueData(
  snapshot: VisitQueueResponse,
  doctorFilter: string,
): VisitQueueResponse {
  if (doctorFilter === 'all') {
    return {
      ...snapshot,
      visits: sortVisitQueue(snapshot.visits),
    };
  }
  return {
    ...snapshot,
    visits: sortVisitQueue(snapshot.visits.filter((v) => v.doctorId === doctorFilter)),
    flaggedVisits: snapshot.flaggedVisits.filter((v) => v.doctorId === doctorFilter),
  };
}

export function useVisitQueueSocket(enabled: boolean): SocketConnectionState {
  const qc = useQueryClient();
  const [connectionState, setConnectionState] = useState<SocketConnectionState>('connecting');
  const hasConnectedRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    const socket: Socket = io({
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
    });

    let cancelled = false;
    let lastAuthRefreshAt = 0;
    let consecutiveConnectErrors = 0;

    socket.on('connect', () => {
      consecutiveConnectErrors = 0;
      setConnectionState('connected');
      if (hasConnectedRef.current) {
        socket.emit('queue:resync');
        void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
      }
      hasConnectedRef.current = true;
    });

    socket.on('disconnect', () => {
      setConnectionState('disconnected');
    });

    socket.on('connect_error', (err?: Error) => {
      setConnectionState('disconnected');
      if (err?.message?.includes('UNAUTHORIZED')) {
        const now = Date.now();
        if (now - lastAuthRefreshAt > 10_000) {
          lastAuthRefreshAt = now;
          void refreshAuthSession().then((ok) => {
            if (!cancelled && ok && !socket.connected) {
              socket.connect();
            }
          });
        }
        return;
      }
      consecutiveConnectErrors += 1;
      if (!hasConnectedRef.current && consecutiveConnectErrors >= 2) {
        // Serverless / static deployments do not mount Socket.IO; stop retrying and use 15s polling.
        socket.disconnect();
      }
    });

    socket.on('queue:snapshot', (snapshot: VisitQueueResponse) => {
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey] of queries) {
        const doctorFilter = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(
          queryKey,
          applySnapshotToQueueData(snapshot, doctorFilter),
        );
      }
    });

    socket.on('visit:updated', (payload: { visit: VisitRecord }) => {
      if (!payload?.visit) return;
      let needsDayRolloverRefetch = false;
      const queries = qc.getQueriesData<VisitQueueResponse>({ queryKey: ['visits', 'queue'] });
      for (const [queryKey, currentData] of queries) {
        if (currentData && payload.visit.date > currentData.date) {
          needsDayRolloverRefetch = true;
          continue;
        }
        const doctorFilter = typeof queryKey[2] === 'string' ? queryKey[2] : 'all';
        qc.setQueryData<VisitQueueResponse>(queryKey, (old) =>
          applyVisitUpdateToQueueData(old, payload.visit, doctorFilter),
        );
      }
      if (needsDayRolloverRefetch) {
        void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
      }
    });

    socket.on('queue:refresh_required', () => {
      void qc.invalidateQueries({ queryKey: ['visits', 'queue'] });
    });

    socket.on('appointment:updated', () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
    });

    socket.on('appointments:refresh_required', () => {
      void qc.invalidateQueries({ queryKey: ['appointments'] });
    });

    return () => {
      cancelled = true;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [enabled, qc]);

  return enabled ? connectionState : 'disconnected';
}

export function useVisitQueue(doctorFilter: string, enabled = true) {
  const connectionState = useVisitQueueSocket(enabled);

  const query = useQuery({
    queryKey: ['visits', 'queue', doctorFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (doctorFilter && doctorFilter !== 'all') {
        params.set('doctorId', doctorFilter);
      }
      const qs = params.toString();
      return apiFetch<VisitQueueResponse>(qs ? `/api/visits?${qs}` : '/api/visits');
    },
    enabled,
    refetchInterval: enabled && connectionState !== 'connected' ? 15_000 : false,
  });

  return {
    ...query,
    connectionState,
  };
}
