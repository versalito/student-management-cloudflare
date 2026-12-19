'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Không thể tải dữ liệu');
  return response.json();
}

/** Poll only visible tabs. An explicit refresh supersedes any older response. */
export function useLiveQuery<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  interval = 15000
) {
  const [result, setResult] = useState<{ key: string; data?: T; failed: boolean }>();
  const loader = useRef(load);
  useEffect(() => { loader.current = load; }, [load]);
  const activeKey = useRef(key);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async (force = true) => {
    if (!key || key !== activeKey.current || (!force && (document.hidden || request.current))) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const data = await loader.current(controller.signal);
      if (!controller.signal.aborted) setResult({ key, data, failed: false });
    } catch {
      if (request.current === controller) {
        setResult((prev) => ({ key, data: prev?.key === key ? prev.data : undefined, failed: true }));
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }, [key]);

  useEffect(() => {
    activeKey.current = key;
    if (!key) {
      setResult(undefined);
      return;
    }
    void refresh();
    const sync = () => { void refresh(false); };
    const timer = setInterval(sync, interval);
    window.addEventListener('focus', sync);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      activeKey.current = null;
      clearInterval(timer);
      window.removeEventListener('focus', sync);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh, interval, key]);

  return {
    data: result?.key === key ? result?.data : undefined,
    failed: result?.key === key && result?.failed,
    loading: !!key && result?.key !== key,
    refresh,
  };
}
