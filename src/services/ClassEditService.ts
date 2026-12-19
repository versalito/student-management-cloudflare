import { getNowTimeStr, getTodayDateStr, shiftDate } from '@/utils/date';
import { resolveSlotTimeRange } from '@/utils/slotTime';
import type { ClassEntity, ClassSection } from '@/types/classroom';
import type { ScheduleSlot } from '@/types/schedule';
import { BulkScheduleService } from './BulkScheduleService';

export function invalidClassFields(input: Partial<ClassEntity>) {
  for (const value of [input.startTime, input.endTime]) {
    if (value !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return 'Giờ học không hợp lệ.';
  }
  if (input.startTime && input.startTime === input.endTime) return 'Giờ bắt đầu và kết thúc phải khác nhau.';
  const days = input.scheduleDays;
  if (days !== undefined && (!Array.isArray(days) || !days.length || new Set(days).size !== days.length ||
    days.some(d => !Number.isInteger(d) || d < 2 || d > 8))) return 'Cần chọn thứ học hợp lệ.';
  if (input.shiftId !== undefined && (!Number.isInteger(input.shiftId) || input.shiftId < 1)) return 'Ca học không hợp lệ.';
  if (input.tuitionFee !== undefined && (!Number.isFinite(input.tuitionFee) || input.tuitionFee < 0)) return 'Học phí không hợp lệ.';
  if (input.status !== undefined && !['Đang mở', 'Sắp khai giảng', 'Đã kết thúc'].includes(input.status)) return 'Trạng thái lớp không hợp lệ.';
  if (input.isRecurring !== undefined && typeof input.isRecurring !== 'boolean') return 'Chế độ định kỳ không hợp lệ.';
  if (input.meetingLink && !/^https?:\/\/[^\s]+$/i.test(input.meetingLink)) return 'Liên kết phòng học không hợp lệ.';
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
