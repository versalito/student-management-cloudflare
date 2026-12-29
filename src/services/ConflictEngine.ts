import { IRepository } from '@/repositories/IRepository';
import { ScheduleSlot, ScheduleConflict } from '@/types/schedule';

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflicts: ScheduleConflict[];
  message?: string;
}

/**
 * Buổi học nhóm theo lớp + ngày để kiểm tra xung đột trong một lượt ghi lô mà
 * không quét lại toàn bộ danh sách (hoặc gọi lại cơ sở dữ liệu) cho mỗi buổi.
 */
export class ClassDayIndex {
  private readonly byKey = new Map<string, ScheduleSlot[]>();

  constructor(slots: Iterable<ScheduleSlot> = []) {
    for (const slot of slots) this.add(slot);
  }

  add(slot: ScheduleSlot): void {
    const key = slot.classId + '|' + slot.date;
    const list = this.byKey.get(key);
    if (list) list.push(slot);
    else this.byKey.set(key, [slot]);
  }

  /** Thay bản ghi cũ (theo id) bằng bản đã sửa, kể cả khi đổi ngày/lớp. */
  replace(previous: ScheduleSlot, next: ScheduleSlot): void {
    const list = this.byKey.get(previous.classId + '|' + previous.date);
    const index = list?.findIndex(slot => slot.id === previous.id) ?? -1;
    if (list && index >= 0) list.splice(index, 1);
    this.add(next);
  }

  conflicts(candidate: Omit<ScheduleSlot, 'id'>, excludeSlotId?: string): ConflictCheckResult {
    const sameDay = this.byKey.get(candidate.classId + '|' + candidate.date) ?? [];
    return ConflictEngine.toResult(ConflictEngine.findConflicts(candidate, sameDay, excludeSlotId));
  }
}

export class ConflictEngine {
  constructor(private repo: IRepository) {}

  /**
   * Helper chuyển đổi HH:mm thành số phút trong ngày để so sánh
   */
  private static parseTimeToMinutes(timeStr?: string): number {
    if (!timeStr) return 0;
    const parts = timeStr.split(':').map(Number);
    return (parts[0] || 0) * 60 + (parts[1] || 0);
  }

  /**
   * Kiểm tra xem 2 khoảng thời gian có giao nhau không (Time Interval Overlap)
   */
  private static isTimeOverlap(startA?: string, endA?: string, startB?: string, endB?: string): boolean {
    if (!startA || !endA || !startB || !endB) return false;
    const sA = ConflictEngine.parseTimeToMinutes(startA);
    const eA = ConflictEngine.parseTimeToMinutes(endA);
    const sB = ConflictEngine.parseTimeToMinutes(startB);
    const eB = ConflictEngine.parseTimeToMinutes(endB);
    return Math.max(sA, sB) < Math.min(eA, eB);
  }

  /**
   * Kiểm tra trùng lịch toàn diện:
   * 1. Giáo viên có bị trùng lịch trong cùng ngày và cùng khoảng thời gian không?
   * 2. Lớp học có bị xếp 2 ca/môn cùng ngày và cùng khoảng thời gian không?
   */
  public async checkScheduleConflict(
    newSlot: Omit<ScheduleSlot, 'id'>, 
    excludeSlotId?: string,
    preloadedSlots?: Iterable<ScheduleSlot>
  ): Promise<ConflictCheckResult> {
    const allSlots = preloadedSlots ?? await this.repo.getAllScheduleSlots();
    return ConflictEngine.toResult(ConflictEngine.findConflicts(newSlot, allSlots, excludeSlotId));
  }

  /** Gói danh sách xung đột thành kết quả kèm thông báo tổng hợp. */
  public static toResult(conflicts: ScheduleConflict[]): ConflictCheckResult {
    if (!conflicts.length) return { hasConflict: false, conflicts: [] };
    return {
      hasConflict: true,
      conflicts,
      message: `Phát hiện xung đột lịch học: ${conflicts.map(c => c.message).join('; ')}`,
    };
  }

  /**
   * Quy tắc xung đột, không đọc dữ liệu: cùng lớp, cùng ngày, giao giờ. Hai ca
   * khác nhau của cùng lớp do hai giáo viên khác nhau được dạy song song; cùng
   * ca, cùng giáo viên hoặc một bên là buổi cũ chưa gán ca thì trùng. Truyền vào
   * danh sách đã lọc theo lớp + ngày để không quét cả bảng cho mỗi buổi.
   */
  public static findConflicts(
    newSlot: Omit<ScheduleSlot, 'id'>,
    slots: Iterable<ScheduleSlot>,
    excludeSlotId?: string
  ): ScheduleConflict[] {
    const conflicts: ScheduleConflict[] = [];

    for (const slot of slots) {
      // Bỏ qua chính slot đang cập nhật hoặc slot đã bị hủy
      if (excludeSlotId && slot.id === excludeSlotId) continue;
      if (slot.status === 'Đã hủy') continue;

      // Phải cùng ngày học
      if (slot.date !== newSlot.date) continue;
      // Ca khác mã chỉ được dạy song song khi khác giáo viên (tránh chấm công hai lần).
      if (slot.sectionId && newSlot.sectionId && slot.sectionId !== newSlot.sectionId &&
        slot.teacherId !== newSlot.teacherId) continue;

      // Kiểm tra trùng thời gian: Giao nhau theo giờ thực tế HOẶC cùng shiftId (nếu thiếu giờ)
      const hasTimeCollision = (slot.startTime && slot.endTime && newSlot.startTime && newSlot.endTime)
        ? ConflictEngine.isTimeOverlap(slot.startTime, slot.endTime, newSlot.startTime, newSlot.endTime)
        : (slot.shiftId === newSlot.shiftId);

      if (hasTimeCollision) {
        // 1. Giáo viên có thể dạy nhiều lớp cùng lúc (Đặc thù trung tâm luyện thi: 1 giáo viên kèm song song nhiều nhóm/lớp)
        // Không coi trùng giáo viên là xung đột chặn lịch học nữa.

        // 2. Trung tâm vận hành 100% Online (Google Meet / Zoom) — không có phòng học vật lý.

        // 3. Trùng lớp học
        if (slot.classId && newSlot.classId && slot.classId === newSlot.classId) {
          conflicts.push({
            type: 'CLASS_CONFLICT',
            message: `Lớp học [${newSlot.classId}] đã có tiết học môn [${slot.subject}] vào ngày ${slot.date} (${slot.startTime} - ${slot.endTime})!`,
            conflictingSlot: slot,
          });
        }
      }
    }

    return conflicts;
  }
}
