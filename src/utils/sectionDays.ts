import type { ClassSection } from '@/types/classroom';
import type { ScheduleSlot } from '@/types/schedule';
import { dateToDayOfWeek } from './date';

/** The caller provides only sections in this class in which this student is enrolled. */
export function attendsSlot(
  slot: ScheduleSlot,
  studentId: string,
  enrolled: ClassSection[],
  onClassRoster: boolean,
): boolean {
  const day = dateToDayOfWeek(slot.date);
  // Older class-wide lessons may have no section_id. Honor explicit weekday
  // preferences if assigned, while retaining class-only registrations.
  if (!slot.sectionId && !enrolled.length) return onClassRoster;
  if (!slot.sectionId && !slot.shiftId) return onClassRoster || enrolled.some(s => s.isActive !== false);
  return enrolled.some(section => {
    if (section.isActive === false || section.classId !== slot.classId) return false;
    if (slot.sectionId && section.id !== slot.sectionId) return false;
    if (!slot.sectionId && slot.shiftId && section.shiftId && slot.shiftId !== section.shiftId) return false;
    const chosen = section.studentScheduleDays?.[studentId];
    const days = chosen?.length ? chosen : section.scheduleDays;
    return !days?.length || (day !== null && days.includes(day));
  });
}
