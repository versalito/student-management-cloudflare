'use client';

type EventKind = 'attendance' | 'schedule';
type Listener = (event: EventKind) => void;

const listeners = new Set<Listener>();
let connected = false;
let stop: (() => void) | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

export function isReceivingUpdates() { return connected; }

export function stopUpdates() {
  clearTimeout(idle);
  generation++;
  stop?.();
  stop = undefined;
  connected = false;
}

async function connect(version: number) {
  try {
    const response = await fetch('/api/live', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!response.ok || version !== generation) return;
    const config = await response.json();
    if (!config?.topic || !config.key || !config.endpoint) return;
    const { RealtimeClient } = await import('@supabase/realtime-js');
    if (version !== generation) return;
    const socket = new RealtimeClient(config.endpoint.replace(/^https:/, 'wss:'), { params: { apikey: config.key } });
    stop = () => { void socket.disconnect(); };
    const channel = socket.channel(config.topic);
    for (const kind of ['attendance', 'schedule'] as const) {
      channel.on('broadcast', { event: kind }, () => {
        if (version === generation && !document.hidden) listeners.forEach(fn => fn(kind));
      });
    }
    channel.subscribe(status => {
      if (generation === version) connected = status === 'SUBSCRIBED';
    });
  } catch { /* keep the fallback timer */ }
}

export function subscribeUpdates(listener: Listener) {
  clearTimeout(idle);
  listeners.add(listener);
  if (!stop) {
    stop = () => {};
    void connect(++generation);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) idle = setTimeout(stopUpdates, 5000);
  };
}
