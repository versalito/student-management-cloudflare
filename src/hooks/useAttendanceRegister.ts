'use client';

import { useState } from 'react';
import type { AttendanceRecord } from '@/types/attendance';
import { readJson, useLiveQuery } from './useLiveQuery';

export type RegisterRow = Omit<AttendanceRecord, 'status'> & {
  status: AttendanceRecord['status'] | 'Chưa điểm danh';
};

export function registerKey(record: RegisterRow) {
  return JSON.stringify([record.scheduleSlotId, record.studentId]);
}

export function mergeRegister<T extends RegisterRow>(rows: T[], drafts: Map<string, T>) {
  const merged = new Map(rows.map(row => [registerKey(row), row]));
  drafts.forEach((row, key) => {
    const remote = merged.get(key);
    if (!remote && !row.id.startsWith('ATT_NEW_')) return;
    // A note drafted before check-in must not hide a newly arrived status.
    merged.set(key, remote && String(row.status) === 'Chưa điểm danh'
      ? { ...remote, note: row.note }
      : row);
  });
  return [...merged.values()];
}

export function useAttendanceRegister<T extends AttendanceRecord>(
  slotIds: string[],
  decorate: (record: AttendanceRecord) => T
) {
  const key = slotIds.length ? JSON.stringify(slotIds) : null;
  const { data, loading, failed, refresh } = useLiveQuery(key, async (signal) => {
    const result: AttendanceRecord[] = [];
    // Bound concurrency when staff select all shifts for the day.
    for (let i = 0; i < slotIds.length; i += 5) {
      const batch = await Promise.all(slotIds.slice(i, i + 5).map(id =>
        readJson<{ records: AttendanceRecord[] }>('/api/attendance?slotId=' + encodeURIComponent(id), signal)
      ));
      for (const page of batch) result.push(...page.records);
    }
    return result;
  });
  const [drafts, setDrafts] = useState(new Map<string, T>());
  const visible = new Map([...drafts].filter(([, row]) => slotIds.includes(row.scheduleSlotId)));
  const records = mergeRegister((data || []).map(decorate), visible);
  const changes = records.filter(row => visible.has(registerKey(row)) && String(row.status) !== 'Chưa điểm danh');

  function edit(...rows: T[]) {
    setDrafts(prev => {
      const next = new Map(prev);
      for (const row of rows) next.set(registerKey(row), row);
      return next;
    });
  }

  async function saved() {
    await refresh();
    setDrafts(prev => {
      const next = new Map(prev);
      for (const row of changes) {
        const id = registerKey(row);
        if (next.get(id) === visible.get(id)) next.delete(id);
      }
      return next;
    });
  }
  return { records, changes, edit, saved, loading, failed };
}
