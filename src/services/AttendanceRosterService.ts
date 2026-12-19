import { repo } from '@/repositories';
import type { ScheduleSlot } from '@/types/schedule';
import { attendsSlot } from '@/utils/sectionDays';

/**
 * Cùng một danh sách cho sổ điểm danh và bảng trực tiếp. Chỉ gộp bản ghi đã
 * lưu ở nơi gọi để giữ lịch sử kể cả khi học viên đã rời lớp.
 */
export async function getAttendanceRoster(slot: ScheduleSlot): Promise<Set<string>> {
  if (slot.status === 'Đã hủy' || slot.status === 'Đổi lịch') return new Set();
  const [cls, sections, swaps, bookings] = await Promise.all([
    repo.getClassById(slot.classId),
    repo.getClassSections(slot.classId),
    repo.getSlotSwaps({ date: slot.date, status: 'ACTIVE' }),
    repo.getSessionBookings({ slotIds: [slot.id], statuses: ['Đã đăng ký', 'Đã học'] }),
  ]);
  const active = new Map(sections.filter((s) => s.isActive !== false).map((s) => [s.id, s]));
  if (!cls || (slot.sectionId && !active.has(slot.sectionId))) return new Set();
  const enrolled = (session: ScheduleSlot, id: string) => attendsSlot(
    session, id, sections.filter(s => s.studentIds?.includes(id)), cls.studentIds.includes(id)
  );

  const candidates = slot.sectionId ? active.get(slot.sectionId)?.studentIds || [] : cls.studentIds;
  const roster = new Set(candidates.filter((id) => enrolled(slot, id)));
  const relevant = swaps.filter((s) => s.fromSlotId === slot.id || s.toSlotId === slot.id);
  if (relevant.length) {
    // Chỉ chuyển khi cả hai buổi còn mở và học viên vẫn thuộc đúng thứ của ca gốc.
    const others = await repo.getScheduleSlotsQuery({
      classId: slot.classId,
      date: slot.date,
      ids: [...new Set(relevant.map((s) => s.fromSlotId === slot.id ? s.toSlotId : s.fromSlotId))],
      excludeCancelled: true,
    });
    const byId = new Map(others.map((s) => [s.id, s]));
    for (const swap of relevant) {
      const outgoing = swap.fromSlotId === slot.id;
      const other = byId.get(outgoing ? swap.toSlotId : swap.fromSlotId);
      if (!other || other.status === 'Đổi lịch' || (other.sectionId && !active.has(other.sectionId))) continue;
      if (outgoing) roster.delete(swap.studentId);
      else if (enrolled(other, swap.studentId)) roster.add(swap.studentId);
    }
  }
  for (const booking of bookings) roster.add(booking.studentId);
  return roster;
}
