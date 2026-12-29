import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { repo } from '@/repositories';
import { attendanceClassIds } from '@/services/AttendanceRosterService';
import { isClosedPayroll, payrollForSessions } from '@/services/TuitionPayrollService';
import { payableSlots } from '@/utils/teacherPay';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { evaluateSlotWindow } from '@/services/StudentSessionService';
import { daysBetween, getNowTimeStr, getTodayDateStr, timeToMinutes } from '@/utils/date';

export const dynamic = 'force-dynamic';

async function loadOverview(teacherId: string) {
  const month = getTodayDateStr().slice(0, 7);
  const [classes, sections, requests, teacher, payroll] = await Promise.all([
    repo.getAllClasses(),
    repo.getAllClassSections(),
    repo.getAllRequests(),
    repo.getTeacherById(teacherId),
    repo.getPayrollByTeacherId(teacherId, month),
  ]);
  const allowed = attendanceClassIds(classes, sections, teacherId);
  const ownRequests = requests.filter(r => allowed.has(r.classId));
  // Tiến độ bao gồm mọi ca được phân công, chỉ gửi các ca sắp dạy tới trình duyệt.
  const { slots } = await loadScheduleView({ teacherId }, { classes, sections, teachers: [] });
  const today = getTodayDateStr();
  const completed = slots.filter(s => s.status === 'Đã hoàn thành');
  // Cùng quy tắc bảng lương: chỉ buổi do chính giáo viên dạy, trùng giờ cùng lớp tính một lần.
  const thisMonth = payableSlots(completed.filter(s => s.date.startsWith(month) && s.teacherId === teacherId)).length;
  const now = timeToMinutes(getNowTimeStr());
  const activeClasses = new Set(classes.filter(c => c.status !== 'Đã kết thúc').map(c => c.id));
  const activeSections = new Set(sections.filter(s => s.isActive !== false).map(s => s.id));
  const upcoming = slots.filter(s => allowed.has(s.classId) && activeClasses.has(s.classId) &&
    (!s.sectionId || activeSections.has(s.sectionId)) && s.status === 'Đã lên lịch' &&
    (s.date > today || evaluateSlotWindow(s, now, daysBetween(s.date, today), 0).status !== 'ended')
  );
  return {
    classCount: classes.filter(c => allowed.has(c.id)).length,
    totalSlots: slots.length,
    completedSlots: completed.length,
    netSalary: isClosedPayroll(payroll) ? payroll!.netSalary
      : teacher ? payrollForSessions(teacher, thisMonth).netSalary : null,
    pendingRequests: ownRequests.filter(r => r.status === 'CHỜ_DUYỆT').length,
    requests: ownRequests.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 4).map(({ id, studentId, classId, reason, status, createdAt, type }) =>
        ({ id, studentId, classId, reason, status, createdAt, type })),
    slots: upcoming.slice(0, 5).map(({
      id, classId, className, date, subject, startTime, endTime, meetingLink, status,
    }) => ({ id, classId, className, date, subject, startTime, endTime, meetingLink, status })),
  };
}

export type TeacherOverview = Awaited<ReturnType<typeof loadOverview>>;

export async function GET(request: Request) {
  const auth = await authenticate(request, ['TEACHER', 'ADMIN']);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json(await loadOverview(auth.user.id), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Chưa tải được tổng quan giảng dạy.' }, { status: 500 });
  }
}
