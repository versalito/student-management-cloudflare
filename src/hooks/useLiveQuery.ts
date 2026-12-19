'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useApp } from '@/context/AppContext';
import { memoryEpoch, recall, remember } from '@/lib/cache/portalMemory';
import { isReceivingUpdates, subscribeUpdates } from './portalLive';

export async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Không thể tải dữ liệu');
  return response.json();
}

/** Poll only visible tabs. An explicit refresh supersedes any older response. */
export function useLiveQuery<T>(
  resource: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  interval = 15000
) {
  const { currentUser } = useApp();
  const key = resource && currentUser ? JSON.stringify([currentUser.role, currentUser.id, resource]) : null;
  const cacheable = !!resource && !resource.startsWith('session:') && !resource.startsWith('/api/attendance/');
  const [result, setResult] = useState<{ key: string; data?: T; failed: boolean }>();
  const loader = useRef(load);
  useEffect(() => { loader.current = load; }, [load]);
  const activeKey = useRef(key);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async (force = true) => {
    if (!key || key !== activeKey.current || (!force && (document.hidden || request.current))) return;
    request.current?.abort();
    const epoch = memoryEpoch();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const data = await loader.current(controller.signal);
      if (!controller.signal.aborted && epoch === memoryEpoch()) {
        if (cacheable) remember(key, data, 30000);
        setResult({ key, data, failed: false });
      }
    } catch {
      if (request.current === controller) {
        setResult((prev) => ({ key, data: prev?.key === key ? prev.data : undefined, failed: true }));
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }, [key, cacheable]);

  useEffect(() => {
    activeKey.current = key;
    if (!key) {
      setResult(undefined);
      return;
    }
    const scheduleOnly = resource?.startsWith('/api/schedule') || resource?.startsWith('student.classes:');
    const watch = !!resource && (scheduleOnly || resource.startsWith('/api/attendance') || resource.startsWith('/api/student/history') ||
      resource.startsWith('session:') || resource.startsWith('/api/student/overview'));
    const session = resource?.startsWith('session:');
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      if (document.hidden || request.current) return;
      last = Date.now();
      void refresh(false);
    };
    const wake = () => {
      if (document.hidden || pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        if (request.current) { wake(); return; }
        sync();
      }, Math.max(200, 1000 - (Date.now() - last)));
    };
    const unsubscribe = watch ? subscribeUpdates(kind => {
      if (!scheduleOnly || kind === 'schedule') wake();
    }) : undefined;
    sync();
    // The server owns session boundaries. Resync once each minute when push is up.
    const timer = setInterval(() => {
      if (!watch || !isReceivingUpdates() || (!session && Date.now() - last >= 59000)) sync();
    }, interval);
    const minute = session ? setTimeout(function tick() {
      if (isReceivingUpdates()) sync();
      nextMinute = setTimeout(tick, 60500 - Date.now() % 60000);
    }, 60500 - Date.now() % 60000) : undefined;
    let nextMinute = minute;
    window.addEventListener('focus', sync);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      activeKey.current = null;
      unsubscribe?.();
      clearTimeout(pending);
      clearTimeout(nextMinute);
      clearInterval(timer);
      window.removeEventListener('focus', sync);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh, interval, key, resource]);

  const cached = key && cacheable ? recall<T>(key) : undefined;
  return {
    data: result?.key === key ? result?.data ?? cached : cached,
    failed: result?.key === key && result?.failed,
    loading: !!key && result?.key !== key && cached === undefined,
    refresh,
  };
}
