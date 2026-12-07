import { Router } from 'express';
import { readStoredObject, verifySignedUrlToken } from '../services/storage.service.js';

export const filesRouter = Router();

filesRouter.get('/signed/:token', async (req, res) => {
  const { token } = req.params;
  const { key } = verifySignedUrlToken(token);
  const { buffer, mime } = await readStoredObject(key);

  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.setHeader('Content-Disposition', 'inline');
  res.send(buffer);
});
