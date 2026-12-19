import assert from 'node:assert/strict';
import test from 'node:test';
import { GET as getRegister } from '@/app/api/attendance/register/route';
import { GET as getSlot } from '@/app/api/attendance/route';
import type { RegisterRow } from '@/hooks/useAttendanceRegister';
import { repo } from '@/repositories';
import { authed, teacherUser, studentUser } from './helpers/auth';

const url = 'http://localhost/api/attendance/register';
const day = '2026-09-07';

function summary(rows: RegisterRow[]) {
  return rows.map(r => JSON.stringify([r.scheduleSlotId, r.studentId, r.status, r.checkinTime])).sort();
}

test('sổ ngày trùng với từng ca và chỉ đọc một lượt dữ liệu cho tất cả ca', async t => {
  const byDate = t.mock.method(repo, 'getAttendanceByDate');
  const bySlot = t.mock.method(repo, 'getAttendanceBySlotId');
  const byIds = t.mock.method(repo, 'getStudentsByIds');
  const bookings = t.mock.method(repo, 'getSessionBookings');
  const response = await getRegister(authed(url + '?date=' + day));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const { selected, slots, records, students } = await response.json();
  assert.equal(selected, 'ALL');
  assert.ok(slots.length > 1);
  assert.ok(records.length > 0);
  assert.equal(byDate.mock.callCount(), 1);
  assert.equal(bySlot.mock.callCount(), 0);
  assert.equal(byIds.mock.callCount(), 1);
  assert.equal(bookings.mock.callCount(), 1);
  const expected = [];
  for (const slot of slots) {
    const part = await getSlot(authed('http://localhost/api/attendance?slotId=' + slot.id));
    assert.equal(part.status, 200);
    expected.push(...(await part.json()).records);
  }
  assert.deepEqual(summary(records), summary(expected));
  assert.deepEqual(new Set(students.map((s: {id: string}) => s.id)), new Set(expected.map(r => r.studentId)));
});

test('giáo viên chỉ thấy học viên của ca mình, liên kết ca chọn đúng ngày', async () => {
  const response = await getRegister(authed(url + '?date=' + day + '&slotId=ALL', {}, teacherUser));
  assert.equal(response.status, 200);
  const { slots, students, records, classes } = await response.json();
  assert.ok(slots.length);
  assert.ok(students.length);
  assert.deepEqual(classes, []);
  for (const student of students) assert.deepEqual(Object.keys(student).sort(), ['id', 'name']);
  for (const slot of slots) {
    const source = await repo.getScheduleSlotById(slot.id);
    assert.equal(source?.teacherId, teacherUser.id);
  }
  const slotIds = new Set(slots.map((s: {id: string}) => s.id));
  assert.ok(records.every((r: RegisterRow) => slotIds.has(r.scheduleSlotId)));
  const first = slots[0].id;
  const linked = await getRegister(authed(url + '?slotId=' + first, {}, teacherUser));
  const data = await linked.json();
  assert.equal(data.date, day);
  assert.equal(data.selected, first);
  assert.deepEqual(summary(data.records), summary(records.filter((r: RegisterRow) => r.scheduleSlotId === first)));
});

test('từ chối sổ của nhân viên cho học viên và ngày không hợp lệ', async () => {
  assert.equal((await getRegister(authed(url, {}, studentUser))).status, 403);
  assert.equal((await getRegister(authed(url + '?date=2026-02-31'))).status, 400);
});
