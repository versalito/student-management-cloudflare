import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { GET as attendance, POST } from '../src/app/api/attendance/route';
import { GET as live } from '../src/app/api/attendance/current-session/route';
import { buildStudentSessionState, buildSessionState } from '../src/services/StudentSessionService';
import { dateToDayOfWeek, getTodayDateStr } from '../src/utils/date';
import { authed, authedAsStudent } from './helpers/auth';
import type { ScheduleSlot } from '../src/types/schedule';

const today = getTodayDateStr();
const day = dateToDayOfWeek(today)!;
const anotherDay = day === 8 ? 2 : day + 1;
const teacherId = 'GV_LIVE';
const classId = 'CLS_LIVE';
const studentId = 'ST_LIVE';
const checkIn = (scheduleSlotId: string, id = studentId) =>
  POST(authedAsStudent(id)('http://localhost/api/attendance', {
    method: 'POST',
    body: JSON.stringify({ studentId: id, scheduleSlotId, action: 'STUDENT_CHECKIN' }),
  }));
const slot: ScheduleSlot = {
  id: 'SLOT_LIVE', sectionId: 'SEC_LIVE', classId, teacherId, date: today, shiftId: 1,
  startTime: '10:00', endTime: '11:00', subject: 'Vẽ', status: 'Đã lên lịch',
};

test('Cùng một ca trên sổ giáo viên, bảng trực tiếp, lịch và điểm danh học viên', async () => {
  for (const id of [studentId, 'ST_OTHER', 'ST_SWAPPED', 'ST_LEFT']) {
    await repo.createUser({ id, username: id, name: id, passwordHash: '', isActive: true, role: 'STUDENT' });
  }
  await repo.createClass({
    id: classId, name: 'Hình họa', subject: slot.subject, teacherId, tuitionFee: 0,
    studentIds: [studentId, 'ST_OTHER', 'ST_SWAPPED', 'ST_LEFT'],
    status: 'Đang mở', scheduleDays: [day, anotherDay],
  });
  await repo.createClassSection({
    id: 'SEC_LIVE', isActive: true, name: 'Ca 1', classId, teacherId,
    startTime: '00:00', endTime: '23:59', scheduleDays: [day, anotherDay],
  });
  await repo.createClassSection({
    id: 'SEC_FROM', isActive: true, name: 'Ca gốc', classId, teacherId: 'GV_FROM',
    startTime: '00:00', endTime: '23:59', scheduleDays: [day],
  });
  await repo.addStudentToSection('SEC_LIVE', studentId, [day]);
  await repo.addStudentToSection('SEC_LIVE', 'ST_OTHER', [anotherDay]);
  await repo.addStudentToSection('SEC_FROM', 'ST_SWAPPED', [day]);
  await repo.createScheduleSlot(slot);
  await repo.createScheduleSlot({ ...slot, id: 'SLOT_CANCELLED', status: 'Đã hủy' });
  await repo.createScheduleSlot({ ...slot, id: 'SLOT_FROM', sectionId: 'SEC_FROM', teacherId: 'GV_FROM' });
  for (const id of ['ST_SWAPPED', 'ST_LEFT']) {
    await repo.createSlotSwap({
      id: 'SWAP_' + id, studentId: id, fromSlotId: 'SLOT_FROM', toSlotId: slot.id,
      date: today, status: 'ACTIVE', createdAt: new Date().toISOString(),
    });
  }
  const getLive = async () =>
    (await live(authed('http://localhost/api/attendance/current-session?teacherId=' + teacherId))).json();
  const history = async () =>
    (await attendance(authedAsStudent(studentId)(
      'http://localhost/api/attendance?includePending=true&studentId=' + studentId
    ))).json();

  const initial = await getLive();
  assert.equal(initial.slot.id, slot.id);
  assert.equal(initial.stats.totalStudents, 2);
  assert.deepEqual(initial.studentsByStatus.notAttended.map((r: { id: string }) => r.id).sort(), [studentId, 'ST_SWAPPED']);
  const before = await history();
  assert.equal(before.records.length, 1);
  assert.equal(before.records[0].className, 'Hình họa');
  assert.equal(before.records[0].startTime, '00:00');
  assert.equal(before.records[0].status, 'Chưa điểm danh');
  assert.equal((await repo.getAttendanceBySlotId(slot.id)).length, 0);

  assert.equal((await checkIn('SLOT_CANCELLED')).status, 403);
  assert.equal((await checkIn(slot.id, 'ST_OTHER')).status, 403);
  assert.equal((await checkIn('SLOT_FROM', 'ST_SWAPPED')).status, 403);
  assert.equal((await checkIn(slot.id, 'ST_LEFT')).status, 403);
  assert.equal((await buildStudentSessionState('ST_OTHER')).current, null);
  assert.equal((await buildStudentSessionState('ST_SWAPPED')).current?.id, slot.id);
  assert.equal((await checkIn(slot.id, 'ST_SWAPPED')).status, 200);

  const results = await Promise.all([checkIn(slot.id), checkIn(slot.id)]);
  assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
  const after = await history();
  assert.equal(after.records.length, 1);
  assert.ok(after.records[0].checkinTime);
  const current = (await buildStudentSessionState(studentId)).current;
  assert.equal(current?.checkedIn?.checkinTime, after.records[0].checkinTime);
  assert.equal(current?.canCheckIn, false);
  assert.equal((await getLive()).stats.attendedCount, 2);

  const switched = await (await live(authed('http://localhost/api/attendance/current-session?slotId=SLOT_FROM'))).json();
  assert.equal(switched.slot.id, 'SLOT_FROM');
  assert.equal(switched.stats.totalStudents, 0);
  assert.ok(switched.activeSlots.some((s: { id: string }) => s.id === slot.id));
  assert.ok(!initial.activeSlots.some((s: { id: string }) => s.id === 'SLOT_FROM'));

});

test('Ca đã chốt hoặc dời lịch không mở lại, ca đầu ngày có thể mở sớm từ đêm trước', () => {
  const state = buildSessionState({
    today: '2026-12-10', now: '23:56', records: [],
    slots: [
      { ...slot, date: '2026-12-10', status: 'Đã hoàn thành', startTime: '23:00', endTime: '01:00' },
      { ...slot, id: 'MOVED', date: '2026-12-10', status: 'Đổi lịch', startTime: '23:00', endTime: '01:00' },
      { ...slot, id: 'EARLY', date: '2026-12-11', startTime: '00:05', endTime: '01:00' },
    ],
  });
  assert.equal(state.current?.id, 'EARLY');
  assert.deepEqual(state.todaySessions.filter((s) => s.canCheckIn).map((s) => s.id), ['EARLY']);
  assert.equal(state.next, null);
});
