import { repo } from '@/repositories';
import type { ScheduleSlotQuery, ScheduleSlotWithClassName } from '@/repositories/IRepository';
import type { ClassSection } from '@/types/classroom';
import type { StudentSessionBooking } from '@/types/booking';
import { attendsSlot } from '@/utils/sectionDays';
import { resolveSlotTimeRange } from '@/utils/slotTime';

/**
 * Dựng danh sách buổi học kèm dữ liệu hiển thị (giờ thật theo ca, tên giáo viên,
 * tên lớp) — dùng chung cho `GET /api/schedule` và `GET /api/bootstrap`.
 *
 * Tách ra khỏi route để bootstrap không phải gọi lại handler HTTP của chính nó
 * (1 hop mạng thừa) mà vẫn giữ đúng một nguồn logic.
 */
export interface ScheduleViewQuery {
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  classId?: string;
  teacherId?: string;
  studentId?: string;
}

export interface ScheduleViewDeps {
  /** Dữ liệu tham chiếu đã nạp sẵn (bootstrap gộp request) — bỏ qua thì tự đọc. */
  classes?: Awaited<ReturnType<typeof repo.getAllClasses>>;
  sections?: ClassSection[];
  teachers?: Awaited<ReturnType<typeof repo.getAllTeachers>>;
}

export interface ScheduleView {
  slots: ScheduleSlotWithClassName[];
  /** Rỗng khi không có `studentId` (không lọc theo ca của học sinh). */
  studentSections: ClassSection[] | null;
}

/** Trạng thái booking còn hiệu lực trong thời khoá biểu (huỷ thì không hiện). */
const ACTIVE_BOOKING_STATUSES = ['Đã đăng ký', 'Đã học'] as const;

