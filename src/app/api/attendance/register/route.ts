import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { repo } from '@/repositories';
import { attendanceClassIds, buildRoster, pendingRecord } from '@/services/AttendanceRosterService';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { getTodayDateStr } from '@/utils/date';

export const dynamic = 'force-dynamic';

/** Một lần tải cho cả ngày, kể cả khi chọn nhiều ca. */
export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER']);
  if (auth.response) return auth.response;
  const teacherId = auth.user.role === 'TEACHER' ? auth.user.id : undefined;
  const query = new URL(request.url).searchParams;
  const slotId = query.get('slotId');
  const classId = query.get('classId');
  let date = query.get('date');
  const parsed = date ? new Date(date + 'T00:00:00Z') : null;
  if (parsed && (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)) {
    return NextResponse.json({ error: 'Ngày không hợp lệ' }, { status: 400 });
  }

  try {
    // Liên kết từ bảng trực tiếp có thể trỏ đến một ca qua đêm.
    if (!date && slotId && slotId !== 'ALL') {
      const linked = await repo.getScheduleSlotById(slotId);
      if (linked && (!teacherId || linked.teacherId === teacherId)) date = linked.date;
    }
    if (!date && teacherId && classId && !slotId) {
      const nextSlots = await repo.getScheduleSlotsQuery({
        teacherId, classId, dateFrom: getTodayDateStr(), excludeCancelled: true,
      });
      date = nextSlots.filter(s => s.status !== 'Đổi lịch').map(s => s.date).sort()[0];
    }
    date ||= getTodayDateStr();
    const [classes, sections, stored, swaps] = await Promise.all([
      repo.getAllClasses(), repo.getAllClassSections(), repo.getAttendanceByDate(date),
      repo.getSlotSwaps({ date, status: 'ACTIVE' }),
    ]);
    const allowed = attendanceClassIds(classes, sections, teacherId);
    // Cần các ca khác trong ngày để xử lý đổi ca giữa các giáo viên.
    const { slots: daySlots } = await loadScheduleView({ date }, { classes, sections, teachers: [] });
    const byId = new Map(daySlots.map(s => [s.id, s]));
    const slots = daySlots.filter(s => s.status !== 'Đã hủy' && s.status !== 'Đổi lịch' &&
      allowed.has(s.classId) && (!teacherId || s.teacherId === teacherId) &&
      (teacherId || !classId || s.classId === classId));
    const selected = slots.find(s => s.id === slotId)?.id ||
      (!slots.length ? '' : !teacherId || (slotId === 'ALL' && slots.length > 1) ? 'ALL' :
        slots.find(s => s.classId === classId)?.id || slots[0].id);
    const visible = slots.filter(s => selected === 'ALL' || s.id === selected);
    const bookings = visible.length ? await repo.getSessionBookings({
      slotIds: visible.map(s => s.id), statuses: ['Đã đăng ký', 'Đã học'],
    }) : [];
    const records = visible.flatMap(slot => {
      const roster = buildRoster(slot, classes.find(c => c.id === slot.classId) ?? null,
        sections.filter(sec => sec.classId === slot.classId), swaps, bookings, byId);
      const saved = stored.filter(r => r.scheduleSlotId === slot.id && r.classId === slot.classId);
      for (const row of saved) roster.delete(row.studentId);
      return [...saved, ...Array.from(roster, id => pendingRecord(slot, id))];
    });
    const people = await repo.getStudentsByIds([...new Set(records.map(r => r.studentId))]);
    const students = people.map(({ id, name, gradeLevel, examBlock, targetUniversity,
      customUniversity, remainingSessions, totalSessionsInMonth, absentSessionsInMonth }) =>
      teacherId ? { id, name } : { id, name, gradeLevel, examBlock, targetUniversity,
        customUniversity, remainingSessions, totalSessionsInMonth, absentSessionsInMonth });
    return NextResponse.json({
      date, selected, records, students,
      slots: slots.map(({ id, classId, className, date, subject, shiftId, startTime, endTime }) =>
        ({ id, classId, className, date, subject, shiftId, startTime, endTime })),
      classes: teacherId ? [] : classes.map(({ id, name }) => ({ id, name })),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Không tải được sổ điểm danh' }, { status: 500 });
  }
}
