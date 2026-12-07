import 'express-serve-static-core';
import type { AuthPrincipal } from '../config/roles.js';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthPrincipal;
  }
}
