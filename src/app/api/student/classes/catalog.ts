import type { ClassEntity, ClassSection } from '@/types/classroom';
import type { TimeShift } from '@/types/schedule';

export type CatalogClass = Pick<ClassEntity,
  'id' | 'name' | 'teacherId' | 'scheduleDays' | 'subject' | 'startTime' | 'endTime' | 'shiftId' | 'meetingLink' | 'status'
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
  shifts: TimeShift[],
  /** Quản trị cần thấy lớp đã kết thúc mà học viên còn ghi danh để rời lớp. */
  includeEndedEnrollments = false
): ClassCatalog {
  const teacherIds = new Set<string>();
  const enrolled = new Set<string>();
  const enrolledInSection = new Set(sections.filter(sec => sec.studentIds?.includes(studentId)).map(sec => sec.classId));
  const visible = classes.filter(cls => cls.status !== 'Đã kết thúc' || (includeEndedEnrollments &&
    (cls.studentIds.includes(studentId) || enrolledInSection.has(cls.id))));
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
    const { id, name, teacherId, subject, startTime, endTime, scheduleDays, shiftId, status } = cls;
    if (cls.studentIds.includes(studentId)) enrolled.add(id);
    teacherIds.add(teacherId);
    return { id, name, teacherId, subject, startTime, endTime, scheduleDays, shiftId, status,
      meetingLink: enrolled.has(id) ? cls.meetingLink : undefined };
  });
  return {
    classes: catalog, sectionsMap, enrolledIds: [...enrolled], shifts,
    teacherNames: Object.fromEntries(teachers.filter(t => teacherIds.has(t.id)).map(t => [t.id, t.name])),
  };
}
