import type { NextFunction, Request, Response } from 'express';
import { hasAnyRole, type Role } from '../config/roles.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export function requireRoles(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      throw new UnauthorizedError('Authentication required');
    }
    if (allowedRoles.length === 0 || !hasAnyRole(req.auth.roles, allowedRoles)) {
      throw new ForbiddenError('You do not have permission to perform this action');
    }
    next();
  };
}
