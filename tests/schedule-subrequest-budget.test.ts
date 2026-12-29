import { AsyncLocalStorage } from 'node:async_hooks';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { LocalRepository } from '../src/repositories/LocalRepository';
import { SupabaseScheduleRepo } from '../src/repositories/supabase/SupabaseScheduleRepo';
import { POST as createClass } from '../src/app/api/classes/route';
import { POST as bulkGenerate } from '../src/app/api/schedule/bulk-generate/route';
import { POST as bulkUpdateFuture } from '../src/app/api/schedule/bulk-update-future/route';
import { POST as bulkDailyAction } from '../src/app/api/schedule/bulk-daily-action/route';
import type { ScheduleSlot } from '../src/types/schedule';
import { getTodayDateStr, shiftDate } from '../src/utils/date';
import { authed } from './helpers/auth';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Đo trên LocalRepository: mỗi lời gọi repo được quy đổi ra số request HTTP mà
 * bản Supabase thực hiện cho cùng lời gọi (theo code trong
 * src/repositories/supabase). Đây là số đo local, không thay cho log production.
 */
const FREE_PLAN_SUBREQUESTS = 50;
type Call = { method: string; args: unknown[]; result: unknown };
const calls: Call[] = [];
const restore: (() => void)[] = [];

const supabaseCost: Record<string, (call: Call) => number> = {
  getScheduleSlotsForUpdate: c => Math.floor((c.result as unknown[]).length / 1000) + 1,
  getAllScheduleSlots: c => Math.floor((c.result as unknown[]).length / 1000) + 1,
  createScheduleSlotsBatch: c => Math.ceil((c.args[0] as unknown[]).length / 500),
  updateScheduleSlotsBatch: c => Math.ceil((c.args[0] as unknown[]).length / 500),
  createClassSections: c => ((c.args[0] as unknown[]).length ? 1 : 0),
  // Một lượt dò mã ≥ 5 chữ số rồi đọc nhóm 4 chữ số.
  getMaxScheduleSlotNumber: () => 2,
  createClassSection: () => 2,
};
const subrequests = () => calls.reduce((sum, call) => sum + (supabaseCost[call.method]?.(call) ?? 1), 0);
const count = (method: string) => calls.filter(c => c.method === method).length;

// Lời gọi lồng bên trong LocalRepository không phải request riêng của Supabase.
const nested = new AsyncLocalStorage<true>();
before(() => {
  const target = repo as unknown as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(LocalRepository.prototype)) {
    const original = target[name];
    if (typeof original !== 'function' || original.constructor.name !== 'AsyncFunction') continue;
    target[name] = (...args: unknown[]) => {
      const invoke = () => (original as (...a: unknown[]) => unknown).apply(repo, args);
      if (nested.getStore()) return invoke();
      return nested.run(true, async () => {
        const result = await invoke();
        calls.push({ method: name, args, result });
        return result;
      });
    };
    restore.push(() => { delete target[name]; });
  }
});
after(() => restore.forEach(fn => fn()));

const post = (handler: (req: Request) => Promise<Response>, url: string, body: unknown) =>
  handler(authed('http://localhost' + url, { method: 'POST', body: JSON.stringify(body) }));

/** Số buổi kỳ vọng: đếm ngày trong khoảng có thứ thuộc `days` (2..8). */
function expectedDates(start: string, end: string, days: number[]) {
  let total = 0;
  for (let d = start; d <= end; d = shiftDate(d, 1)) {
    const js = new Date(d + 'T00:00:00Z').getUTCDay();
    if (days.includes(js === 0 ? 8 : js + 1)) total++;
  }
  return total;
}

