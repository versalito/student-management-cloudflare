import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ScheduleChangedError } from '../src/repositories/IRepository';
import { SupabaseAttendanceRepo } from '../src/repositories/supabase/SupabaseAttendanceRepo';
import { SupabaseClassRepo } from '../src/repositories/supabase/SupabaseClassRepo';
import type { AttendanceRecord } from '../src/types/attendance';

const record: AttendanceRecord = {
  id: 'ATT', studentId: 'ST', scheduleSlotId: 'SLOT', classId: 'CLS', date: '2026-12-21',
  status: 'Có mặt', checkinTime: '08:00', method: 'STUDENT_QUICK',
  updatedBy: 'ST', updatedAt: '2026-12-21T01:00:00Z',
};
const update = {
  studentId: 'ST', classId: 'CLS', wasEnrolled: true,
  previous: [{ sectionId: 'AM', scheduleDays: [2] }],
  desired: [{ sectionId: 'PM', scheduleDays: [4] }],
};
const mockClient = (client: object) => () => client as SupabaseClient;

it('RPC điểm danh trả kết quả đã xử lý hoặc trùng, không ghi lần hai', async () => {
  for (const data of [true, false, null]) {
    const repo = new SupabaseAttendanceRepo(mockClient({
      rpc(name: string, args: { p_record: Record<string, unknown> }) {
        assert.equal(name, 'checkin_student_session');
        assert.equal(args.p_record.schedule_slot_id, 'SLOT');
        assert.equal(args.p_record.student_id, 'ST');
        assert.equal(args.p_record.method, 'STUDENT_QUICK');
        return { data, error: null };
      },
    }));
    const result = repo.insertStudentCheckin(record);
    if (data === null) await assert.rejects(result, /không hợp lệ/);
    else assert.equal(await result, data ? 'settled' : 'duplicate');
  }
});

it('chỉ dùng insert cũ khi PostgREST báo thiếu RPC và phân biệt bản ghi trùng', async () => {
  for (const duplicate of [false, true]) {
    let writes = 0;
    const repo = new SupabaseAttendanceRepo(mockClient({
      rpc: () => ({ error: { code: 'PGRST202' } }),
      from(table: string) {
        assert.equal(table, 'attendance_records');
        return {
          insert(row: { student_id: string }) {
            assert.equal(row.student_id, 'ST');
            writes++;
            return { error: duplicate ? { code: '23505', message: 'duplicate' } : null };
          },
        };
      },
    }));
    assert.equal(await repo.insertStudentCheckin(record), duplicate ? 'duplicate' : 'inserted');
    assert.equal(writes, 1);
  }
});

it('RPC lưu lịch nhận đủ lịch cũ và lịch mới để đối chiếu', async () => {
  const repo = new SupabaseClassRepo(mockClient({
    rpc(name: string, args: unknown) {
      assert.equal(name, 'save_student_schedule');
      assert.deepEqual(args, {
        p_class_id: 'CLS', p_student_id: 'ST', p_was_enrolled: true,
        p_previous: update.previous, p_desired: update.desired,
      });
      return { error: null };
    },
  }));
  await repo.saveStudentSchedule(update);
});

it('xung đột lịch hoặc lỗi giao dịch không được ghi lại bằng luồng cũ', async () => {
  for (const code of ['40001', 'XX000']) {
    const client = mockClient({ rpc: () => ({ error: { code, message: 'write failed' } }) });
    const expected = code === '40001' ? ScheduleChangedError : /write failed/;
    await assert.rejects(new SupabaseAttendanceRepo(client).insertStudentCheckin(record), expected);
    await assert.rejects(new SupabaseClassRepo(client).saveStudentSchedule(update), expected);
  }
});

it('điểm danh theo ngày lấy đủ hơn 1.000 dòng theo thứ tự id', async () => {
  const rows = Array.from({ length: 1003 }, (_, i) => ({ id: String(i) }));
  const ranges: number[][] = [];
  const query = {
    from: () => query, select: () => query,
    eq(key: string, value: string) {
      assert.deepEqual([key, value], ['date', record.date]);
      return query;
    },
    order(key: string) {
      assert.equal(key, 'id');
      return query;
    },
    range(start: number, end: number) {
      ranges.push([start, end]);
      return { data: rows.slice(start, end + 1), error: null };
    },
  };
  const result = await new SupabaseAttendanceRepo(mockClient(query)).getAttendanceByDate(record.date);
  assert.deepEqual(result.map(r => r.id), rows.map(r => r.id));
  assert.deepEqual(ranges, [[0, 499], [500, 999], [1000, 1499]]);
});
