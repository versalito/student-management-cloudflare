import { attendanceTotals } from '@/utils/attendanceTotals';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ScheduleChangedError } from '../IRepository';
import type { AttendanceRecord, StudentCheckinResult } from '@/types/attendance';
import { mapAttendanceRecordFromDb, mapAttendanceRecordToDb } from './mappers';

export class SupabaseAttendanceRepo {
  constructor(private getClient: () => SupabaseClient | null) {}

  public async getAttendanceBySlotId(slotId: string): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // getAttendanceBySlotId(slotId);

    try {
      const { data, error } = await client
        .from('attendance_records')
        .select('*')
        .eq('schedule_slot_id', slotId);

      if (error) {
        throw new Error(error.message);
      }
      return (data || []).map(mapAttendanceRecordFromDb);
    } catch (err) {
      throw err;
    }
  }

  public async getAttendanceSummary(studentId: string) {
    const client = this.getClient();
    if (!client) throw new Error('Supabase client is not configured.');
    // Read status only. Never send the detailed register to the dashboard.
    const statuses: { status: string }[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from('attendance_records').select('status')
        .eq('student_id', studentId).order('date', { ascending: false }).order('id')
        .range(offset, offset + 499);
      if (error) throw new Error(error.message);
      statuses.push(...(data || []));
      if (!data || data.length < 500) return attendanceTotals(statuses);
    }
  }

  public async getAttendancePage(studentId: string, offset: number, size: number) {
    const client = this.getClient();
    if (!client) throw new Error('Supabase client is not configured.');
    const { data, error } = await client.from('attendance_records')
      .select('id,schedule_slot_id,class_id,student_id,date,status,checkin_time,note')
      .eq('student_id', studentId).order('date', { ascending: false }).order('id')
      .range(offset, offset + size - 1);
    if (error) throw new Error(error.message);
    return (data || []).map(mapAttendanceRecordFromDb);
  }

  public async getAttendanceByStudentId(studentId: string, range?: { from: string; to: string }): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // getAttendanceByStudentId(studentId);

    // Lọc theo ngày tại DB cho luồng cập nhật liên tục. Với lịch sử dài,
    // đọc từng trang thay vì mất các bản ghi vượt giới hạn trả về của PostgREST.
    const records: AttendanceRecord[] = [];
    const pageSize = 500;
    while (true) {
      let query = client.from('attendance_records').select('*').eq('student_id', studentId);
      if (range) query = query.gte('date', range.from).lte('date', range.to);
      const { data, error } = await query
        .order('date', { ascending: false }).order('id')
        .range(records.length, records.length + pageSize - 1);
      if (error) throw new Error(error.message);
      records.push(...(data || []).map(mapAttendanceRecordFromDb));
      if (!data || data.length < pageSize) return records;
    }
  }

  public async getAttendanceByClassId(classId: string): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // getAttendanceByClassId(classId);

    try {
      const { data, error } = await client
        .from('attendance_records')
        .select('*')
        .eq('class_id', classId);

      if (error) {
        throw new Error(error.message);
      }
      return (data || []).map(mapAttendanceRecordFromDb);
    } catch (err) {
      throw err;
    }
  }

  public async getAttendanceByDate(date: string): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // getAttendanceByDate(date);

    const records: AttendanceRecord[] = [];
    const pageSize = 500;
    while (true) {
      const { data, error } = await client.from('attendance_records').select('*')
        .eq('date', date).order('id').range(records.length, records.length + pageSize - 1);
      if (error) throw new Error(error.message);
      records.push(...(data || []).map(mapAttendanceRecordFromDb));
      if (!data || data.length < pageSize) return records;
    }
  }

  /**
   * Đọc sổ điểm danh của cả tháng bằng một query (`date >= đầu tháng`, `< đầu tháng sau`).
   *
   * Bản cũ lặp từng lớp và gọi `getAttendanceByClassId`, tức N+1 round trip cho
   * bảng thống kê chuyên cần.
   */
  public async getAttendanceByMonth(month: string): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");

    const [yearStr, monthStr] = month.split('-');
    const year = Number(yearStr);
    const mon = Number(monthStr);
    const start = `${month}-01`;
    const nextStart = mon === 12
      ? `${year + 1}-01-01`
      : `${year}-${String(mon + 1).padStart(2, '0')}-01`;

    const { data, error } = await client
      .from('attendance_records')
      .select('*')
      .gte('date', start)
      .lt('date', nextStart);
    if (error) throw new Error(error.message);
    return (data || []).map(mapAttendanceRecordFromDb);
  }

  public async insertStudentCheckin(record: AttendanceRecord): Promise<StudentCheckinResult> {
    const client = this.getClient();
    if (!client) throw new Error('Supabase Cloud client is not configured.');

    const row = mapAttendanceRecordToDb(record);
    const rpc = await client.rpc('checkin_student_session', { p_record: row });
    if (!rpc.error) {
      if (rpc.data === true) return 'settled';
      if (rpc.data === false) return 'duplicate';
      throw new Error('Phản hồi điểm danh không hợp lệ.');
    }
    // Chỉ dùng luồng cũ khi PostgREST chưa thấy RPC. Không thử ghi lần hai
    // sau lỗi mạng hoặc lỗi giữa giao dịch.
    if (rpc.error.code === '40001') throw new ScheduleChangedError('Lịch đã thay đổi, vui lòng tải lại trước khi điểm danh.');
    if (rpc.error.code !== 'PGRST202') throw new Error(rpc.error.message);

    let { error } = await client.from('attendance_records').insert(row);
    if (error?.message.includes('schema cache')) {
      delete row.original_slot_id;
      delete row.makeup_reason;
      delete row.method;
      ({ error } = await client.from('attendance_records').insert(row));
    }
    if (error?.code === '23505') return 'duplicate';
    if (error) throw new Error(error.message);
    return 'inserted';
  }

  public async saveAttendanceRecord(record: AttendanceRecord): Promise<AttendanceRecord> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // saveAttendanceRecord(record);

    try {
      const row = mapAttendanceRecordToDb(record);
      let res = await client
        .from('attendance_records')
        .upsert(row, { onConflict: 'schedule_slot_id,student_id' });

      if (res.error && res.error.message && res.error.message.includes('schema cache')) {
        // Fallback tương thích nếu bảng Supabase chưa chạy migration các cột mới
        const compatRow = { ...row };
        delete compatRow.original_slot_id;
        delete compatRow.makeup_reason;
        delete compatRow.method;
        res = await client.from('attendance_records').upsert(compatRow, { onConflict: 'schedule_slot_id,student_id' });
      }

      if (res.error) {
        throw new Error(res.error.message);
      }
      return record;
    } catch (err) {
      throw err;
    }
  }

  public async saveAttendanceBatch(records: AttendanceRecord[]): Promise<AttendanceRecord[]> {
    const client = this.getClient();
    if (!client) throw new Error("Supabase Cloud client is not configured. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local"); // saveAttendanceBatch(records);

    try {
      const rows = records.map(mapAttendanceRecordToDb);
      const { error } = await client
        .from('attendance_records')
        .upsert(rows, { onConflict: 'schedule_slot_id,student_id' });

      if (error) {
        throw new Error(error.message);
      }
      return records;
    } catch (err) {
      throw err;
    }
  }

}
