import type { Teacher } from '@/types/teacher';
import type { ScheduleSlot } from '@/types/schedule';
import { timeToMinutes } from './date';

/** Đơn giá khi giáo viên chưa có mức nào (giữ hành vi cũ). Đơn vị: đ/ca. */
export const DEFAULT_SESSION_RATE = 250000;
/** Trần chống gõ nhầm thêm số 0. */
export const MAX_SESSION_RATE = 50_000_000;

const valid = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_SESSION_RATE;

/**
 * Đơn giá đ/ca dùng cho chi phí, bảng công, bảng lương và tổng quan.
 * `ratePerSession` là nguồn chính; `hourlyRate` chỉ là trường cũ (form cũ ghi
 * đ/ca vào đây) và chỉ được dùng khi chưa có `ratePerSession` hợp lệ.
 */
export function sessionRate(teacher: Pick<Teacher, 'ratePerSession' | 'hourlyRate'>): number {
  if (valid(teacher.ratePerSession)) return teacher.ratePerSession;
  if (valid(teacher.hourlyRate)) return teacher.hourlyRate;
  return DEFAULT_SESSION_RATE;
}

/** Hai trường giá đang lệch nhau trong dữ liệu cũ: cần quản trị xác nhận lại. */
export function hasRateMismatch(teacher: Pick<Teacher, 'ratePerSession' | 'hourlyRate'>): boolean {
  return valid(teacher.ratePerSession) && valid(teacher.hourlyRate) && teacher.ratePerSession !== teacher.hourlyRate;
}

/**
 * Đọc đơn giá từ request. Form cũ chỉ gửi `hourlyRate` (thực chất là đ/ca);
 * form mới gửi `ratePerSession`. Gửi cả hai mà khác nhau thì từ chối.
 */
export function parseSessionRate(body: { ratePerSession?: unknown; hourlyRate?: unknown }): { rate?: number; error?: string } {
  const toNumber = (value: unknown) =>
    value === undefined || value === null || value === '' ? undefined : Number(value);
  const perSession = toNumber(body.ratePerSession);
  const legacy = toNumber(body.hourlyRate);
  if (perSession !== undefined && legacy !== undefined && perSession !== legacy) {
    return { error: 'Đơn giá mỗi ca và đơn giá cũ (hourlyRate) khác nhau. Chỉ gửi một mức đ/ca.' };
  }
  const rate = perSession ?? legacy;
  if (rate === undefined) return {};
  if (!valid(rate)) {
    return { error: `Đơn giá phải là số nguyên đồng mỗi ca, lớn hơn 0 và không quá ${MAX_SESSION_RATE.toLocaleString('vi-VN')}.` };
  }
  return { rate };
}

type PaySlot = Pick<ScheduleSlot, 'teacherId' | 'classId' | 'date' | 'startTime' | 'endTime' | 'status'>;

/**
 * Buổi được tính công: chỉ `Đã hoàn thành`. Chỉ gộp bản sao chắc chắn: cùng
 * giáo viên, cùng lớp, cùng ngày và **đúng cùng giờ bắt đầu/kết thúc** (hai ca
 * khác mã bị tạo trùng). Buổi chỉ chồng một phần giờ vẫn được tính đủ và được
 * báo qua `overlappingSlots` để quản trị kiểm tra. Ca song song của giáo viên
 * khác nhau và buổi ở lớp khác giữ nguyên.
 */
export function payableSlots<T extends PaySlot>(slots: T[]): T[] {
  const seen = new Set<string>();
  return slots.filter(slot => {
    if (slot.status !== 'Đã hoàn thành') return false;
    const key = [slot.teacherId, slot.classId, slot.date, slot.startTime, slot.endTime].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Buổi được tính công nhưng chồng một phần giờ với buổi khác cùng giáo viên, cùng lớp, cùng ngày. */
export function overlappingSlots<T extends PaySlot>(payable: T[]): T[] {
  return payable.filter(slot => payable.some(other => other !== slot &&
    other.teacherId === slot.teacherId && other.classId === slot.classId && other.date === slot.date &&
    timeToMinutes(slot.startTime || '00:00') < timeToMinutes(other.endTime || '00:00') &&
    timeToMinutes(slot.endTime || '00:00') > timeToMinutes(other.startTime || '00:00')));
}
