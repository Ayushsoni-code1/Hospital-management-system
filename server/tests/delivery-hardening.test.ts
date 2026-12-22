import fs from 'node:fs';
import path from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env, parseEnv } from '../src/config/env.js';
import { InstallmentPlan } from '../src/models/InstallmentPlan.js';
import { Invoice } from '../src/models/Invoice.js';
import { Patient } from '../src/models/Patient.js';
import { Payment } from '../src/models/Payment.js';
import { ShowcaseCase } from '../src/models/ShowcaseCase.js';
import { User } from '../src/models/User.js';
import { Visit } from '../src/models/Visit.js';
import { seedDemoClinicData } from '../src/services/seed.service.js';
import {
  destroyStorageClients,
  readStoredObject,
  saveUploadedBuffer,
  setS3ClientForTest,
} from '../src/services/storage.service.js';

describe('Phase 9: Hardening, Seed Data, S3 Storage & SPA Serving (X2, X4)', () => {
  afterEach(() => {
    destroyStorageClients();
    setS3ClientForTest(null);
    (env as { STORAGE_PROVIDER: 'local' | 's3' | 'vercel_blob' }).STORAGE_PROVIDER = 'local';
    (env as { SERVE_CLIENT: boolean | undefined }).SERVE_CLIENT = undefined;
    (env as { IS_COOKIE_SECURE: boolean }).IS_COOKIE_SECURE = false;
  });

  it('idempotently seeds 3 users, 30 fake patients, visits, integer-paise invoices/installments, and 3 showcase cases', async () => {
    const first = await seedDemoClinicData({
      fixedPasswords: {
        admin: 'SeedAdmin!2026',
        doctor: 'SeedDoctor!2026',
        receptionist: 'SeedRecep!2026',
      },
    });

    expect(first.users).toHaveLength(3);
    expect(first.users.every((u) => u.created && Boolean(u.password))).toBe(true);
    expect(first.patientsCreated).toBe(30);
    expect(first.visitsCreated).toBeGreaterThanOrEqual(28);
    expect(first.invoicesCreated).toBeGreaterThanOrEqual(8);
    expect(first.paymentsCreated).toBeGreaterThanOrEqual(6);
    expect(first.installmentPlansCreated).toBe(2);
    expect(first.showcaseCasesCreated).toBe(3);

    expect(await User.countDocuments({})).toBe(3);
    expect(await Patient.countDocuments({})).toBe(30);
    expect(await Visit.countDocuments({})).toBe(first.visitsCreated);
    expect(await ShowcaseCase.countDocuments({})).toBe(3);
    expect(await ShowcaseCase.countDocuments({ status: 'Published' })).toBe(2);
    expect(await ShowcaseCase.countDocuments({ status: 'Pending approval' })).toBe(1);

    // Verify all money fields are integer paise (X2)
    const invoices = await Invoice.find({});
    for (const inv of invoices) {
      expect(Number.isInteger(inv.subtotalPaise)).toBe(true);
      expect(Number.isInteger(inv.discountPaise)).toBe(true);
      expect(Number.isInteger(inv.taxPaise)).toBe(true);
      expect(Number.isInteger(inv.totalPaise)).toBe(true);
    }
    const payments = await Payment.find({});
    for (const pay of payments) {
      expect(Number.isInteger(pay.amountPaise)).toBe(true);
    }
    const plans = await InstallmentPlan.find({});
    expect(plans.some((p) => p.schedule.some((s) => s.status === 'Overdue'))).toBe(true);

    // Second run is strictly idempotent
    const second = await seedDemoClinicData();
    expect(second.patientsCreated).toBe(0);
    expect(second.showcaseCasesCreated).toBe(0);
    expect(second.users.every((u) => !u.created && !u.password)).toBe(true);
    expect(await Patient.countDocuments({})).toBe(30);
    expect(await ShowcaseCase.countDocuments({})).toBe(3);
  });

  it('validates S3 env configuration, COOKIE_SECURE override, and supports S3 put/get storage', async () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        USE_MEMORY_DB: 'true',
        STORAGE_PROVIDER: 's3',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CSRF_SECRET: 'c'.repeat(32),
        SIGNED_URL_SECRET: 'd'.repeat(32),
      }),
    ).toThrow(/S3_BUCKET/);

    const prodHttpOverride = parseEnv({
      NODE_ENV: 'production',
      USE_MEMORY_DB: 'false',
      MONGODB_URI: 'mongodb://mongo:27017/clinic?replicaSet=rs0',
      COOKIE_SECURE: 'false',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'http://minio:9000',
      S3_BUCKET: 'clinic-files',
      S3_ACCESS_KEY_ID: 'minioadmin',
      S3_SECRET_ACCESS_KEY: 'minioadmin123',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      CSRF_SECRET: 'c'.repeat(32),
      SIGNED_URL_SECRET: 'd'.repeat(32),
    });
    expect(prodHttpOverride.IS_COOKIE_SECURE).toBe(false);
    expect(prodHttpOverride.STORAGE_PROVIDER).toBe('s3');

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        USE_MEMORY_DB: 'false',
        MONGODB_URI: 'mongodb://mongo:27017/clinic?replicaSet=rs0',
        STORAGE_PROVIDER: 'vercel_blob',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CSRF_SECRET: 'c'.repeat(32),
        SIGNED_URL_SECRET: 'd'.repeat(32),
      }),
    ).toThrow(/BLOB_READ_WRITE_TOKEN/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        VERCEL: '1',
        USE_MEMORY_DB: 'false',
        MONGODB_URI: 'mongodb://mongo:27017/clinic?replicaSet=rs0',
        STORAGE_PROVIDER: 'local',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CSRF_SECRET: 'c'.repeat(32),
        SIGNED_URL_SECRET: 'd'.repeat(32),
      }),
    ).toThrow(/STORAGE_PROVIDER/);

    const vercelBlobAuto = parseEnv({
      NODE_ENV: 'production',
      VERCEL: '1',
      USE_MEMORY_DB: 'false',
      MONGODB_URI: 'mongodb://mongo:27017/clinic?replicaSet=rs0',
      BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_test_token',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      CSRF_SECRET: 'c'.repeat(32),
      SIGNED_URL_SECRET: 'd'.repeat(32),
    });
    expect(vercelBlobAuto.STORAGE_PROVIDER).toBe('vercel_blob');

    let destroyed = false;
    const bucketStore = new Map<string, Buffer>();
    const fakeS3Client = {
      destroy: () => {
        destroyed = true;
      },
      send: async (command: {
        constructor: { name: string };
        input: { Key?: string; Body?: Buffer };
      }) => {
        if (command.constructor.name === 'PutObjectCommand') {
          bucketStore.set(command.input.Key!, Buffer.from(command.input.Body!));
          return {};
        }
        if (command.constructor.name === 'GetObjectCommand') {
          const data = bucketStore.get(command.input.Key!);
          if (!data) {
            throw new Error('NoSuchKey');
          }
          return {
            Body: {
              transformToByteArray: async () => new Uint8Array(data),
            },
          };
        }
        return {};
      },
    } as unknown as S3Client;

    (env as { STORAGE_PROVIDER: 'local' | 's3' }).STORAGE_PROVIDER = 's3';
    (env as { S3_BUCKET?: string }).S3_BUCKET = 'clinic-files';
    setS3ClientForTest(fakeS3Client);

    const png = await sharp({
      create: {
        width: 16,
        height: 16,
        channels: 4,
        background: { r: 15, g: 118, b: 110, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const saved = await saveUploadedBuffer(png, 'image/png', { strictImageValidation: true });
    expect(bucketStore.has(saved.storageKey)).toBe(true);

    const loaded = await readStoredObject(saved.storageKey);
    expect(loaded.mime).toBe('image/png');
    expect(loaded.buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);

    await expect(readStoredObject('00000000-0000-0000-0000-000000000000.png')).rejects.toThrow(
      /File not found/,
    );

    destroyStorageClients();
    expect(destroyed).toBe(true);
  });

  it('serves built SPA fallback when SERVE_CLIENT=true while returning 404 for unknown /api and /assets routes', async () => {
    const clientDistIndex = path.resolve(process.cwd(), '../client/dist/index.html');
    const altDistIndex = path.resolve(process.cwd(), 'client/dist/index.html');
    const hasDist = fs.existsSync(clientDistIndex) || fs.existsSync(altDistIndex);
    if (!hasDist) {
      return;
    }

    (env as { SERVE_CLIENT: boolean | undefined }).SERVE_CLIENT = true;
    (env as { IS_COOKIE_SECURE: boolean }).IS_COOKIE_SECURE = false;
    const httpApp = createApp();

    const spaRes = await request(httpApp).get('/reception').expect(200);
    expect(spaRes.headers['content-type']).toContain('text/html');
    expect(spaRes.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');

    const missingAssetRes = await request(httpApp).get('/assets/nonexistent-bundle.js').expect(404);
    expect((missingAssetRes.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');

    const api404 = await request(httpApp).get('/api/does-not-exist').expect(404);
    expect((api404.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');

    (env as { IS_COOKIE_SECURE: boolean }).IS_COOKIE_SECURE = true;
    const httpsApp = createApp();
    const httpsRes = await request(httpsApp).get('/api/health').expect(200);
    expect(httpsRes.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  });
});
