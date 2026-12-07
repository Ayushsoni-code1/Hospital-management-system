export const ROLES = ['receptionist', 'doctor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface AuthPrincipal {
  id: string;
  sessionId: string;
  roles: Role[];
}

export function hasRole(userRoles: readonly Role[], role: Role): boolean {
  return userRoles.includes(role);
}

export function hasAnyRole(userRoles: readonly Role[], allowedRoles: readonly Role[]): boolean {
  return allowedRoles.some((role) => userRoles.includes(role));
}

export function canReadPrivateNote(
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
  noteDoctorId: string,
): boolean {
  if (!viewer.roles.includes('doctor')) {
    return false;
  }
  return noteDoctorId === viewer.id || viewer.roles.includes('admin');
}

export function canReadShowcaseDraft(
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
  caseDoctorId: string,
): boolean {
  if (viewer.roles.includes('admin')) {
    return true;
  }
  if (viewer.roles.includes('doctor')) {
    return caseDoctorId === viewer.id;
  }
  return false;
}