describe('Tạo lịch nhiều giáo viên: số subrequest và dữ liệu', () => {
  const shifts = [
    { startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4, 6] },
    { startTime: '13:30', endTime: '15:30', scheduleDays: [2, 4, 6] },
    { startTime: '18:30', endTime: '20:30', scheduleDays: [3, 5, 7] },
  ];

  for (const teacherCount of [7, 20, 50]) {
    it(`${teacherCount} giáo viên × 3 ca, sinh lịch 3 tháng`, async () => {
      const teacherIds: string[] = [];
      for (let i = 1; i <= teacherCount; i++) {
        const id = `GV_LOAD_${teacherCount}_${i}`;
        teacherIds.push(id);
        await repo.createTeacher({ id, name: 'GV ' + i, phone: '0900', specialty: 'Vẽ', hourlyRate: 150000, ratePerSession: 150000, status: 'Đang dạy', assignedClassIds: [], createdAt: '' });
      }
      const sections = teacherIds.flatMap(teacherId => shifts.map(s => ({ ...s, teacherId })));

      calls.length = 0;
      const res = await post(createClass, '/api/classes', {
        name: `Room ${teacherCount} – Học Chì`, subject: 'Hình họa', teacherId: teacherIds[0],
        startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4, 6], sections, generateMonths: 3,
      });
      const data = await res.json();
      assert.equal(res.status, 200, data.error);
      const used = subrequests();
      assert.ok(used < FREE_PLAN_SUBREQUESTS, `${teacherCount} GV dùng ${used} subrequest`);
      for (const perEntity of ['getTeacherById', 'updateTeacher', 'createClassSection', 'getAllScheduleSlots', 'createScheduleSlot', 'updateScheduleSlot']) {
        assert.equal(count(perEntity), 0, perEntity + ' không được gọi trong vòng lặp');
      }

      const classId = data.class.id as string;
      const startDate = new Date().toISOString().split('T')[0];
      const endObj = new Date();
      endObj.setMonth(endObj.getMonth() + 3);
      const endDate = endObj.toISOString().split('T')[0];
      const perShift = shifts.map(s => expectedDates(startDate, endDate, s.scheduleDays));
      const expected = teacherCount * perShift.reduce((a, b) => a + b, 0);
      assert.equal(data.bulkScheduleResult.summary.conflictCount, 0, 'ca song song của giáo viên khác không phải xung đột');
      assert.equal(data.bulkScheduleResult.summary.createdCount, expected);

      const stored = await repo.getScheduleSlotsForUpdate({ classId });
      assert.equal(stored.length, expected);
      assert.equal(new Set(stored.map(s => s.id)).size, expected, 'mã buổi không trùng');
      const classSections = await repo.getClassSections(classId);
      assert.equal(classSections.length, teacherCount * 3);
      for (const sec of classSections) {
        const own = stored.filter(s => s.sectionId === sec.id);
        assert.ok(own.every(s => s.teacherId === sec.teacherId && s.startTime === sec.startTime));
      }

      // Thử lại cùng khoảng ngày: không tạo trùng, vẫn trong ngân sách.
      calls.length = 0;
      const retry = await post(bulkGenerate, '/api/schedule/bulk-generate', { classIds: [classId], startDate, endDate });
      const again = await retry.json();
      assert.equal(again.summary.createdCount, 0);
      assert.equal(again.summary.skippedCount, expected);
      assert.equal(count('getMaxScheduleSlotNumber'), 0, 'không cần cấp mã khi không có buổi mới');
      assert.ok(subrequests() < FREE_PLAN_SUBREQUESTS);
      assert.equal((await repo.getScheduleSlotsForUpdate({ classId })).length, expected);
    });
  }

  it('ghi đè lịch không sửa buổi đã hoàn thành', async () => {
    const [cls] = (await repo.getAllClasses()).filter(c => c.name === 'Room 7 – Học Chì');
    const slots = await repo.getScheduleSlotsForUpdate({ classId: cls.id });
    const done = { ...slots[0], status: 'Đã hoàn thành' as const, checkinTime: '08:01' };
    await repo.updateScheduleSlotsBatch([done]);
    const res = await post(bulkGenerate, '/api/schedule/bulk-generate', {
      classIds: [cls.id], startDate: done.date, endDate: done.date, startTime: '09:00', endTime: '11:00', overwriteExisting: true,
    });
    assert.equal(res.status, 200);
    const after = await repo.getScheduleSlotById(done.id);
    assert.equal(after?.status, 'Đã hoàn thành');
    assert.equal(after?.startTime, done.startTime);
    assert.equal(after?.checkinTime, '08:01');
  });
});

