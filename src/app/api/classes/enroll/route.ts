import { notifyPortal } from '@/services/LiveUpdates';
import { NextResponse } from 'next/server';
import { repo, ScheduleChangedError } from '@/repositories';
import { overlapsWeekday } from '@/utils/weeklyOverlap';
import { getClassTimeRange } from '@/utils/schedule';
import { ClassEntity, ClassSection, SectionChoice } from '@/types/classroom';
import { ShiftService } from '@/services/ShiftService';
import { authenticate, isSelfOrStaff } from '@/lib/auth/session';
import { teacherTeachesClass } from '@/lib/auth/studentScope';

export const dynamic = 'force-dynamic';

const DAY_NAMES: Record<number, string> = {
  2: 'Thứ 2',
  3: 'Thứ 3',
  4: 'Thứ 4',
  5: 'Thứ 5',
  6: 'Thứ 6',
  7: 'Thứ 7',
  8: 'Chủ Nhật',
};

// Xét ca và thứ thực sự đăng ký, không so với lịch mặc định của cả lớp.
async function findOverlap(studentId: string, cls: ClassEntity, choices: ClassEntity[]) {
  const [shifts, classes, sections] = await Promise.all([
    ShiftService.getAllShifts(), repo.getClassesByStudentId(studentId),
    repo.getSectionsByStudentId(studentId),
  ]);
  for (const other of classes) {
    if (other.id === cls.id || other.status === 'Đã kết thúc') continue;
    const mine = sections.filter(s => s.classId === other.id);
    const enrolled = mine.length
      ? mine.filter(s => s.isActive).map(s => sectionAsClass(s, other, s.studentScheduleDays?.[studentId]))
      : [other];
    for (const existing of enrolled) {
      const range = getClassTimeRange(existing, shifts);
      if (!range.startTime || !range.endTime) continue;
      for (const choice of choices) {
        const next = getClassTimeRange(choice, shifts);
        if (!next.startTime || !next.endTime) continue;
        const day = existing.scheduleDays.find(d =>
          choice.scheduleDays.some(chosenDay => overlapsWeekday(chosenDay, next, d, range))
        );
        if (day) {
          return `Ca học này trùng giờ với lớp ${other.name} (${DAY_NAMES[day]}, ${range.startTime}-${range.endTime}). Vui lòng chọn ca khác.`;
        }
      }
    }
  }
}

/** Dựng ClassEntity tạm từ ClassSection để kiểm tra trùng giờ/ca. */
function sectionAsClass(section: ClassSection, cls: ClassEntity, days?: number[]): ClassEntity {
  return {
    ...cls,
    scheduleDays: days?.length ? days : section.scheduleDays.length ? section.scheduleDays : cls.scheduleDays,
    shiftId: section.shiftId ?? cls.shiftId,
    startTime: section.startTime ?? cls.startTime,
    endTime: section.endTime ?? cls.endTime,
  };
}

