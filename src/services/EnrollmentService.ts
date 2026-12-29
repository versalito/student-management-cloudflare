import { repo, ScheduleChangedError } from '@/repositories';
import type { SessionUser } from '@/lib/auth/session';
import { overlapsWeekday } from '@/utils/weeklyOverlap';
import { getClassTimeRange } from '@/utils/schedule';
import type { ClassEntity, ClassSection, SectionChoice } from '@/types/classroom';
import type { TimeShift } from '@/types/schedule';
import { ShiftService } from './ShiftService';

const DAY_NAMES: Record<number, string> = {
  2: 'Thứ 2', 3: 'Thứ 3', 4: 'Thứ 4', 5: 'Thứ 5', 6: 'Thứ 6', 7: 'Thứ 7', 8: 'Chủ Nhật',
};

/** Lỗi nghiệp vụ khi ghi danh; `status` là mã HTTP trả về cho client. */
export class EnrollmentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface EnrollmentRequest {
  classId?: string;
  studentId?: string;
  action?: string;
  sectionId?: string;
  targetSectionId?: string;
  targetShiftId?: number | string;
  scheduleDays?: number[];
  sections?: SectionChoice[];
}

export interface EnrollmentResult {
  message: string;
  targetSectionId?: string;
  targetShiftId?: number;
}

/** Dựng ClassEntity tạm từ ClassSection để kiểm tra trùng giờ/ca. */
export function sectionAsClass(section: ClassSection, cls: ClassEntity, days?: number[]): ClassEntity {
  return {
    ...cls,
    scheduleDays: days?.length ? days : section.scheduleDays.length ? section.scheduleDays : cls.scheduleDays,
    shiftId: section.shiftId ?? cls.shiftId,
    startTime: section.startTime ?? cls.startTime,
    endTime: section.endTime ?? cls.endTime,
  };
}

/** Lớp cũ chưa tách ca: ghi danh sẽ khởi tạo ca mặc định từ lịch của lớp. */
export function legacySection(cls: ClassEntity): ClassSection {
  return {
    id: 'SEC_' + cls.id, classId: cls.id, name: cls.name, shiftId: cls.shiftId,
    startTime: cls.startTime, endTime: cls.endTime, scheduleDays: cls.scheduleDays,
    teacherId: cls.teacherId, isActive: true, studentIds: cls.studentIds,
  };
}

/**
 * Kiểm tra các ca được chọn trong một lớp: ca thuộc lớp, đang mở, không lặp,
 * thứ nằm trong lịch mở của ca và mỗi thứ chỉ một ca.
 */
export function validateChoices(
  cls: ClassEntity,
  sections: ClassSection[],
  changes: SectionChoice[],
  requireDays: boolean,
): ClassEntity[] {
  const usedDays = new Set<number>();
  const chosen: ClassEntity[] = [];
  const seen = new Set<string>();
  for (const choice of changes) {
    const section = sections.find(s => s.id === choice?.sectionId);
    if (!section || !section.isActive || seen.has(section.id)) {
      throw new EnrollmentError('Ca học không khả dụng hoặc bị lặp.');
    }
    seen.add(section.id);
    const days = choice.scheduleDays;
    if (!Array.isArray(days) || (requireDays && !days.length)) {
      throw new EnrollmentError('Vui lòng chọn ngày học cho mỗi ca.');
    }
    const available = section.scheduleDays.length ? section.scheduleDays : cls.scheduleDays;
    for (const d of days) {
      if (!Number.isInteger(d) || d < 2 || d > 8 || !available.includes(d)) {
        throw new EnrollmentError('Ngày đã chọn không thuộc lịch mở của ca.');
      }
      if (usedDays.has(d)) throw new EnrollmentError('Mỗi ngày chỉ được chọn một ca trong lớp.');
      usedDays.add(d);
    }
    chosen.push(sectionAsClass(section, cls, days));
  }
  return chosen;
}

/** Thứ và giờ trùng nhau giữa hai nhóm ca (ở hai lớp khác nhau). */
export function overlapMessage(
  otherName: string,
  existing: ClassEntity[],
  choices: ClassEntity[],
  shifts: TimeShift[],
): string | undefined {
  for (const current of existing) {
    const range = getClassTimeRange(current, shifts);
    if (!range.startTime || !range.endTime) continue;
    for (const choice of choices) {
      const next = getClassTimeRange(choice, shifts);
      if (!next.startTime || !next.endTime) continue;
      const day = current.scheduleDays.find(d =>
        choice.scheduleDays.some(chosenDay => overlapsWeekday(chosenDay, next, d, range))
      );
      if (day) {
        return `Ca học này trùng giờ với lớp ${otherName} (${DAY_NAMES[day]}, ${range.startTime}-${range.endTime}). Vui lòng chọn ca khác.`;
      }
    }
  }
}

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
    const message = overlapMessage(other.name, enrolled, choices, shifts);
    if (message) return message;
  }
}

