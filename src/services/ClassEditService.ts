import { getNowTimeStr, getTodayDateStr, shiftDate } from '@/utils/date';
import { resolveSlotTimeRange } from '@/utils/slotTime';
import type { ClassEntity, ClassSection } from '@/types/classroom';
import type { ScheduleSlot } from '@/types/schedule';
import { BulkScheduleService } from './BulkScheduleService';
import { overlapsWeekday } from '@/utils/weeklyOverlap';

export function invalidClassFields(input: Partial<ClassEntity>) {
  for (const value of [input.startTime, input.endTime]) {
    if (value !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return 'Giờ học không hợp lệ.';
  }
  if (input.startTime && input.startTime === input.endTime) return 'Giờ bắt đầu và kết thúc phải khác nhau.';
  const days = input.scheduleDays;
  if (days !== undefined && (!Array.isArray(days) || !days.length || new Set(days).size !== days.length ||
    days.some(d => !Number.isInteger(d) || d < 2 || d > 8))) return 'Cần chọn thứ học hợp lệ.';
  if (input.shiftId !== undefined && (!Number.isInteger(input.shiftId) || input.shiftId < 1)) return 'Ca học không hợp lệ.';
  if (input.status !== undefined && !['Đang mở', 'Sắp khai giảng', 'Đã kết thúc'].includes(input.status)) return 'Trạng thái lớp không hợp lệ.';
  if (input.isRecurring !== undefined && typeof input.isRecurring !== 'boolean') return 'Chế độ định kỳ không hợp lệ.';
  if (input.meetingLink && !/^https?:\/\/[^\s]+$/i.test(input.meetingLink)) return 'Liên kết phòng học không hợp lệ.';
  return null;
}

const DAY_LABEL: Record<number, string> = { 2: 'Thứ 2', 3: 'Thứ 3', 4: 'Thứ 4', 5: 'Thứ 5', 6: 'Thứ 6', 7: 'Thứ 7', 8: 'Chủ nhật' };

/**
 * Hai ca khác mã trong cùng lớp, cùng giáo viên, trùng thứ và giao giờ sẽ sinh
 * hai buổi được chấm công cho cùng một khoảng thời gian. Ca song song của giáo
 * viên khác nhau vẫn hợp lệ; giữa các lớp khác nhau giữ quy tắc hiện hành.
 */
export function sameTeacherOverlap(
  sections: Pick<ClassSection, 'id' | 'name' | 'teacherId' | 'scheduleDays' | 'startTime' | 'endTime' | 'isActive'>[],
  /** Chỉ xét các cặp có ca này (ca đang thêm/sửa); dữ liệu cũ khác không chặn thao tác. */
  focusId?: string,
): string | null {
  const active = sections.filter(s => s.isActive !== false && s.teacherId && s.startTime && s.endTime);
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (a.teacherId !== b.teacherId) continue;
      if (focusId && a.id !== focusId && b.id !== focusId) continue;
      for (const day of a.scheduleDays) {
        const clash = b.scheduleDays.find(other => overlapsWeekday(day,
          { startTime: a.startTime!, endTime: a.endTime! }, other, { startTime: b.startTime!, endTime: b.endTime! }));
        if (clash !== undefined) {
          return `Ca "${a.name || a.id}" và ca "${b.name || b.id}" cùng giáo viên ${a.teacherId} trùng giờ ${DAY_LABEL[day] ?? 'Thứ ' + day}. ` +
            'Gộp thành một ca hoặc đổi giờ/giáo viên để không tính công hai lần.';
        }
      }
    }
  }
  return null;
}

export function upcomingSlot(slot: ScheduleSlot, today: string, section?: ClassSection, cls?: ClassEntity) {
  if (slot.status !== 'Đã lên lịch' || slot.date < today) return false;
  if (slot.date > today) return true;
  const { startTime } = resolveSlotTimeRange({
    sectionStartTime: section?.startTime, slotStartTime: slot.startTime, classStartTime: cls?.startTime,
  });
  return startTime > getNowTimeStr().slice(0, 5);
}

export async function generateSectionDays(sec: ClassSection, days: number[], actorId: string) {
  if (!days.length || !sec.isActive) return {};
  const today = getTodayDateStr();
  try {
    const { summary } = await new BulkScheduleService().generateRecurringSlots({
      classIds: [sec.classId], onlySectionId: sec.id, scheduleDays: days,
      startDate: shiftDate(today, 1), endDate: shiftDate(today, 90), actorId,
    });
    return {
      generatedCount: summary.createdCount,
      warning: summary.conflictCount ? `Có ${summary.conflictCount} buổi trùng lịch nên chưa tạo.` : undefined,
    };
  } catch {
    return { warning: 'Đã lưu ca nhưng chưa tạo đủ lịch. Hãy kiểm tra thời khóa biểu trước khi sinh lịch bổ sung.' };
  }
}
