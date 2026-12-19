'use client';

import { useMemo, useState } from 'react';
import type { Student } from '@/types/student';
import type { ScheduleSlotWithClassName } from '@/repositories/IRepository';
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

export type RosterStudent = Pick<Student, 'id' | 'name'> & Partial<Pick<Student, 'gradeLevel' |
  'examBlock' | 'targetUniversity' | 'customUniversity' | 'remainingSessions' | 'absentSessionsInMonth' | 'totalSessionsInMonth'>>;

interface RegisterData {
  date: string;
  selected: string;
  slots: Pick<ScheduleSlotWithClassName, 'id' | 'classId' | 'className' | 'date' | 'subject' |
    'shiftId' | 'startTime' | 'endTime'>[];
  classes: { id: string; name: string }[];
  students: RosterStudent[];
  records: RegisterRow[];
}

export function useAttendanceRegister<T extends RegisterRow>(
  filters: { enabled: boolean; date: string; classId?: string; slotId: string },
  decorate: (record: RegisterRow, student?: RosterStudent) => T
) {
  const params = new URLSearchParams();
  if (filters.date) params.set('date', filters.date);
  if (filters.classId && filters.classId !== 'ALL') params.set('classId', filters.classId);
  if (filters.slotId) params.set('slotId', filters.slotId);
  const key = filters.enabled ? '/api/attendance/register?' + params.toString() : null;
  const { data, loading, failed, refresh } = useLiveQuery(key, signal => readJson<RegisterData>(key!, signal));
  const slots = data?.slots ?? [];
  const selected = data?.selected ?? '';
  const [drafts, setDrafts] = useState(new Map<string, T>());
  const { students, rows, slotIds } = useMemo(() => {
    const students = new Map((data?.students || []).map(st => [st.id, st]));
    const rows = (data?.records || []).map(row => decorate(row, students.get(row.studentId)));
    const slotIds = new Set(data?.slots.filter(s => selected === 'ALL' || s.id === selected).map(s => s.id));
    return { students, rows, slotIds };
  }, [data, selected, decorate]);
  const { visible, records, changes } = useMemo(() => {
    const visible = new Map([...drafts].filter(([, row]) => slotIds.has(row.scheduleSlotId)));
    const records = mergeRegister(rows, visible);
    const changes = records.filter((row): row is T & AttendanceRecord =>
      visible.has(registerKey(row)) && row.status !== 'Chưa điểm danh');
    return { visible, records, changes };
  }, [drafts, rows, slotIds]);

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
  return { records, changes, edit, saved, loading, failed, refresh,
    students, slots, selected, classes: data?.classes ?? [], date: data?.date };

}