function invalid(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER', 'STUDENT']);
  if (auth.response) return auth.response;
  const user = auth.user;
  try {
    const body = await request.json();
    const { classId, sectionId, studentId, action, targetSectionId, targetShiftId } = body;
    if (!classId || !studentId || !action) {
      return invalid('Thiếu thông tin classId, studentId hoặc action');
    }
    if (user.role === 'STUDENT' && !isSelfOrStaff(user, studentId)) {
      return invalid('Không có quyền thao tác đăng ký lớp cho học viên khác', 403);
    }
    if (user.role === 'TEACHER' && !(await teacherTeachesClass(user.id, classId))) {
      return invalid('Lớp này không thuộc phạm vi bạn phụ trách', 403);
    }

    const [cls, student, sections] = await Promise.all([
      repo.getClassById(classId), repo.getStudentById(studentId), repo.getClassSections(classId),
    ]);
    if (!cls) return invalid('Không tìm thấy lớp học', 404);
    if (!student) return invalid('Không tìm thấy học viên', 404);
    if (cls.status === 'Đã kết thúc' && !['UNENROLL', 'LEAVE_CLASS'].includes(action)) {
      return invalid('Lớp đã kết thúc', 409);
    }

    // Lớp cũ chưa tách ca: chỉ khởi tạo ca mặc định khi ghi danh.
    const legacy = action === 'ENROLL' && !sectionId && !sections.length;
    if (legacy) {
      sections.push({
        id: 'SEC_' + classId, classId, name: cls.name, shiftId: cls.shiftId,
        startTime: cls.startTime, endTime: cls.endTime, scheduleDays: cls.scheduleDays,
        teacherId: cls.teacherId, isActive: true, studentIds: cls.studentIds,
      });
    }

    const previous = sections.filter(s => s.studentIds?.includes(studentId)).map(s => ({
      sectionId: s.id, scheduleDays: s.studentScheduleDays?.[studentId] || [],
    }));
    let desired: SectionChoice[] = [];
    let changes: SectionChoice[] = [];
    let target: ClassSection | undefined;
    let message: string;

    // Trang quản trị học viên gửi UNENROLL không kèm ca để rời cả lớp.
    if (action === 'LEAVE_CLASS' || (action === 'UNENROLL' && !sectionId)) {
      message = 'Đã rời lớp ' + cls.name;
    } else if (action === 'SET_SCHEDULE') {
      if (!Array.isArray(body.sections) || !body.sections.length) {
        return invalid('Chọn ít nhất một ngày học hoặc dùng nút Rời lớp.');
      }
      changes = body.sections;
      desired = changes;
      message = 'Đã lưu lịch học của lớp ' + cls.name;
    } else if (['ENROLL', 'UNENROLL', 'CHANGE_SHIFT'].includes(action)) {
      const current = sectionId ? sections.find(s => s.id === sectionId) : sections[0];
      if (!current) return invalid('Không tìm thấy ca học của lớp', 404);
      desired = previous.filter(s => s.sectionId !== current.id);
      if (action === 'UNENROLL') {
        message = 'Đã rời ca ' + current.name;
      } else {
        target = current;
        if (action === 'CHANGE_SHIFT') {
          target = sections.find(s => targetSectionId
            ? s.id === targetSectionId
            : s.shiftId === Number(targetShiftId));
          if (!target) return invalid('Không tìm thấy ca mới trong lớp');
          if (target.id === current.id) return invalid('Bạn đang học đúng ca này rồi. Chọn ca khác nhé.');
          if (!current.studentIds?.includes(studentId)) return invalid('Học sinh không thuộc ca hiện tại của lớp này');
          desired = desired.filter(s => s.sectionId !== target?.id);
        }
        const scheduleDays = body.scheduleDays ?? [];
        changes = [{ sectionId: target.id, scheduleDays }];
        desired.push(...changes);
        message = (action === 'ENROLL' ? 'Đã đăng ký ' : 'Đã đổi sang ') + target.name;
      }
    } else {
      return invalid('Hành động không hợp lệ');
    }

    const usedDays = new Set<number>();
    const chosen: ClassEntity[] = [];
    const seen = new Set<string>();
    for (const choice of changes) {
      const section = sections.find(s => s.id === choice?.sectionId);
      if (!section || !section.isActive || seen.has(section.id)) return invalid('Ca học không khả dụng hoặc bị lặp.');
      seen.add(section.id);
      const days = choice.scheduleDays;
      if (!Array.isArray(days) || (action === 'SET_SCHEDULE' && !days.length)) {
        return invalid('Vui lòng chọn ngày học cho mỗi ca.');
      }
      const available = section.scheduleDays.length ? section.scheduleDays : cls.scheduleDays;
      for (const d of days) {
        if (!Number.isInteger(d) || d < 2 || d > 8 || !available.includes(d)) {
          return invalid('Ngày đã chọn không thuộc lịch mở của ca.');
        }
        if (usedDays.has(d)) return invalid('Mỗi ngày chỉ được chọn một ca trong lớp.');
        usedDays.add(d);
      }
      chosen.push(sectionAsClass(section, cls, days));
    }
    // Giữ quy tắc cũ: cảnh báo trên màn học viên, chặn trùng giờ khi nhân viên xếp lớp.
    if (user.role !== 'STUDENT' && chosen.length) {
      const conflict = await findOverlap(studentId, cls, chosen);
      if (conflict) return invalid(conflict, 409);
    }
    if (legacy) await repo.createClassSection(sections[0]);
    await repo.saveStudentSchedule({
      classId, studentId, previous, desired, wasEnrolled: cls.studentIds.includes(studentId),
    });
    await repo.addAuditLog({
      action: action === 'CHANGE_SHIFT' || action === 'SET_SCHEDULE' ? 'SCHEDULE_CHANGE' : 'UPDATE',
      userId: user.id, userName: user.name, userRole: user.role,
      targetResource: 'CLASS_ENROLLMENT', targetId: classId,
      details: `${action} ${studentId} - ${classId} - ${desired.map(s => s.sectionId + ' [' + s.scheduleDays.join(',') + ']').join(', ')}`,
    });
    notifyPortal([studentId], 'schedule');
    return NextResponse.json({
      success: true, message, targetSectionId: target?.id, targetShiftId: target?.shiftId,
    });
  } catch (error) {
    return invalid(error instanceof Error ? error.message : 'Lỗi xử lý gán lớp',
      error instanceof ScheduleChangedError ? 409 : 500);
  }
}
