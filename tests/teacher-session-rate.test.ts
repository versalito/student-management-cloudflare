import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { PUT as putTeacher, POST as postTeacher } from '../src/app/api/teachers/route';
import { LedgerService } from '../src/services/LedgerService';
import { monthRange, TuitionPayrollService } from '../src/services/TuitionPayrollService';
import { overlappingSlots, payableSlots, parseSessionRate } from '../src/utils/teacherPay';
import type { ScheduleSlot } from '../src/types/schedule';
import { authed } from './helpers/auth';

const payroll = new TuitionPayrollService(repo);
const put = (body: Record<string, unknown>) =>
  putTeacher(authed('http://localhost/api/teachers', { method: 'PUT', body: JSON.stringify(body) }));
const slot = (id: string, teacherId: string, date: string, status: ScheduleSlot['status'], extra: Partial<ScheduleSlot> = {}): ScheduleSlot => ({
  id, classId: 'CLS_PAY', teacherId, date, shiftId: 1, startTime: '08:00', endTime: '10:00',
  subject: 'Vẽ', status, ...extra,
});
const teacher = (id: string, rates: { ratePerSession?: number; hourlyRate: number }) => repo.createTeacher({
  id, name: 'GV ' + id, phone: '0900', specialty: 'Vẽ', status: 'Đang dạy', assignedClassIds: [], createdAt: '', ...rates,
});
/** Tạo n buổi hoàn thành trong tháng, kèm một buổi hủy và một buổi chưa hoàn thành. */
async function sessions(teacherId: string, month: string, n: number) {
  const slots = Array.from({ length: n }, (_, i) =>
    slot(`SCH_${teacherId}_${month}_${i}`, teacherId, `${month}-${String(i + 1).padStart(2, '0')}`, 'Đã hoàn thành'));
  slots.push(slot(`SCH_${teacherId}_${month}_X`, teacherId, `${month}-20`, 'Đã hủy'));
  slots.push(slot(`SCH_${teacherId}_${month}_S`, teacherId, `${month}-21`, 'Đã lên lịch'));
  await repo.createScheduleSlotsBatch(slots);
}

