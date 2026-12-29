import type { CatalogClass as ClassEntity } from '@/app/api/student/classes/catalog';
import type { ClassSection } from '@/types/classroom';
import type { TimeShift } from '@/types/schedule';
import { getClassTimeRange } from '@/utils/schedule';
import { resolveSlotTimeRange } from '@/utils/slotTime';

export type WeeklyChoices = Partial<Record<number, string>>;

export function offeredDays(cls: ClassEntity, section: ClassSection) {
  return section.scheduleDays?.length ? section.scheduleDays : cls.scheduleDays || [];
}

// The student endpoint returns only the current student's weekdays.
export function enrolledDays(cls: ClassEntity, section: ClassSection) {
  const days = offeredDays(cls, section);
  return section.myScheduleDays?.length ? days.filter(d => section.myScheduleDays?.includes(d)) : days;
}

export function weeklyRows(cls: ClassEntity, sections: ClassSection[], enrolled = false) {
  // ENROLL creates a default section from an older, class-only schedule.
  if (!sections.length) {
    sections = [{
      id: 'default', classId: cls.id, name: 'Ca mặc định', isActive: true,
      scheduleDays: cls.scheduleDays, isMine: enrolled,
    }];
  }
  const rows = [];
  for (let day = 2; day <= 8; day++) {
    const options = sections.filter(sec => sec.isActive !== false && offeredDays(cls, sec).includes(day));
    if (!options.length) continue;
    const mine = options.filter(sec => sec.isMine && enrolledDays(cls, sec).includes(day));
    // Never silently drop a second enrollment imported for the same weekday.
    rows.push({ day, options, saved: mine.length === 1 ? mine[0].id : '', ambiguous: mine.length > 1 });
  }
  return rows;
}

export function groupChoices(rows: ReturnType<typeof weeklyRows>, choices: WeeklyChoices) {
  const grouped = new Map<string, number[]>();
  for (const { day, options } of rows) {
    const id = choices[day];
    if (!id || !options.some(sec => sec.id === id)) continue;
    const days = grouped.get(id) ?? [];
    days.push(day);
    grouped.set(id, days);
  }
  return Array.from(grouped, ([sectionId, scheduleDays]) => ({ sectionId, scheduleDays }));
}

export function sectionHours(cls: ClassEntity, section: ClassSection | undefined, shifts: TimeShift[]) {
  const fallback = getClassTimeRange({ ...cls, shiftId: section?.shiftId ?? cls.shiftId }, shifts);
  return resolveSlotTimeRange({
    sectionStartTime: section?.startTime,
    sectionEndTime: section?.endTime,
    classStartTime: fallback.startTime,
    classEndTime: fallback.endTime,
  });
}
