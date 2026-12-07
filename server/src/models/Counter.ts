import mongoose, { Schema, type ClientSession, type Document } from 'mongoose';

export interface CounterDocument extends Document {
  key: string;
  seq: number;
}

const counterSchema = new Schema<CounterDocument>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  {
    versionKey: false,
  },
);

export const Counter = mongoose.model<CounterDocument>('Counter', counterSchema);

export async function nextSequence(key: string, session?: ClientSession): Promise<number> {
  const doc = await Counter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', session },
  );
  return doc.seq;
}
