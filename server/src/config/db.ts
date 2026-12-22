import mongoose from 'mongoose';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

let memoryReplSet: MongoMemoryReplSet | null = null;
let connectPromise: Promise<string> | null = null;

export async function connectDatabase(overrideUri?: string): Promise<string> {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection.host;
  }

  if (connectPromise && !overrideUri) {
    return connectPromise;
  }

  if (mongoose.connection.readyState === 2) {
    await mongoose.connection.asPromise();
    return mongoose.connection.host;
  }

  const pending = (async (): Promise<string> => {
    let uri = overrideUri;
    if (!uri) {
      if (env.USE_MEMORY_DB) {
        if (env.NODE_ENV === 'production') {
          throw new Error('Cannot start MongoMemoryReplSet in production');
        }
        logger.info('Starting 1-node MongoMemoryReplSet for local environment');
        const memoryServerPkg = 'mongodb-memory-server';
        const { MongoMemoryReplSet: MemoryReplSetCtor } = (await import(
          memoryServerPkg
        )) as typeof import('mongodb-memory-server');
        memoryReplSet = await MemoryReplSetCtor.create({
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

    const isServerless = Boolean(process.env.VERCEL);
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 15000,
      ...(isServerless
        ? {
            // Bound per-function pool on Vercel Serverless for Atlas M0 connection limits
            maxPoolSize: 5,
            minPoolSize: 0,
            maxIdleTimeMS: 30000,
            connectTimeoutMS: 10000,
            socketTimeoutMS: 30000,
          }
        : {}),
    });

    logger.info('Connected to MongoDB', {
      memoryDb: Boolean(memoryReplSet),
      dbName: mongoose.connection.name,
    });

    return uri;
  })();

  if (!overrideUri) {
    connectPromise = pending;
  }

  try {
    return await pending;
  } finally {
    if (connectPromise === pending) {
      connectPromise = null;
    }
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (connectPromise) {
    await connectPromise.catch(() => undefined);
    connectPromise = null;
  }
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
