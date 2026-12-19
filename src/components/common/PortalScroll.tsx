'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { values } from '@/lib/cache/portalMemory';

const lists = new Set(['/admin/students', '/student/classes', '/student/attendance', '/student/schedule']);

export function PortalScroll() {
  const path = usePathname();
  const { currentUser } = useApp();
  useEffect(() => {
    if (!currentUser || !lists.has(path)) return;
    const key = JSON.stringify([currentUser.role, currentUser.id, 'scroll', path]);
    const target = Number(values.get(key) || 0);
    let restoring = target > 0;
    const save = () => {
      if (!restoring) values.set(key, window.scrollY);
    };
    const observer = new ResizeObserver(() => {
      if (restoring && document.documentElement.scrollHeight >= target + window.innerHeight) {
        window.scrollTo(0, target);
        finish();
      }
    });
    function finish() {
      restoring = false;
      observer.disconnect();
    }
    if (restoring) observer.observe(document.body);
    const timeout = setTimeout(finish, 3000);
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('wheel', finish, { passive: true });
    window.addEventListener('touchstart', finish, { passive: true });
    window.addEventListener('keydown', finish);
    return () => {
      finish();
      clearTimeout(timeout);
      window.removeEventListener('scroll', save);
      window.removeEventListener('wheel', finish);
      window.removeEventListener('touchstart', finish);
      window.removeEventListener('keydown', finish);
    };
  }, [path, currentUser]);
  return null;
}
