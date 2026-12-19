import assert from 'node:assert/strict';
import test from 'node:test';
import { GET as adminOverview } from '@/app/api/admin/overview/route';
import { GET as teacherOverview } from '@/app/api/teacher/overview/route';
import { repo } from '@/repositories';
import { TuitionPayrollService } from '@/services/TuitionPayrollService';
import { getTeacherClassIds } from '@/lib/auth/studentScope';
import { authed, studentUser, teacherUser } from './helpers/auth';

const adminUrl = 'http://localhost/api/admin/overview';
const teacherUrl = 'http://localhost/api/teacher/overview';
const now = Date.parse('2026-09-07T00:00:00Z');

test('quản trị nhận số tổng hợp và tối đa 6 ca, 8 nhật ký', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const invoices = await repo.getAllTuitionInvoices();
  const result = await adminOverview(authed(adminUrl));
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control') ?? '', /no-store/);
  const data = await result.json();
  assert.deepEqual(Object.keys(data).sort(), ['recentLogs', 'stats', 'todaySlots']);
  assert.equal(data.stats.totalStudents, (await repo.getAllStudents()).length);
  assert.equal(data.stats.totalClasses, (await repo.getAllClasses()).length);
  assert.equal(data.stats.totalTeachers, (await repo.getAllTeachers()).length);
  assert.equal(data.stats.totalRevenue, invoices.reduce((n, i) => n + i.paidAmount, 0));
  assert.equal(data.stats.outstandingDebt, invoices.reduce((n, i) => n + i.remainingAmount, 0));
  assert.equal(data.todaySlots.length, 6);
  for (const slot of data.todaySlots) assert.equal(slot.date, '2026-09-07');
  assert.ok(data.recentLogs.length <= 8);
  for (const log of data.recentLogs) assert.deepEqual(Object.keys(log).sort(), ['details', 'id', 'timestamp', 'userName']);
});

test('giáo viên nhận 5 ca sắp dạy và đúng tiến độ, không ghi bảng lương khi tải lại', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const slots = await repo.getScheduleSlotsByTeacherId(teacherUser.id);
  const payroll = await new TuitionPayrollService(repo).calculateTeacherPayroll(teacherUser.id, '2026-09');
  const save = t.mock.method(repo, 'savePayrollRecord');
  const update = t.mock.method(repo, 'updatePayrollRecord');
  const result = await teacherOverview(authed(teacherUrl + '?teacherId=GV002', {}, teacherUser));
  assert.equal(result.status, 200);
  const data = await result.json();
  assert.equal(save.mock.callCount() + update.mock.callCount(), 0);
  assert.equal(data.netSalary, payroll.netSalary);
  assert.equal(data.totalSlots, slots.length);
  assert.equal(data.completedSlots, slots.filter(s => s.status === 'Đã hoàn thành').length);
  assert.equal(data.slots.length, 5);
  for (const slot of data.slots) {
    assert.ok(slot.date >= '2026-09-07');
    assert.equal(slot.status, 'Đã lên lịch');
    assert.ok(slots.some(s => s.id === slot.id));
  }
  const allowed = await getTeacherClassIds(teacherUser.id);
  assert.ok(data.requests.length <= 4);
  for (const request of data.requests) assert.ok(allowed.has(request.classId));
});

test('thống kê quản trị và thu nhập giáo viên yêu cầu đúng vai trò', async () => {
  assert.equal((await adminOverview(authed(adminUrl, {}, teacherUser))).status, 403);
  assert.equal((await adminOverview(authed(adminUrl, {}, studentUser))).status, 403);
  assert.equal((await teacherOverview(authed(teacherUrl, {}, studentUser))).status, 403);
});
