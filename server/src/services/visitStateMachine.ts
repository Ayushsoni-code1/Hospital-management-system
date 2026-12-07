import { hasAnyRole, type Role } from '../config/roles.js';
import type { VisitStatus } from '../models/Visit.js';
import { BadRequestError, ConflictError, ForbiddenError } from '../utils/errors.js';

export const ALLOWED_TRANSITIONS: Record<VisitStatus, readonly VisitStatus[]> = {
  Expected: ['Arrived', 'Cancelled', 'No-show'],
  Arrived: ['Waiting', 'In Consultation', 'On Hold', 'Cancelled'],
  Waiting: ['In Consultation', 'On Hold', 'Cancelled'],
  'On Hold': ['Waiting', 'Cancelled'],
  'In Consultation': ['Completed', 'On Hold'],
  Completed: [],
  Cancelled: [],
  'No-show': [],
};

export const TERMINAL_VISIT_STATUSES: ReadonlySet<VisitStatus> = new Set([
  'Completed',
  'Cancelled',
  'No-show',
]);

export const WAITING_TIMER_STATUSES: ReadonlySet<VisitStatus> = new Set(['Arrived', 'Waiting']);

const TRANSITION_ALLOWED_ROLES: Partial<
  Record<VisitStatus, Partial<Record<VisitStatus, readonly Role[]>>>
> = {
  Expected: {
    Arrived: ['receptionist', 'admin'],
    Cancelled: ['receptionist', 'admin'],
    'No-show': ['receptionist', 'admin'],
  },
  Arrived: {
    Waiting: ['receptionist', 'admin'],
    // Restricted to Doctor / Admin-Doctor
    'In Consultation': ['doctor'],
    'On Hold': ['receptionist', 'doctor', 'admin'],
    Cancelled: ['receptionist', 'admin'],
  },
  Waiting: {
    'In Consultation': ['doctor'],
    'On Hold': ['receptionist', 'doctor', 'admin'],
    Cancelled: ['receptionist', 'admin'],
  },
  'On Hold': {
    Waiting: ['receptionist', 'doctor', 'admin'],
    Cancelled: ['receptionist', 'admin'],
  },
  'In Consultation': {
    Completed: ['doctor'],
    'On Hold': ['doctor'],
  },
};

export function isValidVisitTransition(from: VisitStatus, to: VisitStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function canRolePerformVisitTransition(
  roles: readonly Role[],
  from: VisitStatus,
  to: VisitStatus,
): boolean {
  const allowedRoles = TRANSITION_ALLOWED_ROLES[from]?.[to];
  if (!allowedRoles) {
    return false;
  }
  return hasAnyRole(roles, allowedRoles);
}

export function assertVisitTransition(input: {
  from: VisitStatus;
  to: VisitStatus;
  actorRoles: readonly Role[];
  reason?: string;
}): void {
  const { from, to, actorRoles, reason } = input;

  if (from === to) {
    throw new ConflictError(
      `Visit is already in "${from}" status`,
      undefined,
      'INVALID_STATUS_TRANSITION',
    );
  }

  if (!isValidVisitTransition(from, to)) {
    const allowed = ALLOWED_TRANSITIONS[from];
    const hint =
      allowed.length > 0
        ? `Allowed next states: ${allowed.join(', ')}.`
        : `Visit is already "${from}" and cannot move to another state.`;
    throw new ConflictError(
      `Cannot move visit from "${from}" to "${to}". ${hint}`,
      { from, to, allowedNextStates: allowed },
      'INVALID_STATUS_TRANSITION',
    );
  }

  if (!canRolePerformVisitTransition(actorRoles, from, to)) {
    throw new ForbiddenError(
      `Your role cannot transition a visit from "${from}" to "${to}"`,
      'FORBIDDEN_STATUS_TRANSITION',
    );
  }

  if (to === 'On Hold' && (!reason || !reason.trim())) {
    throw new BadRequestError(
      'A reason is required when placing a patient On Hold',
      undefined,
      'HOLD_REASON_REQUIRED',
    );
  }
}
