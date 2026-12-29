import assert from 'node:assert/strict';
import test from 'node:test';
import { repo } from '@/repositories';
import { POST as createClass, PUT as editClass, GET as list } from '@/app/api/classes/route';
import { PUT as editSection } from '@/app/api/classes/sections/route';
import { authed, teacherUser } from './helpers/auth';
import type { ScheduleSlot } from '@/types/schedule';

const url = 'http://localhost/api/classes';
const put = (body: object) => authed(url, { method: 'PUT', body: JSON.stringify(body) });

test('lưu thông tin lớp không sinh lịch và không ghi đè ca', async t => {
  const write = t.mock.method(repo, 'updateScheduleSlotsBatch');
  const create = t.mock.method(repo, 'createScheduleSlotsBatch');
  const sections = await repo.getClassSections('CLS01');
  const previousFee = (await repo.getClassById('CLS01'))?.tuitionFee;
  const res = await editClass(put({ classId: 'CLS01', status: 'Sắp khai giảng', isRecurring: false,
    name: 'Hình họa', tuitionFee: 350000 }));
  assert.equal(res.status, 200);
  const cls = await repo.getClassById('CLS01');
  assert.equal(cls?.status, 'Sắp khai giảng');
  assert.equal(cls?.isRecurring, false);
  assert.equal(cls?.tuitionFee, previousFee);
  assert.deepEqual(await repo.getClassSections('CLS01'), sections);
  assert.equal(write.mock.callCount() + create.mock.callCount(), 0);
  const data = await (await list(authed(url + '?includeSections=true'))).json();
  assert.ok(data.sections.length);
  assert.equal(data.sections[0].studentIds, undefined);
});

test('tạo lớp không gán học phí mặc định, kể cả khi giao diện cũ gửi kèm số tiền', async () => {
  for (const tuitionFee of [undefined, 1500000]) {
    const response = await createClass(authed(url, { method: 'POST', body: JSON.stringify({
      name: 'Lớp vẽ ' + (tuitionFee ?? 'mặc định'), subject: 'Vẽ', teacherId: 'GV001', isRecurring: false,
      autoGenerateSchedule: false, tuitionFee,
    }) }));
    assert.ok(response.ok);
    const data = await response.json();
    assert.equal((await repo.getClassById(data.class.id))?.tuitionFee, 0);
  }
});

test('từ chối trường sai và giáo viên đổi trạng thái lớp', async () => {
  for (const bad of [{ status: 'test' }, { name: '  ' }, { scheduleDays: [9] },
    { startTime: '09:00', endTime: '09:00' }, { meetingLink: 'invalid' }]) {
    assert.equal((await editClass(put({ classId: 'CLS01', ...bad }))).status, 400);
  }
  const response = await editClass(authed(url, { method: 'PUT',
    body: JSON.stringify({ classId: 'CLS01', status: 'Đã kết thúc' }) }, teacherUser));
  assert.equal(response.status, 403);
});

test('đổi ca không sửa buổi hoàn thành, buổi chưa phân ca và ca khác, chỉ tạo thứ mới khi được chọn', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2028-01-01T01:00:00Z') });
  const classId = 'CLASS_EDIT';
  await repo.createClass({ id: classId, name: 'Hình họa', teacherId: 'GV001', subject: 'Vẽ',
    tuitionFee: 0, scheduleDays: [2], status: 'Đang mở', studentIds: [] });
  // Ca B song song do giáo viên khác dạy (cùng giáo viên trùng giờ sẽ bị chặn vì tính công hai lần).
  for (const id of ['A', 'B']) {
    await repo.createClassSection({ id, classId, name: id, teacherId: id === 'A' ? 'GV001' : 'GV002',
      startTime: '08:00', endTime: '10:00', shiftId: 1, scheduleDays: [2], isActive: true });
  }
  const slot: ScheduleSlot = { id: 'one', classId, sectionId: 'A', subject: 'Vẽ', teacherId: 'GV001',
    date: '2028-01-03', shiftId: 1, startTime: '08:00', endTime: '10:00', status: 'Đã lên lịch' };
  await repo.createScheduleSlotsBatch([slot, { ...slot, id: 'two', sectionId: 'B' },
    { ...slot, id: 'old', sectionId: undefined }, { ...slot, id: 'done', status: 'Đã hoàn thành' }]);
  const response = await editSection(put({ sectionId: 'A', startTime: '08:30',
    scheduleDays: [2, 4], generateAddedDays: true }));
  assert.equal(response.status, 200);
  assert.ok((await response.json()).generatedCount > 0);
  const rows = await repo.getScheduleSlotsByClassId(classId);
  assert.equal(rows.find(s => s.id === 'one')?.startTime, '08:30');
  for (const id of ['two', 'old', 'done']) assert.equal(rows.find(s => s.id === id)?.startTime, '08:00');
  for (const row of rows.filter(s => s.date !== slot.date)) {
    assert.equal(row.sectionId, 'A');
    assert.equal(new Date(row.date).getUTCDay(), 3);
  }
});
