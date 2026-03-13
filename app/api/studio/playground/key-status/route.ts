// app/api/studio/playground/key-status/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getRedisConnection } from '@/lib/queues/redis';
import crypto from 'crypto';

const API_KEY_PREFIX = 'training-key:';
const API_KEY_TTL_SECONDS = 86_400; // 24h

function getEncryptionKey(): Buffer {
  const secret = process.env.TRAINING_KEY_SECRET || process.env.NEXTAUTH_SECRET || 'default-dev-key-change-in-prod';
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptApiKey(apiKey: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/** GET — check if a cached key exists (never exposes the key itself) */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const trainingRunId = searchParams.get('trainingRunId');
  const userId = searchParams.get('userId');

  if (!trainingRunId || !userId) {
    return NextResponse.json({ hasKey: false });
  }

  try {
    const redis = getRedisConnection();
    const exists = await redis.exists(`${API_KEY_PREFIX}${trainingRunId}`);
    return NextResponse.json({ hasKey: exists === 1 });
  } catch {
    return NextResponse.json({ hasKey: false });
  }
}

/** POST — cache a manually-entered API key (same encryption as training-status-worker) */
export async function POST(req: NextRequest) {
  try {
    const { trainingRunId, userId, apiKey } = await req.json();

    if (!trainingRunId || !userId || !apiKey) {
      return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
    }

    const redis = getRedisConnection();
    const encrypted = encryptApiKey(apiKey);
    await redis.set(`${API_KEY_PREFIX}${trainingRunId}`, encrypted, 'EX', API_KEY_TTL_SECONDS);

    return NextResponse.json({ cached: true });
  } catch {
    return NextResponse.json({ error: 'Failed to cache key' }, { status: 500 });
  }
}