describe('Đổi lịch hàng loạt: nạp sẵn, ghi lô, bảo vệ buổi đã hoàn thành', () => {
  const today = getTodayDateStr();
  const base = (id: string, date: string, extra: Partial<ScheduleSlot> = {}): ScheduleSlot => ({
    id, classId: 'CLS_FUTURE_90', teacherId: 'GV001', date, shiftId: 1, startTime: '08:00',
    endTime: '10:00', subject: 'Hình họa', status: 'Đã lên lịch', ...extra,
  });

  it('bulk-update-future 90 buổi sắp tới + 1 buổi đã hoàn thành', async () => {
    await repo.createClass({ id: 'CLS_FUTURE_90', name: 'Lớp 90', subject: 'Hình họa', teacherId: 'GV001', studentIds: [], tuitionFee: 0, scheduleDays: [2], status: 'Đang mở' });
    const slots = Array.from({ length: 90 }, (_, i) => base('SCH_F90_' + i, shiftDate(today, i + 1)));
    slots.push(base('SCH_F90_DONE', today, { status: 'Đã hoàn thành', checkinTime: '08:00', checkoutTime: '10:00' }));
    await repo.createScheduleSlotsBatch(slots);

    calls.length = 0;
    const res = await post(bulkUpdateFuture, '/api/schedule/bulk-update-future', {
      classId: 'CLS_FUTURE_90', fromDate: today, targetTeacherId: 'GV002', targetShiftId: 2,
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.updatedCount, 90);
    assert.equal(data.protectedCount, 1);
    assert.equal(count('getAllScheduleSlots'), 0);
    assert.equal(count('updateScheduleSlot'), 0);
    assert.equal(count('getScheduleSlotsForUpdate'), 1);
    assert.equal(count('updateScheduleSlotsBatch'), 1);
    assert.ok(subrequests() <= 6, 'đo được ' + subrequests());

    const done = await repo.getScheduleSlotById('SCH_F90_DONE');
    assert.equal(done?.teacherId, 'GV001');
    assert.equal(done?.shiftId, 1);
    assert.equal(done?.checkoutTime, '10:00');
    const moved = await repo.getScheduleSlotsForUpdate({ classId: 'CLS_FUTURE_90', dateFrom: shiftDate(today, 1) });
    assert.ok(moved.every(s => s.teacherId === 'GV002' && s.shiftId === 2));
  });

  it('bulk-daily-action: hủy và dời ngày không động tới buổi đã hoàn thành', async () => {
    const day = shiftDate(today, 200);
    const target = shiftDate(today, 201);
    await repo.createClass({ id: 'CLS_DAY', name: 'Lớp ngày', subject: 'Vẽ', teacherId: 'GV001', studentIds: [], tuitionFee: 0, scheduleDays: [2], status: 'Đang mở' });
    // 30 ca song song, mỗi ca một giáo viên khác nhau.
    const daySlots = Array.from({ length: 30 }, (_, i) =>
      base('SCH_DAY_' + i, day, { classId: 'CLS_DAY', sectionId: 'SEC_DAY_' + i, teacherId: 'GV_DAY_' + i }));
    daySlots.push(base('SCH_DAY_DONE', day, { classId: 'CLS_DAY', status: 'Đã hoàn thành' }));
    await repo.createScheduleSlotsBatch(daySlots);

    calls.length = 0;
    let res = await post(bulkDailyAction, '/api/schedule/bulk-daily-action', { currentDate: day, action: 'RESCHEDULE_DAY', targetDate: target });
    let data = await res.json();
    assert.equal(data.affectedCount, 30);
    assert.equal(count('getAllScheduleSlots') + count('updateScheduleSlot'), 0);
    assert.equal(count('getScheduleSlotsForUpdate'), 2);
    assert.equal(count('updateScheduleSlotsBatch'), 1);
    assert.equal((await repo.getScheduleSlotById('SCH_DAY_DONE'))?.date, day);

    calls.length = 0;
    res = await post(bulkDailyAction, '/api/schedule/bulk-daily-action', { currentDate: target, action: 'CANCEL_DAY' });
    data = await res.json();
    assert.equal(data.affectedCount, 30);
    assert.equal(count('updateScheduleSlot'), 0);
    const cancelled = await repo.getScheduleSlotsForUpdate({ date: target });
    assert.ok(cancelled.every(s => s.status === 'Đã hủy'));
    assert.equal((await repo.getScheduleSlotById('SCH_DAY_DONE'))?.status, 'Đã hoàn thành');
  });
});

/** Fake PostgREST: ghi lại từng request (mỗi lần `await` builder là một subrequest). */
function fakeClient(rows: Record<string, unknown>[]) {
  const requests: { op: string; range?: [number, number]; size?: number }[] = [];
  const from = () => {
    const state: { op: string; range?: [number, number]; size?: number } = { op: 'select' };
    const builder: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'gte', 'lte', 'in', 'neq', 'order', 'like', 'filter', 'limit']) {
      builder[name] = () => builder;
    }
    builder.range = (start: number, end: number) => { state.range = [start, end]; return builder; };
    builder.insert = (payload: unknown[]) => { state.op = 'insert'; state.size = payload.length; return builder; };
    builder.upsert = (payload: unknown[]) => { state.op = 'upsert'; state.size = payload.length; return builder; };
    builder.then = (resolve: (v: unknown) => void) => {
      requests.push({ ...state });
      const data = state.range ? rows.slice(state.range[0], state.range[1] + 1) : [];
      resolve({ data, error: null });
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, requests };
}

describe('Supabase: phân trang đọc và chia lô ghi buổi học', () => {
  const row = (i: number) => ({ id: 'SCH' + String(i).padStart(5, '0'), class_id: 'C', date: '2026-12-01', status: 'Đã lên lịch' });

  it('đọc đủ 2.500 buổi qua 3 trang thay vì bị cắt ở 1.000 dòng', async () => {
    const { client, requests } = fakeClient(Array.from({ length: 2500 }, (_, i) => row(i)));
    const scheduleRepo = new SupabaseScheduleRepo(() => client, async () => []);
    const slots = await scheduleRepo.getScheduleSlotsForUpdate({ classIds: ['C'] });
    assert.equal(slots.length, 2500);
    assert.deepEqual(requests.map(r => r.range), [[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('chia 1.200 buổi mới thành 3 lần chèn', async () => {
    const { client, requests } = fakeClient([]);
    const scheduleRepo = new SupabaseScheduleRepo(() => client, async () => []);
    const slots = Array.from({ length: 1200 }, (_, i) => ({
      id: 'SCH' + i, classId: 'C', teacherId: 'GV', date: '2026-12-01', shiftId: 1, startTime: '08:00', endTime: '10:00',
      subject: 'Vẽ', status: 'Đã lên lịch' as const,
    }));
    await scheduleRepo.createScheduleSlotsBatch(slots);
    assert.deepEqual(requests.map(r => [r.op, r.size]), [['insert', 500], ['insert', 500], ['insert', 200]]);
  });
});