/** Ca hiện tại khi client không gửi `sectionId`. Không tự chọn ca đầu khi lớp có nhiều ca. */
function implicitSection(action: string, sections: ClassSection[], studentId: string) {
  if (action === 'CHANGE_SHIFT') {
    const mine = sections.filter(s => s.studentIds?.includes(studentId));
    if (mine.length > 1) throw new EnrollmentError('Học viên đang học nhiều ca trong lớp. Hãy chọn ca cần đổi.');
    return mine[0];
  }
  const active = sections.filter(s => s.isActive !== false);
  if (active.length > 1) {
    throw new EnrollmentError('Lớp có nhiều ca. Hãy chọn ca và thứ học cụ thể.');
  }
  return active[0];
}

/**
 * Kiểm tra lịch ghi danh gửi kèm khi tạo học viên **trước** khi tạo tài khoản,
 * để dữ liệu sai không để lại tài khoản mồ côi. `enrolledClassIds` cũ chỉ còn
 * được nhận với lớp một ca hoặc lớp chưa tách ca; lớp nhiều ca phải chọn ca.
 */
export async function planInitialEnrollments(raw: unknown, legacyClassIds: unknown): Promise<EnrollmentRequest[]> {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) {
    throw new EnrollmentError('Danh sách lớp ghi danh không hợp lệ.');
  }
  const items: EnrollmentRequest[] = Array.isArray(raw) ? [...raw] : [];
  for (const classId of Array.isArray(legacyClassIds) ? legacyClassIds : []) {
    if (!items.some(item => item?.classId === classId)) items.push({ classId, action: 'ENROLL' });
  }
  if (!items.length) return [];

  const [classes, sections, shifts] = await Promise.all([
    repo.getAllClasses(), repo.getAllClassSections(), ShiftService.getAllShifts(),
  ]);
  const plans: EnrollmentRequest[] = [];
  const planned: { cls: ClassEntity; chosen: ClassEntity[] }[] = [];
  for (const item of items) {
    const classId = typeof item?.classId === 'string' ? item.classId : '';
    const cls = classes.find(c => c.id === classId);
    if (!cls) throw new EnrollmentError('Không tìm thấy lớp ' + (classId || '(trống)'), 404);
    if (planned.some(p => p.cls.id === classId)) throw new EnrollmentError(`Lớp ${cls.name} bị chọn lặp.`);
    if (cls.status === 'Đã kết thúc') throw new EnrollmentError(`Lớp ${cls.name} đã kết thúc.`, 409);
    const own = sections.filter(s => s.classId === classId);
    let plan: EnrollmentRequest;
    let chosen: ClassEntity[];
    if (item.action === 'SET_SCHEDULE') {
      if (!Array.isArray(item.sections) || !item.sections.length) {
        throw new EnrollmentError(`Chọn ít nhất một ngày học cho lớp ${cls.name}.`);
      }
      const choices = item.sections.map(s => ({ sectionId: s?.sectionId, scheduleDays: s?.scheduleDays }));
      chosen = validateChoices(cls, own, choices, true);
      plan = { classId, action: 'SET_SCHEDULE', sections: choices };
    } else if (item.action === 'ENROLL') {
      const active = own.filter(s => s.isActive !== false);
      if (active.length > 1) throw new EnrollmentError(`Lớp ${cls.name} có nhiều ca. Hãy chọn ca theo từng thứ.`);
      const section = active[0] ?? (own.length ? undefined : legacySection(cls));
      if (!section) throw new EnrollmentError(`Lớp ${cls.name} chưa có ca đang mở.`, 409);
      const scheduleDays = Array.isArray(item.scheduleDays) ? item.scheduleDays : [];
      chosen = validateChoices(cls, [section], [{ sectionId: section.id, scheduleDays }], false);
      plan = { classId, action: 'ENROLL', sectionId: own.length ? section.id : undefined, scheduleDays };
    } else {
      throw new EnrollmentError('Hành động ghi danh không hợp lệ.');
    }
    for (const other of planned) {
      const message = overlapMessage(other.cls.name, other.chosen, chosen, shifts);
      if (message) throw new EnrollmentError(message, 409);
    }
    planned.push({ cls, chosen });
    plans.push(plan);
  }
  return plans;
}

/**
 * Ghi danh, đổi ca hoặc rời lớp cho một học viên. Quyền theo vai trò được kiểm
 * tra ở route; hàm này chỉ kiểm tra dữ liệu và ghi trong một lần lưu lịch.
 */
