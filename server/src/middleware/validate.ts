import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { BadRequestError } from '../utils/errors.js';

function formatZodIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError(
        'Validation failed',
        formatZodIssues(parsed.error.issues),
        'VALIDATION_ERROR',
      );
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      throw new BadRequestError(
        'Invalid query parameters',
        formatZodIssues(parsed.error.issues),
        'VALIDATION_ERROR',
      );
    }
    res.locals.query = parsed.data;
    next();
  };
}

export function validateParams<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      throw new BadRequestError(
        'Invalid URL parameters',
        formatZodIssues(parsed.error.issues),
        'VALIDATION_ERROR',
      );
    }
    res.locals.params = parsed.data;
    next();
  };
}
