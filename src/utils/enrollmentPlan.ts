import type { CatalogClass, ClassCatalog } from '@/app/api/student/classes/catalog';
import type { ClassSection, SectionChoice } from '@/types/classroom';
import type { TimeShift } from '@/types/schedule';
import { enrolledDays, groupChoices, sectionHours, weeklyRows, type WeeklyChoices } from './weeklySchedule';
import { overlapsWeekday } from './weeklyOverlap';

/** Thân request gửi `/api/classes/enroll` (kèm `classId`, `studentId`). */
export type EnrollmentPayload =
  | { action: 'SET_SCHEDULE'; sections: SectionChoice[] }
  | { action: 'ENROLL'; scheduleDays: number[] }
  | { action: 'LEAVE_CLASS' };

/** Lựa chọn đã lưu theo từng thứ; thứ có hai ca đã lưu để trống để buộc chọn lại. */
export function savedChoices(cls: CatalogClass, sections: ClassSection[], enrolled: boolean): WeeklyChoices {
  return Object.fromEntries(weeklyRows(cls, sections, enrolled).map(row => [row.day, row.saved]));
}

/**
 * Chuyển lựa chọn theo thứ thành request ghi danh. Lớp cũ chưa tách ca dùng
 * ENROLL để máy chủ khởi tạo ca mặc định; lớp có ca dùng SET_SCHEDULE.
 * Trả `null` khi không chọn ngày nào: rời lớp phải được xác nhận riêng.
 */
export function enrollmentPayload(
  cls: CatalogClass, sections: ClassSection[], choices: WeeklyChoices,
): EnrollmentPayload | null {
  const selected = groupChoices(weeklyRows(cls, sections), choices);
  if (!selected.length) return null;
  if (!sections.length) return { action: 'ENROLL', scheduleDays: selected[0].scheduleDays };
  return { action: 'SET_SCHEDULE', sections: selected };
}

export interface WeekItem {
  day: number;
  classId: string;
  className: string;
  sectionId?: string;
  sectionName?: string;
  teacherId?: string;
  startTime: string;
  endTime: string;
  /** Khác với lịch đã lưu (đang sửa hoặc nháp). */
  pending: boolean;
  /** Tên lớp khác bị trùng giờ trong cùng tuần. */
  conflictWith?: string;
}

function itemsFromChoices(
  cls: CatalogClass, sections: ClassSection[], choices: WeeklyChoices,
  saved: WeeklyChoices, shifts: TimeShift[],
): WeekItem[] {
  const items: WeekItem[] = [];
  for (const row of weeklyRows(cls, sections)) {
    const id = choices[row.day];
    const sec = row.options.find(option => option.id === id);
    if (!sec) continue;
    const real = sections.length ? sec : undefined;
    items.push({
      day: row.day, classId: cls.id, className: cls.name, sectionId: real?.id, sectionName: real?.name,
      teacherId: real?.teacherId || cls.teacherId, ...sectionHours(cls, real, shifts),
      pending: saved[row.day] !== id,
    });
  }
  return items;
}

/**
 * Lịch tuần của học viên: lịch đã lưu của mọi lớp, thay bằng lựa chọn mới ở
 * các lớp trong `overrides`, kèm cảnh báo trùng giờ giữa hai lớp khác nhau.
 */
export function weekItems(catalog: ClassCatalog, overrides: Record<string, WeeklyChoices> = {}): WeekItem[] {
  const enrolled = new Set(catalog.enrolledIds);
  const items: WeekItem[] = [];
  for (const cls of catalog.classes) {
    const sections = catalog.sectionsMap[cls.id] || [];
    const isEnrolled = enrolled.has(cls.id);
    const saved = isEnrolled ? savedChoices(cls, sections, true) : {};
    const choices = overrides[cls.id];
    if (choices) {
      items.push(...itemsFromChoices(cls, sections, choices, saved, catalog.shifts));
      continue;
    }
    if (!isEnrolled) continue;
    const mine = sections.filter(sec => sec.isMine && sec.isActive !== false);
    if (!sections.length) {
      items.push(...itemsFromChoices(cls, sections, saved, saved, catalog.shifts));
      continue;
    }
    for (const sec of mine) {
      for (const day of enrolledDays(cls, sec)) {
        items.push({
          day, classId: cls.id, className: cls.name, sectionId: sec.id, sectionName: sec.name,
          teacherId: sec.teacherId || cls.teacherId, ...sectionHours(cls, sec, catalog.shifts), pending: false,
        });
      }
    }
  }
  for (const item of items) {
    const other = items.find(next => next.classId !== item.classId &&
      overlapsWeekday(item.day, item, next.day, next));
    if (other) item.conflictWith = other.className;
  }
  return items.sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}