describe('Khoảng ngày của tháng', () => {
  it('dùng đúng ngày cuối tháng (kiểu date của PostgreSQL)', () => {
    assert.deepEqual(monthRange('2028-02'), { dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    assert.deepEqual(monthRange('2027-02'), { dateFrom: '2027-02-01', dateTo: '2027-02-28' });
    assert.deepEqual(monthRange('2026-11'), { dateFrom: '2026-11-01', dateTo: '2026-11-30' });
    assert.deepEqual(monthRange('2026-12'), { dateFrom: '2026-12-01', dateTo: '2026-12-31' });
    assert.throws(() => monthRange('2026-13'));
    assert.throws(() => monthRange('2026-1'));
  });
});

describe('Đơn giá đ/ca thống nhất từ form đến bảng lương', () => {
  before(async () => {
    await repo.createClass({ id: 'CLS_PAY', name: 'Lớp lương', subject: 'Vẽ', teacherId: 'GV001', studentIds: [], tuitionFee: 0, scheduleDays: [2], status: 'Đang mở' });
  });

  for (const [n, gross] of [[1, 150000], [3, 450000], [10, 1500000]] as const) {
    it(`${n} ca hoàn thành × 150.000đ = ${gross.toLocaleString('vi-VN')}đ trước thưởng`, async () => {
      const id = 'GV_RATE_' + n;
      // Dữ liệu cũ lệch: ratePerSession là nguồn chính, hourlyRate cũ bị bỏ qua.
      await teacher(id, { ratePerSession: 150000, hourlyRate: 300000 });
      await sessions(id, '2031-03', n);
      const record = await payroll.calculateTeacherPayroll(id, '2031-03');
      assert.equal(record.totalSlots, n, 'ca hủy và ca chưa hoàn thành không được tính');
      assert.equal(record.grossSalary, gross);
      assert.equal(record.hourlyRate, 150000, 'bảng lương lưu đơn giá đ/ca của kỳ');
      assert.equal(record.bonus, 500000, 'giữ quy tắc thưởng');
      assert.equal(record.netSalary, gross + 500000);
      const sheet = (await LedgerService.getTeacherTimesheets('2031-03')).find(t => t.teacherId === id)!;
      assert.equal(sheet.totalSessions, n);
      assert.equal(sheet.ratePerSession, 150000);
      assert.equal(sheet.totalEarnings, gross);
    });
  }

  it('form cũ PUT hourlyRate:150000 → chi phí 3 ca = 450.000đ ở sổ chi phí, bảng công và bảng lương', async () => {
    const id = 'GV_LEGACY_FORM';
    await teacher(id, { ratePerSession: 250000, hourlyRate: 250000 });
    await sessions(id, '2031-04', 3);
    const res = await put({ id, name: 'GV cũ', specialty: 'Vẽ', phone: '0900', hourlyRate: 150000 });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.match(data.warning, /chưa chốt/);
    const saved = await repo.getTeacherById(id);
    assert.equal(saved?.ratePerSession, 150000);
    assert.equal(saved?.hourlyRate, 150000);

    const sheet = (await LedgerService.getTeacherTimesheets('2031-04')).find(t => t.teacherId === id)!;
    assert.equal(sheet.totalEarnings, 450000);
    const ledger = await LedgerService.calculateMonthlyLedger('2031-04');
    assert.equal(ledger.totalTeacherExpense, 450000);
    assert.equal((await payroll.calculateTeacherPayroll(id, '2031-04')).grossSalary, 450000);
  });

  it('kiểm tra đầu vào: giá âm, lẻ, chữ hoặc hai giá khác nhau bị từ chối và không ghi', async () => {
    const id = 'GV_LEGACY_FORM';
    for (const bad of [{ ratePerSession: -1 }, { ratePerSession: 1.5 }, { hourlyRate: 'abc' },
      { ratePerSession: 150000, hourlyRate: 250000 }, { ratePerSession: 60_000_000 }]) {
      const res = await put({ id, name: 'GV cũ', specialty: 'Vẽ', ...bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
    }
    assert.equal((await repo.getTeacherById(id))?.ratePerSession, 150000);
    // Không gửi giá thì giữ nguyên giá đang có.
    assert.equal((await put({ id, name: 'GV cũ đổi tên', specialty: 'Vẽ' })).status, 200);
    assert.equal((await repo.getTeacherById(id))?.ratePerSession, 150000);
    assert.deepEqual(parseSessionRate({ ratePerSession: '150000' }), { rate: 150000 });
  });

  it('tạo giáo viên mới: một mức đ/ca cho cả hai trường', async () => {
    const res = await postTeacher(authed('http://localhost/api/teachers', {
      method: 'POST', body: JSON.stringify({ name: 'GV Mới Giá', fastOnboarding: true, ratePerSession: 150000 }),
    }));
    assert.equal(res.status, 200);
    const created = (await repo.getAllTeachers()).find(t => t.name === 'GV Mới Giá');
    assert.equal(created?.ratePerSession, 150000);
    assert.equal(created?.hourlyRate, 150000);
  });

  it('kỳ đã chốt giữ đơn giá và tiền cũ khi đổi giá; kỳ chưa chốt dùng giá mới', async () => {
    const id = 'GV_CLOSED';
    await teacher(id, { ratePerSession: 150000, hourlyRate: 150000 });
    await sessions(id, '2031-05', 3);
    await sessions(id, '2031-06', 2);
    const may = await payroll.calculateTeacherPayroll(id, '2031-05');
    await payroll.finalizePayroll(may.id, 'CHỐT');

    assert.equal((await put({ id, name: 'GV chốt', specialty: 'Vẽ', ratePerSession: 200000 })).status, 200);
    // Thêm một buổi hoàn thành muộn vào kỳ đã chốt: không được làm đổi số đã chốt.
    await repo.createScheduleSlotsBatch([slot('SCH_LATE_MAY', id, '2031-05-25', 'Đã hoàn thành')]);

    const again = await payroll.calculateTeacherPayroll(id, '2031-05');
    assert.equal(again.grossSalary, 450000);
    assert.equal(again.hourlyRate, 150000);
    assert.equal(again.status, 'Đã chốt');
    const maySheet = (await LedgerService.getTeacherTimesheets('2031-05')).find(t => t.teacherId === id)!;
    assert.deepEqual([maySheet.totalSessions, maySheet.ratePerSession, maySheet.totalEarnings, maySheet.status],
      [3, 150000, 450000, 'ĐÃ_CHỐT']);
    const juneSheet = (await LedgerService.getTeacherTimesheets('2031-06')).find(t => t.teacherId === id)!;
    assert.deepEqual([juneSheet.totalSessions, juneSheet.ratePerSession, juneSheet.totalEarnings], [2, 200000, 400000]);
  });
});

describe('Không tính công hai lần ngoài ý muốn', () => {
  it('gộp bản sao đúng cùng giờ; buổi chỉ chồng một phần giờ vẫn tính và được báo', () => {
    const done = (id: string, extra: Partial<ScheduleSlot>) => slot(id, 'GV_DUP', '2031-07-01', 'Đã hoàn thành', extra);
    const slots = [
      done('A', { sectionId: 'S1' }),
      done('B', { sectionId: 'S2' }),                                        // bản sao cùng giờ, ca khác mã
      done('C', { sectionId: 'S3', startTime: '09:00', endTime: '11:00' }),  // chồng một phần
      done('D', { classId: 'CLS_OTHER' }),                                   // lớp khác: giữ quy tắc hiện hành
      done('E', { teacherId: 'GV_OTHER' }),                                  // giáo viên khác song song
    ];
    const paid = payableSlots(slots);
    assert.deepEqual(paid.map(s => s.id), ['A', 'C', 'D', 'E']);
    assert.deepEqual(overlappingSlots(paid).map(s => s.id), ['A', 'C']);
  });
});
