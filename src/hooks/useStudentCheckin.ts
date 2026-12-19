'use client';

import { useCallback, useMemo, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useLiveQuery, readJson } from './useLiveQuery';
import type { SessionStateSlot, SessionWindowStatus, StudentSessionState } from '@/types/session';

export type CheckinState =
  | { type: 'done'; status: string; time: string }
  | { type: 'open' }
  | { type: 'closed'; reason: string; window: SessionWindowStatus };

interface Options {
  studentId?: string;
}

export function indexSessionState(state: StudentSessionState | null): Record<string, SessionStateSlot> {
  const map: Record<string, SessionStateSlot> = {};
  [...(state?.todaySessions || []), state?.current, state?.next].forEach((s) => {
    if (s?.id) map[s.id] = s;
  });
  return map;
}

/**
 * Điểm danh tự phục vụ của học sinh, dùng chung cho dashboard và thời khoá biểu.
 * Trạng thái nút luôn lấy từ `session-state` do server tính (Asia/Saigon),
 * client không tự so đồng hồ máy.
 */
export function useStudentCheckin({ studentId }: Options) {
  const toast = useToast();
  const [checking, setChecking] = useState<string | null>(null);
  const { data, failed, refresh: refreshSessionState } = useLiveQuery(
    studentId ? 'session:' + studentId : null,
    (signal) => readJson<StudentSessionState>(
      '/api/student/session-state?studentId=' + encodeURIComponent(studentId || ''), signal
    )
  );
  const sessionState = data ?? null;
  const sessionMap = useMemo(() => indexSessionState(sessionState), [sessionState]);

  const checkinState = useCallback(
    (slot: { id: string }): CheckinState => {
      if (failed) return { type: 'closed', reason: 'Đang kết nối lại', window: 'not_open' };
      const srv = sessionMap[slot.id];
      if (srv) {
        if (srv.checkedIn) {
          return { type: 'done', status: srv.checkedIn.status, time: srv.checkedIn.checkinTime || '' };
        }
        if (srv.canCheckIn) return { type: 'open' };
        return { type: 'closed', reason: srv.reason, window: srv.window };
      }
      // Chưa có dữ liệu server cho buổi này: coi như chưa mở, không đoán giờ.
      return { type: 'closed', reason: sessionState ? 'Ngoài lịch điểm danh' : 'Đang cập nhật', window: 'not_open' };
    },
    [failed, sessionMap, sessionState]
  );

  const handleCheckin = useCallback(
    async (slot: { id: string }) => {
      if (!studentId || checking) return;
      setChecking(slot.id);
      try {
        const res = await fetch('/api/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'STUDENT_CHECKIN',
            studentId,
            scheduleSlotId: slot.id,
          }),
        });
        const data = await res.json();
        await refreshSessionState();
        if (res.ok) {
          const rec = data.record;
          toast.success(
            `Điểm danh xong: ${rec?.status || 'Có mặt'}${rec?.checkinTime ? ' lúc ' + rec.checkinTime : ''}`
          );
        } else if (res.status === 409 && data.record) {
          toast.info('Ca này đã được điểm danh rồi.');
        } else {
          toast.error(data.error || 'Điểm danh chưa thành công, bạn thử lại nhé.');
        }
      } catch {
        toast.error('Không kết nối được, bạn thử lại nhé.');
      } finally {
        setChecking(null);
      }
    },
    [checking, refreshSessionState, studentId, toast]
  );

  return {
    sessionState,
    syncFailed: failed,
    sessionMap,
    checking,
    checkinState,
    handleCheckin,
    refreshSessionState,
  };
}
