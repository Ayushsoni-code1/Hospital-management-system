import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { get as getVercelBlob, put as putVercelBlob } from '@vercel/blob';
import sharp from 'sharp';
import { env } from '../config/env.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export type AllowedMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

const MIME_EXTENSIONS: Record<AllowedMime, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const EXT_TO_MIME: Record<string, AllowedMime> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

export interface VirusScanHook {
  (buffer: Buffer, mime: AllowedMime): Promise<{ clean: boolean; reason?: string }>;
}

let virusScanner: VirusScanHook = async () => ({ clean: true });

export function setVirusScanner(hook: VirusScanHook): void {
  virusScanner = hook;
}

export function detectAllowedMime(buffer: Buffer): AllowedMime | null {
  if (buffer.length < 4) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'application/pdf';
  }
  return null;
}

let s3ClientInstance: S3Client | null = null;

function getS3Client(): S3Client {
  if (s3ClientInstance) return s3ClientInstance;
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
    throw new Error('S3 storage credentials are not configured');
  }
  s3ClientInstance = new S3Client({
    region: env.S3_REGION,
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });
  return s3ClientInstance;
}

export function setS3ClientForTest(client: S3Client | null): void {
  s3ClientInstance = client;
}

export function destroyStorageClients(): void {
  if (s3ClientInstance) {
    if (typeof s3ClientInstance.destroy === 'function') {
      s3ClientInstance.destroy();
    }
    s3ClientInstance = null;
  }
}

function assertValidStorageKey(storageKey: string): void {
  if (!/^[a-f0-9-]+\.(jpg|png|webp|pdf)$/.test(storageKey)) {
    throw new BadRequestError('Invalid storage key');
  }
}

function resolveSafePath(storageKey: string): string {
  assertValidStorageKey(storageKey);
  const baseDir = path.resolve(env.STORAGE_LOCAL_DIR);
  const fullPath = path.resolve(baseDir, storageKey);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    throw new ForbiddenError('Path traversal detected');
  }
  return fullPath;
}

async function writeStoredObject(
  storageKey: string,
  buffer: Buffer,
  mime: AllowedMime,
): Promise<void> {
  if (env.STORAGE_PROVIDER === 'vercel_blob') {
    assertValidStorageKey(storageKey);
    await putVercelBlob(`clinic/${storageKey}`, buffer, {
      access: 'private',
      contentType: mime,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return;
  }

  if (env.STORAGE_PROVIDER === 's3') {
    const client = getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: storageKey,
        Body: buffer,
        ContentType: mime,
      }),
    );
    return;
  }

  const fullPath = resolveSafePath(storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
}

export interface SaveUploadOptions {
  strictImageValidation?: boolean;
  allowedMimes?: readonly AllowedMime[];
  maxDimension?: number;
}