export async function applyEnrollment(user: SessionUser, body: EnrollmentRequest): Promise<EnrollmentResult> {
  const { classId, sectionId, studentId, action, targetSectionId, targetShiftId } = body;
  if (!classId || !studentId || !action) {
    throw new EnrollmentError('Thiếu thông tin classId, studentId hoặc action');
  }
  const [cls, student, sections] = await Promise.all([
    repo.getClassById(classId), repo.getStudentById(studentId), repo.getClassSections(classId),
  ]);
  if (!cls) throw new EnrollmentError('Không tìm thấy lớp học', 404);
  if (!student) throw new EnrollmentError('Không tìm thấy học viên', 404);
  if (cls.status === 'Đã kết thúc' && !['UNENROLL', 'LEAVE_CLASS'].includes(action)) {
    throw new EnrollmentError('Lớp đã kết thúc', 409);
  }

  // Lớp cũ chưa tách ca: chỉ khởi tạo ca mặc định khi ghi danh.
  const legacy = action === 'ENROLL' && !sectionId && !sections.length;
  if (legacy) sections.push(legacySection(cls));

  const previous = sections.filter(s => s.studentIds?.includes(studentId)).map(s => ({
    sectionId: s.id, scheduleDays: s.studentScheduleDays?.[studentId] || [],
  }));
  let desired: SectionChoice[] = [];
  let changes: SectionChoice[] = [];
  let target: ClassSection | undefined;
  let message: string;

  // Gửi UNENROLL không kèm ca nghĩa là rời cả lớp.
  if (action === 'LEAVE_CLASS' || (action === 'UNENROLL' && !sectionId)) {
    message = 'Đã rời lớp ' + cls.name;
  } else if (action === 'SET_SCHEDULE') {
    if (!Array.isArray(body.sections) || !body.sections.length) {
      throw new EnrollmentError('Chọn ít nhất một ngày học hoặc dùng nút Rời lớp.');
    }
    changes = body.sections;
    desired = changes;
    message = 'Đã lưu lịch học của lớp ' + cls.name;
  } else if (['ENROLL', 'UNENROLL', 'CHANGE_SHIFT'].includes(action)) {
    const current = sectionId ? sections.find(s => s.id === sectionId) : implicitSection(action, sections, studentId);
    if (!current) throw new EnrollmentError('Không tìm thấy ca học của lớp', 404);
    desired = previous.filter(s => s.sectionId !== current.id);
    if (action === 'UNENROLL') {
      message = 'Đã rời ca ' + current.name;
    } else {
      target = current;
      if (action === 'CHANGE_SHIFT') {
        target = sections.find(s => targetSectionId
          ? s.id === targetSectionId
          : s.shiftId === Number(targetShiftId));
        if (!target) throw new EnrollmentError('Không tìm thấy ca mới trong lớp');
        if (target.id === current.id) throw new EnrollmentError('Bạn đang học đúng ca này rồi. Chọn ca khác nhé.');
        if (!current.studentIds?.includes(studentId)) throw new EnrollmentError('Học sinh không thuộc ca hiện tại của lớp này');
        desired = desired.filter(s => s.sectionId !== target?.id);
      }
      changes = [{ sectionId: target.id, scheduleDays: body.scheduleDays ?? [] }];
      desired.push(...changes);
      message = (action === 'ENROLL' ? 'Đã đăng ký ' : 'Đã đổi sang ') + target.name;
    }
  } else {
    throw new EnrollmentError('Hành động không hợp lệ');
  }

  const chosen = validateChoices(cls, sections, changes, action === 'SET_SCHEDULE');
  // Giữ quy tắc cũ: cảnh báo trên màn học viên, chặn trùng giờ khi nhân viên xếp lớp.
  if (user.role !== 'STUDENT' && chosen.length) {
    const conflict = await findOverlap(studentId, cls, chosen);
    if (conflict) throw new EnrollmentError(conflict, 409);
  }
  if (legacy) await repo.createClassSection(sections[0]);
  try {
    await repo.saveStudentSchedule({
      classId, studentId, previous, desired, wasEnrolled: cls.studentIds.includes(studentId),
    });
  } catch (error) {
    if (error instanceof ScheduleChangedError) throw new EnrollmentError(error.message, 409);
    throw error;
  }
  await repo.addAuditLog({
    action: action === 'CHANGE_SHIFT' || action === 'SET_SCHEDULE' ? 'SCHEDULE_CHANGE' : 'UPDATE',
    userId: user.id, userName: user.name, userRole: user.role,
    targetResource: 'CLASS_ENROLLMENT', targetId: classId,
    details: `${action} ${studentId} - ${classId} - ${desired.map(s => s.sectionId + ' [' + s.scheduleDays.join(',') + ']').join(', ')}`,
  });
  return { message, targetSectionId: target?.id, targetShiftId: target?.shiftId };
}
