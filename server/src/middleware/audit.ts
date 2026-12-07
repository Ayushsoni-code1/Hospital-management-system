import type { NextFunction, Request, Response } from 'express';
import { recordAudit } from '../services/audit.service.js';

export function auditRecordOpen(entity: string, paramKey = 'id') {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (req.auth) {
      const entityId = typeof req.params[paramKey] === 'string' ? req.params[paramKey] : undefined;
      await recordAudit({
        actorId: req.auth.id,
        actorRoles: req.auth.roles,
        action: `${entity.toLowerCase()}.open`,
        entity,
        entityId,
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      });
    }
    next();
  };
}
