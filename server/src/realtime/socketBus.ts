import type { Server } from 'socket.io';
import type { SerializedVisit } from '../services/visit.service.js';

let ioInstance: Server | null = null;

export const CLINIC_ALL_ROOM = 'clinic:all';

export function doctorRoom(doctorId: string): string {
  return `doctor:${doctorId}`;
}

export function setSocketServer(io: Server | null): void {
  ioInstance = io;
}

export function getSocketServer(): Server | null {
  return ioInstance;
}

export function emitVisitUpdated(visit: SerializedVisit): void {
  if (!ioInstance) return;
  ioInstance.to(CLINIC_ALL_ROOM).to(doctorRoom(visit.doctorId)).emit('visit:updated', { visit });
}

export function emitClinicSnapshotRefresh(date: string, doctorId?: string): void {
  if (!ioInstance) return;
  if (doctorId) {
    ioInstance
      .to(CLINIC_ALL_ROOM)
      .to(doctorRoom(doctorId))
      .emit('queue:refresh_required', { date });
    return;
  }
  ioInstance.emit('queue:refresh_required', { date });
}
