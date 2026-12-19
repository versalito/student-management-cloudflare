import { repo } from '@/repositories';
import type { ClassEntity, ClassSection } from '@/types/classroom';
import type { StudentSessionBooking } from '@/types/booking';
import type { ScheduleSlot, StudentSlotSwap } from '@/types/schedule';
import { attendsSlot } from '@/utils/sectionDays';

/**
 * Cùng một danh sách cho sổ điểm danh và bảng trực tiếp. Chỉ gộp bản ghi đã
 * lưu ở nơi gọi để giữ lịch sử kể cả khi học viên đã rời lớp.
 */
export async function getAttendanceRoster(
  slot: ScheduleSlot,
  loaded?: { classes: ClassEntity[]; sections: ClassSection[] },
): Promise<Set<string>> {
  if (slot.status === 'Đã hủy' || slot.status === 'Đổi lịch') return new Set();
  const [cls, sections, swaps, bookings] = await Promise.all([
    loaded ? loaded.classes.find(c => c.id === slot.classId) ?? null : repo.getClassById(slot.classId),
    loaded ? loaded.sections.filter(s => s.classId === slot.classId) : repo.getClassSections(slot.classId),
    repo.getSlotSwaps({ date: slot.date, status: 'ACTIVE' }),
    repo.getSessionBookings({ slotIds: [slot.id], statuses: ['Đã đăng ký', 'Đã học'] }),
  ]);
  const relevant = swaps.filter((s) => s.fromSlotId === slot.id || s.toSlotId === slot.id);
  const others = relevant.length ? await repo.getScheduleSlotsQuery({
    classId: slot.classId,
    date: slot.date,
    ids: [...new Set(relevant.map((s) => s.fromSlotId === slot.id ? s.toSlotId : s.fromSlotId))],
    excludeCancelled: true,
  }) : [];
  return buildRoster(slot, cls, sections, relevant, bookings, new Map(others.map((s) => [s.id, s])));
}

export function buildRoster(
  slot: ScheduleSlot,
  cls: ClassEntity | null,
  sections: ClassSection[],
  swaps: StudentSlotSwap[],
  bookings: StudentSessionBooking[],
  byId: Map<string, ScheduleSlot>,
): Set<string> {
  const active = new Map(sections.filter((s) => s.isActive !== false).map((s) => [s.id, s]));
  if (!cls || (slot.sectionId && !active.has(slot.sectionId))) return new Set();
  const classStudentIds = new Set(cls.studentIds);
  const sectionsByStudent = new Map<string, ClassSection[]>();
  for (const section of sections) {
    for (const student of section.studentIds || []) {
      const enrolledSections = sectionsByStudent.get(student) ?? [];
      enrolledSections.push(section);
      sectionsByStudent.set(student, enrolledSections);
    }
  }
  const enrolled = (session: ScheduleSlot, id: string) => attendsSlot(
    session, id, sectionsByStudent.get(id) ?? [], classStudentIds.has(id)
  );

  const candidates = slot.sectionId ? active.get(slot.sectionId)?.studentIds || [] : cls.studentIds;
  const roster = new Set(candidates.filter((id) => enrolled(slot, id)));
  const relevant = swaps.filter((s) => s.fromSlotId === slot.id || s.toSlotId === slot.id);
  if (relevant.length) {
    for (const swap of relevant) {
      const outgoing = swap.fromSlotId === slot.id;
      const other = byId.get(outgoing ? swap.toSlotId : swap.fromSlotId);
      if (!other || other.classId !== slot.classId || other.date !== slot.date ||
          other.status === 'Đã hủy' || other.status === 'Đổi lịch' || (other.sectionId && !active.has(other.sectionId))) continue;
      if (outgoing) roster.delete(swap.studentId);
      else if (enrolled(other, swap.studentId)) roster.add(swap.studentId);
    }
  }
  for (const booking of bookings) if (booking.slotId === slot.id) roster.add(booking.studentId);
  return roster;
}

export function pendingRecord(slot: ScheduleSlot, studentId: string) {
  return {
    id: `ATT_ROSTER_${slot.id}_${studentId}`,
    scheduleSlotId: slot.id,
    studentId,
    classId: slot.classId,
    date: slot.date,
    status: 'Chưa điểm danh' as const,
    note: 'Học viên trong ca học',
    method: 'MANUAL' as const,
    updatedBy: 'SYSTEM',
    updatedAt: new Date().toISOString(),
  };
}

/** Áp dụng cùng phạm vi cho sổ cả ngày và ca đang diễn ra. */
export function attendanceClassIds(classes: ClassEntity[], sections: ClassSection[], teacherId?: string) {
  const ids = new Set(classes.filter(c => !teacherId || c.teacherId === teacherId).map(c => c.id));
  if (teacherId) {
    for (const section of sections) {
      if (section.isActive && section.teacherId === teacherId) ids.add(section.classId);
    }
  }
  return ids;
}