export async function loadScheduleView(
  query: ScheduleViewQuery,
  deps: ScheduleViewDeps = {}
): Promise<ScheduleView> {
  const slotQuery: ScheduleSlotQuery = {
    date: query.date || undefined,
    dateFrom: query.dateFrom || undefined,
    dateTo: query.dateTo || undefined,
    classId: query.classId || undefined,
    teacherId: query.teacherId || undefined,
  };

  // Học sinh chỉ thấy buổi thuộc ca mình tham gia (và đúng thứ đã chọn trong ca),
  // cộng thêm buổi lẻ và những buổi đã đổi ca trong ngày.
  let studentSections: ClassSection[] | null = null;
  const enrolled = new Map<string, ClassSection[]>();
  let classes = deps.classes;
  let bookings: StudentSessionBooking[] = [];
  let bookingBySlotId = new Map<string, StudentSessionBooking>();
  let swaps: Awaited<ReturnType<typeof repo.getSlotSwaps>> = [];
  let listAlternatives = false;
  if (query.studentId) {
    const studentId = query.studentId;
    const [sections, activeBookings, activeSwaps, studentClasses] = await Promise.all([
      deps.sections ?? repo.getSectionsByStudentId(studentId),
      repo.getSessionBookings({ studentId, statuses: [...ACTIVE_BOOKING_STATUSES] }),
      repo.getSlotSwaps({ studentId, date: query.date, status: 'ACTIVE' }),
      classes ?? repo.getAllClasses(),
    ]);
    classes = studentClasses;
    for (const sec of sections) enrolled.set(sec.classId, [...(enrolled.get(sec.classId) || []), sec]);
    studentSections = sections.filter((s) => s.isActive !== false);
    bookings = activeBookings;
    swaps = activeSwaps.filter((swap) =>
      (!query.dateFrom || swap.date >= query.dateFrom) && (!query.dateTo || swap.date <= query.dateTo)
    );
    bookingBySlotId = new Map(bookings.map((b) => [b.slotId, b]));

    const enrolledClassIds = new Set(studentSections.map(s => s.classId));
    for (const cls of classes) {
      if (!enrolled.has(cls.id) && cls.studentIds?.includes(studentId)) enrolledClassIds.add(cls.id);
    }
    if (!enrolledClassIds.size && bookings.length === 0) {
      return { slots: [], studentSections };
    }

    if (enrolledClassIds.size) {
      // Học viên xin lịch của MỘT lớp mình đã ghi danh (dùng cho luồng đổi ca:
      // các ca khác trong cùng lớp nằm ở section khác). Chỉ mở đúng lớp đó.
      const requestedClassId = query.classId && enrolledClassIds.has(query.classId)
        ? query.classId
        : undefined;

      if (requestedClassId && query.date) {
        listAlternatives = true;
        slotQuery.classIds = [requestedClassId];
        slotQuery.includeUnsectioned = true;
      } else {
        slotQuery.sectionIds = Array.from(new Set(studentSections.map((s) => s.id)));
        slotQuery.classIds = Array.from(enrolledClassIds);
        slotQuery.includeUnsectioned = true;
      }
      slotQuery.excludeCancelled = true;
    }
  }

  // Buổi lẻ nằm ngoài ca của học sinh nên phải truy vấn riêng theo id.
  const extraSlotIds = [...new Set([
    ...bookings.map((b) => b.slotId),
    ...swaps.map((swap) => swap.toSlotId),
  ])];

  // Bảng slots là bảng lớn nên lọc ngay ở tầng dữ liệu; classes/sections/teachers
  // chỉ vài chục dòng nên đọc full để bổ sung dữ liệu hiển thị.
  const [rawSlots, extraRawSlots, allClasses, allSections, allTeachers] = await Promise.all([
    // Có `studentId` mà không thuộc ca nào thì không cần query slot; còn lại
    // (admin/giáo viên, hoặc học sinh có ca) luôn query, kể cả khi chỉ lọc theo ngày.
    query.studentId && !slotQuery.classIds
      ? Promise.resolve([] as ScheduleSlotWithClassName[])
      : repo.getScheduleSlotsQuery(slotQuery),
    extraSlotIds.length > 0
      ? repo.getScheduleSlotsQuery({
          ids: extraSlotIds,
          classId: query.classId,
          date: query.date || undefined,
          dateFrom: query.dateFrom || undefined,
          dateTo: query.dateTo || undefined,
          excludeCancelled: true,
        })
      : Promise.resolve([] as ScheduleSlotWithClassName[]),
    classes ?? repo.getAllClasses(),
    // Cần giờ thật của ca cho cả buổi lẻ (có thể thuộc lớp khác) nên nạp toàn bộ
    // ca khi học sinh có booking; trường hợp còn lại chỉ cần ca của chính họ.
    studentSections === null || extraSlotIds.length > 0 || listAlternatives
      ? (studentSections === null && deps.sections ? deps.sections : repo.getAllClassSections())
      : Promise.resolve(studentSections),
    deps.teachers ? Promise.resolve(deps.teachers) : repo.getAllTeachers(),
  ]);

  const classMap = new Map(allClasses.map((cls) => [cls.id, cls]));
  // Giờ thật phải theo ca (class_sections). Slot cũ có thể lưu giờ lệch, nên
  // ưu tiên giờ của ca để nút điểm danh / đổi ca tính đúng trạng thái.
  const sectionTimeMap = new Map(
    allSections.filter((s) => s.isActive !== false).map((s) => [s.id, s])
  );
  const teacherMap = new Map(allTeachers.map((t) => [t.id, t]));

  const enrich = (raw: ScheduleSlotWithClassName[]): ScheduleSlotWithClassName[] =>
    raw
      // Lọc bỏ triệt để các slot mồ côi nếu lớp học đã bị xóa khỏi hệ thống.
      .filter((slot) => classMap.has(slot.classId))
      // Học sinh không còn thấy buổi của lớp đã kết thúc (khớp bất biến ở
      // STUDENT_PORTAL_FIX_SPEC §2: slotsInTimetable chỉ gồm lớp còn hiệu lực).
      .filter((slot) => !query.studentId || (classMap.get(slot.classId)?.status !== 'Đã kết thúc' && slot.status !== 'Đổi lịch'))
      .filter((slot) => !query.studentId || !slot.sectionId ||
        sectionTimeMap.get(slot.sectionId)?.classId === slot.classId)
      .map((slot) => {
        const cls = classMap.get(slot.classId);
        const sec = slot.sectionId ? sectionTimeMap.get(slot.sectionId) : undefined;
        const teacher = teacherMap.get(slot.teacherId);
        const times = resolveSlotTimeRange({
          sectionStartTime: sec?.startTime,
          sectionEndTime: sec?.endTime,
          slotStartTime: slot.startTime,
          slotEndTime: slot.endTime,
          classStartTime: cls?.startTime,
          classEndTime: cls?.endTime,
        });
        const booking = bookingBySlotId.get(slot.id);
        return {
          ...slot,
          shiftId: sec?.shiftId ?? slot.shiftId,
          startTime: times.startTime,
          endTime: times.endTime,
          subject: slot.subject || cls?.subject || cls?.name || '',
          className: cls?.name || slot.className || '',
          meetingLink: slot.meetingLink || cls?.meetingLink || '',
          teacherName: teacher?.name || '',
          source: booking ? ('booking' as const) : ('class' as const),
          bookingId: booking?.id,
        };
      });

  const enriched = enrich(rawSlots);

  // Thứ riêng của từng học sinh trong ca: chỉ thấy buổi thuộc thứ mình đã chọn.
  // Buổi lẻ học sinh tự chọn thì luôn hiện, không lọc theo thứ của ca.
  const studentId = query.studentId;
  const classSlots = studentId && !listAlternatives
    ? enriched.filter(slot => attendsSlot(
        slot, studentId, enrolled.get(slot.classId) ?? [],
        classMap.get(slot.classId)?.studentIds?.includes(studentId) ?? false
      ))
    : enriched;

  // Đổi một buổi chỉ có hiệu lực nếu học viên vẫn thuộc ca gốc đúng ngày đó.
  const visible = new Map(classSlots.map((slot) => [slot.id, slot]));
  const extra = new Map(enrich(extraRawSlots).map((slot) => [slot.id, slot]));
  if (!listAlternatives) {
    for (const swap of swaps) {
      const from = visible.get(swap.fromSlotId);
      const to = extra.get(swap.toSlotId);
      if (!from || !to || from.classId !== to.classId ||
          from.date !== swap.date || to.date !== swap.date) continue;
      visible.delete(from.id);
      visible.set(to.id, to);
    }
  }
  for (const slot of extra.values()) {
    if (slot.source === 'booking') visible.set(slot.id, slot);
  }

  const slots = [...visible.values()].sort((a, b) =>
    a.date === b.date ? a.startTime.localeCompare(b.startTime) : a.date.localeCompare(b.date)
  );

  return { slots, studentSections };
}
