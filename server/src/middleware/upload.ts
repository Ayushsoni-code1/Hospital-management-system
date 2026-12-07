import multer from 'multer';
import { MAX_UPLOAD_BYTES } from '../services/storage.service.js';

export const uploadSingleFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
}).single('file');
