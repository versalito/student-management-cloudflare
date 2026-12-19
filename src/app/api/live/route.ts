import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { liveConfig, liveTopic } from '@/services/LiveUpdates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER', 'STUDENT']);
  if (auth.response) return auth.response;
  const config = liveConfig();
  const topic = config && await liveTopic(auth.user.role === 'STUDENT' ? auth.user.id : undefined);
  return NextResponse.json(config ? { ...config, topic } : null, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
