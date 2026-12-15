import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

let memoryReplSet: MongoMemoryReplSet | null = null;

export async function connectDatabase(overrideUri?: string): Promise<string> {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection.host;
  }

  let uri = overrideUri;
  if (!uri) {
    if (env.USE_MEMORY_DB) {
      if (env.NODE_ENV === 'production') {
        throw new Error('Cannot start MongoMemoryReplSet in production');
      }
      logger.info('Starting 1-node MongoMemoryReplSet for local environment');
      const { MongoMemoryReplSet } = await import('mongodb-memory-server');
      memoryReplSet = await MongoMemoryReplSet.create({
        replSet: {
          count: 1,
          storageEngine: 'wiredTiger',
        },
      });
      uri = memoryReplSet.getUri();
    } else {
      if (!env.MONGODB_URI) {
        throw new Error('MONGODB_URI is required when USE_MEMORY_DB=false');
      }
      uri = env.MONGODB_URI;
    }
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
  });

  logger.info('Connected to MongoDB', {
    memoryDb: Boolean(memoryReplSet),
    dbName: mongoose.connection.name,
  });

  return uri;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryReplSet) {
    await memoryReplSet.stop();
    memoryReplSet = null;
  }
}

export async function withTransaction<T>(
  work: (session: mongoose.ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
