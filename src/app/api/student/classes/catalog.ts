import type { ClassEntity, ClassSection } from '@/types/classroom';
import type { TimeShift } from '@/types/schedule';

export type CatalogClass = Pick<ClassEntity,
  'id' | 'name' | 'teacherId' | 'scheduleDays' | 'subject' | 'startTime' | 'endTime' | 'shiftId' | 'meetingLink'
>;

export interface ClassCatalog {
  classes: CatalogClass[];
  sectionsMap: Record<string, ClassSection[]>;
  enrolledIds: string[];
  teacherNames: Record<string, string>;
  shifts: TimeShift[];
}

export function studentCatalog(
  studentId: string,
  classes: ClassEntity[],
  sections: ClassSection[],
  teachers: { id: string; name: string }[],
  shifts: TimeShift[]
): ClassCatalog {
  const teacherIds = new Set<string>();
  const enrolled = new Set<string>();
  const visible = classes.filter(cls => cls.status !== 'Đã kết thúc');
  const sectionsMap = Object.fromEntries(visible.map(cls => [cls.id, [] as ClassSection[]]));

  // Only project this student's enrollment and the total headcount.
  for (const sec of sections) {
    if (!Object.hasOwn(sectionsMap, sec.classId)) continue;
    const isMine = sec.studentIds?.includes(studentId) ?? false;
    if (isMine) enrolled.add(sec.classId);
    if (sec.teacherId) teacherIds.add(sec.teacherId);
    const { id, classId, name, shiftId, startTime, endTime, teacherId, scheduleDays, isActive } = sec;
    sectionsMap[classId].push({
      id, classId, name, shiftId, startTime, endTime, teacherId, scheduleDays, isActive, isMine,
      studentCount: sec.studentIds?.length ?? 0,
      myScheduleDays: isMine ? sec.studentScheduleDays?.[studentId] : undefined,
    });
  }
  const catalog = visible.map(cls => {
    const { id, name, teacherId, subject, startTime, endTime, scheduleDays, shiftId } = cls;
    if (cls.studentIds.includes(studentId)) enrolled.add(id);
    teacherIds.add(teacherId);
    return { id, name, teacherId, subject, startTime, endTime, scheduleDays, shiftId,
      meetingLink: enrolled.has(id) ? cls.meetingLink : undefined };
  });
  return {
    classes: catalog, sectionsMap, enrolledIds: [...enrolled], shifts,
    teacherNames: Object.fromEntries(teachers.filter(t => teacherIds.has(t.id)).map(t => [t.id, t.name])),
  };
}