async function stripImageExif(
  buffer: Buffer,
  mime: Exclude<AllowedMime, 'application/pdf'>,
  strictImageValidation: boolean,
  maxDimension?: number,
): Promise<Buffer> {
  try {
    let pipeline = sharp(buffer, { failOn: 'error' }).rotate();
    if (maxDimension && maxDimension > 0) {
      pipeline = pipeline.resize({
        width: maxDimension,
        height: maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    if (mime === 'image/jpeg') {
      return await pipeline.jpeg({ quality: 90 }).toBuffer();
    }
    if (mime === 'image/png') {
      return await pipeline.png().toBuffer();
    }
    return await pipeline.webp({ quality: 90 }).toBuffer();
  } catch {
    if (strictImageValidation || buffer.length > 16) {
      throw new BadRequestError('Invalid or corrupted image file');
    }
    return buffer;
  }
}

export async function saveUploadedBuffer(
  buffer: Buffer,
  declaredMime?: string,
  options?: SaveUploadOptions,
): Promise<{ storageKey: string; mime: AllowedMime; size: number }> {
  if (buffer.length === 0) {
    throw new BadRequestError('Empty file upload is not allowed');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new BadRequestError('File exceeds 10 MB limit');
  }

  const detected = detectAllowedMime(buffer);
  if (!detected) {
    throw new BadRequestError('Unsupported file type; allowed: jpg, png, webp, pdf');
  }
  if (options?.allowedMimes && !options.allowedMimes.includes(detected)) {
    throw new BadRequestError(`File type ${detected} is not allowed for this upload`);
  }
  if (declaredMime && declaredMime !== detected) {
    const normalized = declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime;
    if (normalized !== detected) {
      throw new BadRequestError('File content does not match declared MIME type');
    }
  }

  const processedBuffer =
    detected === 'application/pdf'
      ? buffer
      : await stripImageExif(
          buffer,
          detected,
          Boolean(options?.strictImageValidation),
          options?.maxDimension,
        );

  const scan = await virusScanner(processedBuffer, detected);
  if (!scan.clean) {
    throw new BadRequestError(scan.reason ?? 'File failed security scan');
  }

  const ext = MIME_EXTENSIONS[detected];
  const storageKey = `${crypto.randomUUID()}${ext}`;
  await writeStoredObject(storageKey, processedBuffer, detected);

  return {
    storageKey,
    mime: detected,
    size: processedBuffer.length,
  };
}

export async function saveGeneratedPdfBuffer(buffer: Buffer): Promise<{
  storageKey: string;
  size: number;
}> {
  if (buffer.length === 0 || buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new BadRequestError('Generated output is not a valid PDF buffer');
  }
  const storageKey = `${crypto.randomUUID()}.pdf`;
  await writeStoredObject(storageKey, buffer, 'application/pdf');
  return { storageKey, size: buffer.length };
}

export function createSignedUrlToken(storageKey: string, ttlSeconds = 300): string {
  assertValidStorageKey(storageKey);
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ key: storageKey, exp })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.SIGNED_URL_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function createSignedReadUrl(storageKey: string, ttlSeconds = 300): string {
  const token = createSignedUrlToken(storageKey, ttlSeconds);
  return `/api/files/signed/${token}`;
}

export function verifySignedUrlToken(token: string): { key: string; exp: number } {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new ForbiddenError('Invalid signed URL token');
  }
  const [payload, sig] = parts as [string, string];
  const expectedSig = crypto
    .createHmac('sha256', env.SIGNED_URL_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new ForbiddenError('Invalid signed URL signature');
  }

  let parsed: { key?: string; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      key?: string;
      exp?: number;
    };
  } catch {
    throw new ForbiddenError('Malformed signed URL payload');
  }

  if (!parsed.key || typeof parsed.exp !== 'number') {
    throw new ForbiddenError('Incomplete signed URL payload');
  }

  if (Math.floor(Date.now() / 1000) > parsed.exp) {
    throw new ForbiddenError('Signed URL has expired');
  }

  assertValidStorageKey(parsed.key);
  return { key: parsed.key, exp: parsed.exp };
}

export async function readStoredObject(
  storageKey: string,
): Promise<{ buffer: Buffer; mime: AllowedMime }> {
  assertValidStorageKey(storageKey);
  const ext = path.extname(storageKey).toLowerCase();
  const mime = EXT_TO_MIME[ext] ?? 'application/pdf';

  if (env.STORAGE_PROVIDER === 'vercel_blob') {
    try {
      const result = await getVercelBlob(`clinic/${storageKey}`, { access: 'private' });
      if (!result || result.statusCode !== 200 || !result.stream) {
        throw new NotFoundError('File not found');
      }
      const arrayBuf = await new Response(result.stream).arrayBuffer();
      return { buffer: Buffer.from(arrayBuf), mime };
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw err;
      }
      throw new NotFoundError('File not found');
    }
  }

  if (env.STORAGE_PROVIDER === 's3') {
    try {
      const client = getS3Client();
      const resp = await client.send(
        new GetObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: storageKey,
        }),
      );
      if (!resp.Body) {
        throw new NotFoundError('File not found');
      }
      const bytes = await resp.Body.transformToByteArray();
      return { buffer: Buffer.from(bytes), mime };
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw err;
      }
      throw new NotFoundError('File not found');
    }
  }

  const fullPath = resolveSafePath(storageKey);
  try {
    const buffer = await fs.readFile(fullPath);
    return { buffer, mime };
  } catch {
    throw new NotFoundError('File not found');
  }
}
