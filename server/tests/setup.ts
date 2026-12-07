import fs from 'node:fs/promises';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { env } from '../src/config/env.js';

beforeAll(async () => {
  await connectDatabase();
});

beforeEach(async () => {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((col) => col.deleteMany({})));
});

afterAll(async () => {
  await disconnectDatabase();
  await fs.rm(env.STORAGE_LOCAL_DIR, { recursive: true, force: true });
});
