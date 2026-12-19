import { getAttendanceRoster } from '@/services/AttendanceRosterService';
import { evaluateSlotWindow } from '@/services/StudentSessionService';
import { getTodayDateStr, getTodayDateStrByDate, daysBetween, getNowTimeStr, timeToMinutes } from '@/utils/date';
import { NextResponse } from 'next/server';
import { repo } from '@/repositories';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { AttendanceRecord } from '@/types/attendance';
import { authenticate } from '@/lib/auth/session';
import { getTeacherClassIds } from '@/lib/auth/studentScope';

export const dynamic = 'force-dynamic';

export interface StudentAttendanceDetail {
  id: string;
  name: string;
  phone?: string;
  checkinTime?: string;
  method?: string;
  note?: string;
}

export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const requestedTeacherId = searchParams.get('teacherId');

    // Trước đây route này không giới hạn gì: một giáo viên bất kỳ gọi không tham
    // số là nhận ca đang diễn ra của TOÀN trung tâm, kèm tên + SĐT từng học viên
    // trong danh sách "chưa điểm danh". Giáo viên phải bị ép về ca của mình;
    // `?teacherId=` của người khác là 403 chứ không phải một phép lọc.
    const isTeacher = auth.user.role === 'TEACHER';
    if (isTeacher && requestedTeacherId && requestedTeacherId !== auth.user.id) {
      return NextResponse.json(
        { success: false, error: 'Không có quyền xem ca dạy của giáo viên khác' },
        { status: 403 },
      );
    }
    const teacherId = isTeacher ? auth.user.id : requestedTeacherId || undefined;

    const today = getTodayDateStr();
    const yesterday = getTodayDateStrByDate(new Date(Date.parse(today + 'T00:00:00+07:00') - 86400000));
    const [classes, sections, allowed] = await Promise.all([
      repo.getAllClasses(),
      repo.getAllClassSections(),
      isTeacher ? getTeacherClassIds(auth.user.id) : null,
    ]);
    const openClasses = new Set(classes.filter((cls) => cls.status !== 'Đã kết thúc').map((cls) => cls.id));
    const activeSections = new Set(sections.filter((sec) => sec.isActive !== false).map((sec) => sec.id));
    const { slots } = await loadScheduleView(
      { dateFrom: yesterday, dateTo: today, teacherId },
      { classes, sections }
    );
    // Bảng đang học dùng giờ thật, không cộng thời gian học sinh được vào sớm.
    const nowMins = timeToMinutes(getNowTimeStr());
    const activeSlots = slots.filter((slot) =>
      openClasses.has(slot.classId) &&
      (!allowed || allowed.has(slot.classId)) &&
      (!slot.sectionId || activeSections.has(slot.sectionId)) &&
      evaluateSlotWindow(slot, nowMins, daysBetween(slot.date, today), 0).open
    );

    const requestedSlotId = searchParams.get('slotId');
    const activeSlot = activeSlots.find((slot) => slot.id === requestedSlotId) ?? activeSlots[0];
    if (!activeSlot) {
      return NextResponse.json({
        success: true,
        hasActiveSession: false,
        message: 'Hiện không có ca học nào đang diễn ra',
      });
    }

    const [rosterStudentIds, records, allStudents] = await Promise.all([
      getAttendanceRoster(activeSlot),
      repo.getAttendanceBySlotId(activeSlot.id),
      repo.getAllStudents(),
    ]);
    const recordMap = new Map<string, AttendanceRecord>();
    records.forEach(r => recordMap.set(r.studentId, r));

    const studentInfoMap = new Map(allStudents.map((st) => [st.id, st]));

    // Thống kê 4 nhóm theo yêu cầu:
    // 1. attended: Tham gia (Đã điểm danh: Có mặt, Đi muộn, Điểm danh bù)
    // 2. notAttended: Chưa tham gia (Chưa được điểm danh)
    // 3. excused: Vắng có phép
    // 4. unexcused: Vắng không phép
    const attendedList: StudentAttendanceDetail[] = [];
    const notAttendedList: StudentAttendanceDetail[] = [];
    const excusedList: StudentAttendanceDetail[] = [];
    const unexcusedList: StudentAttendanceDetail[] = [];

    const allStudentIds = new Set<string>([...rosterStudentIds]);
    records.forEach(r => allStudentIds.add(r.studentId));

    const totalStudents = allStudentIds.size;

    allStudentIds.forEach(stId => {
      const rec = recordMap.get(stId);
      const stObj = studentInfoMap.get(stId);
      const studentName = stObj?.name || `Học viên ${stId}`;

      const detail: StudentAttendanceDetail = {
        id: stId,
        name: studentName,
        phone: stObj?.phone,
        checkinTime: rec?.checkinTime,
        method: rec?.method,
        note: rec?.note,
      };

      if (!rec) {
        notAttendedList.push(detail);
      } else {
        if (rec.status === 'Có mặt' || rec.status === 'Đi muộn' || rec.status === 'Điểm danh bù') {
          attendedList.push(detail);
        } else if (rec.status === 'Vắng có phép') {
          excusedList.push(detail);
        } else if (rec.status === 'Vắng không phép') {
          unexcusedList.push(detail);
        } else {
          notAttendedList.push(detail);
        }
      }
    });

    return NextResponse.json({
      success: true,
      hasActiveSession: true,
      slot: activeSlot,
      activeSlots: activeSlots.map(({ id, classId, className, shiftId, startTime, endTime, teacherName }) => ({
        id, classId, className, shiftId, startTime, endTime, teacherName,
      })),
      className: activeSlot.className || activeSlot.classId,
      stats: {
        totalStudents,
        attendedCount: attendedList.length,
        notAttendedCount: notAttendedList.length,
        excusedCount: excusedList.length,
        unexcusedCount: unexcusedList.length,
        attendanceRate: totalStudents > 0 ? Math.round((attendedList.length / totalStudents) * 100) : 0,
      },
      studentsByStatus: {
        attended: attendedList,
        notAttended: notAttendedList,
        excused: excusedList,
        unexcused: unexcusedList,
      }
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Không thể cập nhật điểm danh';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
