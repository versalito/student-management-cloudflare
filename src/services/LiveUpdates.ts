import { signSession } from '@/lib/auth/session';

// A channel carries invalidations only. No names, IDs, dates, records or room links.
// A public client can at most request a refresh. All reads still go through the portal.
export async function liveTopic(studentId?: string) {
  const scope = studentId ? 'student/' + studentId : 'staff';
  return 'portal-' + await signSession('live-refresh/v1/' + scope);
}

export function liveConfig() {
  const env = process.env;
  const project = env.SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.DATA_SOURCE === 'local' || !project?.startsWith('https://') || !key?.startsWith('sb_publishable_')) return null;
  return { endpoint: new URL('/realtime/v1', project).href, key };
}

export async function refreshMessages(studentIds: string[], event: 'attendance' | 'schedule') {
  const topics = await Promise.all([liveTopic(), ...Array.from(new Set(studentIds), id => liveTopic(id))]);
  return topics.map(topic => ({ topic, event, payload: {} }));
}

export function notifyPortal(studentIds: string[], event: 'attendance' | 'schedule') {
  const config = liveConfig();
  if (!config || !studentIds.length) return;
  const send = async () => {
    const messages = await refreshMessages(studentIds, event);
    for (let i = 0; i < messages.length; i += 50) {
      const result = await fetch(config!.endpoint + '/api/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: config!.key },
        body: JSON.stringify({ messages: messages.slice(i, i + 50) }),
        signal: AbortSignal.timeout(4000),
      });
      if (!result.ok) throw new Error('Broadcast unavailable');
    }
  };
  const work = send().catch(() => console.warn('[live] Sẽ đồng bộ qua API định kỳ'));
  try {
    // Let the Worker finish after the mutation response has been sent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCloudflareContext } = require('@opennextjs/cloudflare');
    getCloudflareContext().ctx.waitUntil(work);
  } catch { /* Node runs the pending fetch without waitUntil. */ }
}
