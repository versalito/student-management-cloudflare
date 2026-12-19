import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { repo } from '@/repositories';
import { getTodayDateStr } from '@/utils/date';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { pendingRecord } from '@/services/AttendanceRosterService';

export const dynamic = 'force-dynamic';
const pageSize = 25;

export async function GET(request: Request) {
  const auth = await authenticate(request, ['STUDENT']);
  if (auth.response) return auth.response;
  const studentId = auth.user.id;
  const page = Number(new URL(request.url).searchParams.get('page') || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return NextResponse.json({ error: 'Số trang không hợp lệ' }, { status: 400 });
  }
  const date = getTodayDateStr();
  try {
    const [records, totals, classes, today] = await Promise.all([
      repo.getAttendancePage(studentId, (page - 1) * pageSize, pageSize),
      repo.getAttendanceSummary(studentId),
      repo.getAllClasses(),
      page === 1 ? repo.getAttendanceByStudentId(studentId, { from: date, to: date }) : [],
    ]);
    const names = new Map(classes.map(cls => [cls.id, cls.name]));
    const [view, past] = await Promise.all([
      page === 1 ? loadScheduleView({ studentId, date }, { classes }) : { slots: [] },
      records.length ? repo.getScheduleSlotsQuery({ ids: records.map(r => r.scheduleSlotId) }) : [],
    ]);
    const times = new Map([...past, ...view.slots].map(slot => [slot.id, slot]));
    const seen = new Set(today.map(r => r.scheduleSlotId));
    const pending = view.slots.filter(s => !seen.has(s.id)).map(s => pendingRecord(s, studentId));
    return NextResponse.json({
      totals, pageSize,
      records: [...pending, ...records].map(row => {
        const slot = times.get(row.scheduleSlotId);
        return {
          id: row.id, date: row.date, classId: row.classId, className: names.get(row.classId),
          scheduleSlotId: row.scheduleSlotId, status: row.status, note: row.note,
          checkinTime: 'checkinTime' in row ? row.checkinTime : undefined,
          startTime: slot?.startTime, endTime: slot?.endTime,
        };
      }),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Chưa tải được lịch sử điểm danh.' }, { status: 500 });
  }
}
