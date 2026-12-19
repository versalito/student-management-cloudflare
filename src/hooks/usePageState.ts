'use client';

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { useApp } from '@/context/AppContext';

import { values } from '@/lib/cache/portalMemory';

export function usePageState<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const { currentUser } = useApp();
  const key = JSON.stringify([currentUser?.role, currentUser?.id, name]);
  const [, render] = useState(0);
  const update: Dispatch<SetStateAction<T>> = useCallback(action => {
    const previous = values.has(key) ? values.get(key) as T : initial;
    const next = typeof action === 'function' ? (action as (value: T) => T)(previous) : action;
    if (Object.is(previous, next)) return;
    if (values.size >= 150) values.delete(values.keys().next().value!);
    values.set(key, next);
    render(version => version + 1);
  }, [key, initial]);
  return [values.has(key) ? values.get(key) as T : initial, update];
}
