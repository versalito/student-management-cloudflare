import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getWeekDates, shiftDate } from '../src/utils/date';
import { mergeRegister, registerKey, type RegisterRow } from '../src/hooks/useAttendanceRegister';
import { attendsSlot } from '../src/utils/sectionDays';
import type { AttendanceRecord } from '../src/types/attendance';
import type { ScheduleSlot } from '../src/types/schedule';

test('Tuần của Chủ nhật qua giao thừa vẫn bắt đầu đúng thứ Hai', () => {
  assert.deepEqual(getWeekDates('2027-01-03'), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
    '2027-01-01', '2027-01-02', '2027-01-03',
  ]);
  assert.equal(shiftDate('2024-03-01', -1), '2024-02-29');
});

test('Làm mới giữ chỉnh sửa đúng ca, nhận điểm danh mới ở ca khác của cùng học viên', () => {
  const row: AttendanceRecord = {
    id: '1', studentId: 'S', scheduleSlotId: 'AM', classId: 'C', date: '2026-12-28',
    status: 'Có mặt', updatedBy: 'T', updatedAt: '',
  };
  const second: AttendanceRecord = { ...row, id: '2', scheduleSlotId: 'PM', checkinTime: '13:30' };
  const draft = { ...row, status: 'Đi muộn' as const, note: 'Giữ ghi chú' };
  const edits = new Map([[registerKey(draft), draft]]);
  assert.deepEqual(mergeRegister([row, second], edits), [draft, second]);
  assert.deepEqual(mergeRegister([second], edits), [second]);
  const pending: RegisterRow = { ...draft, status: 'Chưa điểm danh' };
  assert.deepEqual(mergeRegister<RegisterRow>([row], new Map([[registerKey(row), pending]])), [{ ...row, note: draft.note }]);
});

test('Buổi cũ không có section_id tôn trọng ngày riêng khi xác định được ca', () => {
  const slot: ScheduleSlot = {
    id: 'OLD', classId: 'C', teacherId: 'T', date: '2026-12-28', shiftId: 1,
    startTime: '08:00', endTime: '10:00', subject: 'Vẽ', status: 'Đã lên lịch',
  };
  const section = {
    id: 'AM', classId: 'C', name: 'Sáng', shiftId: 1, isActive: true,
    scheduleDays: [2, 4], studentScheduleDays: { S: [4] },
  };
  assert.equal(attendsSlot(slot, 'S', [section], true), false);
  assert.equal(attendsSlot({ ...slot, date: '2026-12-30' }, 'S', [section], true), true);
  assert.equal(attendsSlot(slot, 'S', [], true), true);
  assert.equal(attendsSlot(slot, 'S', [], false), false);
});
