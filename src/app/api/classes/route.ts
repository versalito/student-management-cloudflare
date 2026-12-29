import { invalidClassFields, sameTeacherOverlap, upcomingSlot } from '@/services/ClassEditService';
import { notifyPortal } from '@/services/LiveUpdates';
import { NextResponse } from 'next/server';
import { repo } from '@/repositories';
import { cachedJson } from '@/lib/cache/referenceCache';
import { BulkScheduleService } from '@/services/BulkScheduleService';
import { ShiftService } from '@/services/ShiftService';
import { ClassEntity, ClassSection } from '@/types/classroom';
import { ScheduleSlot } from '@/types/schedule';
import { getTodayDateStr, getTodayDateStrByDate, dateToDayOfWeek } from '@/utils/date';
import { authenticate } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Học viên cần thông tin lớp để chọn ca và đăng ký, nhưng danh sách `studentIds`
 * là dữ liệu của cả lớp — trả về số lượng thay vì danh sách mã học viên.
 */
function toStudentView(cls: ClassEntity, studentId: string) {
  const { studentIds, ...rest } = cls;
  return { ...rest, studentCount: studentIds?.length ?? 0, isMine: (studentIds || []).includes(studentId) };
}

/**
 * Giáo viên cần thấy toàn bộ lớp để biết lớp nào còn ca trống mà nhận dạy, và
 * cần `studentIds` của lớp mình để mở sổ điểm danh. Nhưng mã học viên của lớp
 * người khác không phục vụ gì cho portal giáo viên — trả số lượng thay vì danh
 * sách, giống cách đang làm với học viên.
 */
function toTeacherView(cls: ClassEntity, ownClassIds: Set<string>) {
  if (ownClassIds.has(cls.id)) return cls;
  const { studentIds, ...rest } = cls;
  return { ...rest, studentCount: studentIds?.length ?? 0 };
}

export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN','TEACHER','STUDENT']);
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const teacherId = searchParams.get('teacherId');
  const studentId = searchParams.get('studentId');
  const id = searchParams.get('id');
  const isStudent = auth.user.role === 'STUDENT';
  const isTeacher = auth.user.role === 'TEACHER';
  const ownClassIds = isTeacher
    ? new Set((await repo.getSectionsByTeacherId(auth.user.id)).map((sec) => sec.classId)
        .concat((await repo.getClassesByTeacherId(auth.user.id)).map((cls) => cls.id)))
    : new Set<string>();

  /** Áp phạm vi hiển thị theo vai trò cho một lớp. */
  const view = (cls: ClassEntity) =>
    isStudent
      ? toStudentView(cls, auth.user.id)
      : isTeacher
        ? toTeacherView(cls, ownClassIds)
        : cls;

  try {
    if (id) {
      const cls = await repo.getClassById(id);
      if (!cls) return NextResponse.json({ class: null });
      return NextResponse.json({ class: view(cls) });
    }

    // Đường đọc phổ biến nhất (mọi trang admin): danh sách lớp đầy đủ, ít đổi.
    if (!studentId && !teacherId) {
      const all = await cachedJson('classes', 'all', () => repo.getAllClasses(), (classes) => ({ classes }));
      if (auth.user.role === 'ADMIN') {
        if (searchParams.get('includeSections') !== 'true') return all;
        const { classes } = await all.json();
        const sections = (await repo.getAllClassSections()).map(({
          id, classId, startTime, endTime, shiftId, scheduleDays, teacherId, isActive,
        }) => ({ id, classId, startTime, endTime, shiftId, scheduleDays, teacherId, isActive }));
        return NextResponse.json({ classes, sections }, { headers: { 'Cache-Control': 'private, no-store' } });
      }
      const { classes } = await all.json();
      return NextResponse.json({
        classes: classes.map((cls: ClassEntity) => view(cls)),
      });
    }

    // Lọc ở tầng dữ liệu: chỉ đọc đúng lớp cần dùng thay vì tải toàn bộ rồi lọc JS.
    let classes;
    if (studentId) {
      classes = await repo.getClassesByStudentId(studentId);
    } else {
      classes = await repo.getAllClasses();
      if (teacherId) {
        // Giáo viên có thể chỉ phụ trách một ca (class_sections) của lớp đa giáo viên;
        // hợp thêm lớp từ các ca mà giáo viên đó đảm nhận.
        const sectionClasses = await repo.getSectionsByTeacherId(teacherId);
        const classIds = new Set<string>([
          ...classes.filter(c => c.teacherId === teacherId).map(c => c.id),
          ...sectionClasses.map(s => s.classId),
        ]);
        classes = classes.filter(c => classIds.has(c.id));
      }
    }

    return NextResponse.json({ classes: classes.map((cls: ClassEntity) => view(cls)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi khi tải lớp học';
    return NextResponse.json({ classes: [], error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json();
    const {
      classId,
      name,
      subject,
      teacherId,
      shiftId,
      startTime,
      endTime,
      scheduleDays,
      isRecurring,
      status,
      meetingLink,
    } = body;
    const actorId = auth.user.id;

    if (!classId) {
      return NextResponse.json({ error: 'Thiếu thông tin classId' }, { status: 400 });
    }

    const stored = await repo.getClassById(classId);
    if (!stored) {
      return NextResponse.json({ error: 'Không tìm thấy lớp học' }, { status: 404 });
    }

    const cls = { ...stored };
    // Giáo viên chỉ được "nhận" lớp cũ chưa có ca học (chưa phân công), và chỉ
    // gán cho chính mình. Mọi thay đổi khác (tên, giờ, đổi GV) là quyền
    // quản trị — trước đây teacher/schedule gọi vào đây và luôn nhận 403.
    if (auth.user.role === 'TEACHER') {
      const isUnassigned =
        !cls.teacherId || cls.teacherId === 'CHUA_PHAN_CONG' || cls.teacherId === '';
      const onlyClaimsSelf =
        teacherId === auth.user.id &&
        name === undefined &&
        subject === undefined &&
        shiftId === undefined &&
        startTime === undefined &&
        endTime === undefined &&
        scheduleDays === undefined &&
        isRecurring === undefined && status === undefined &&
        meetingLink === undefined;
      if (!isUnassigned || !onlyClaimsSelf) {
        return NextResponse.json(
          { error: 'Chỉ quản trị viên được sửa lớp; bạn chỉ có thể nhận lớp chưa phân công' },
          { status: 403 }
        );
      }
    }

    const error = invalidClassFields({ ...body, ...(startTime !== undefined || endTime !== undefined
      ? { startTime: startTime ?? cls.startTime, endTime: endTime ?? cls.endTime } : {}) });
    if (error || [name, subject, teacherId].some(v => v !== undefined && (typeof v !== 'string' || !v.trim()))) {
      return NextResponse.json({ error: error || 'Tên, môn học và giảng viên không được để trống.' }, { status: 400 });
    }
    const original = { ...cls };
    const sections = await repo.getClassSections(classId);
    const multi = sections.length > 1;
    const oldTeacherId = cls.teacherId;
    let newTeacher = null;

    if (name !== undefined) cls.name = name.trim();
    if (subject !== undefined) cls.subject = subject.trim();

    if (teacherId && teacherId !== oldTeacherId) {
      newTeacher = await repo.getTeacherById(teacherId);
      if (!newTeacher) {
        return NextResponse.json({ error: 'Không tìm thấy giảng viên được chỉ định' }, { status: 404 });
      }
      cls.teacherId = teacherId;
    }

    if (shiftId !== undefined) {
      cls.shiftId = Number(shiftId);
    }

    if (startTime !== undefined) {
      cls.startTime = startTime;
    }

    if (endTime !== undefined) {
      cls.endTime = endTime;
    }

    if (scheduleDays !== undefined && Array.isArray(scheduleDays)) {
      cls.scheduleDays = scheduleDays.map(Number);
    }

    if (isRecurring !== undefined) {
      cls.isRecurring = Boolean(isRecurring);
    }

    if (meetingLink !== undefined) {
      cls.meetingLink = meetingLink;
    }

    if (status !== undefined) cls.status = status;
    await repo.updateClass(cls);

    // 2. Cập nhật danh sách assignedClassIds của giáo viên cũ và mới (nếu đổi GV)
    if (teacherId && teacherId !== oldTeacherId && newTeacher) {
      if (oldTeacherId && !(multi && sections.some(sec => sec.teacherId === oldTeacherId))) {
        const oldTeacher = await repo.getTeacherById(oldTeacherId);
        if (oldTeacher && oldTeacher.assignedClassIds) {
          oldTeacher.assignedClassIds = oldTeacher.assignedClassIds.filter(cid => cid !== classId);
          await repo.updateTeacher(oldTeacher);
        }
      }

      if (!newTeacher.assignedClassIds) newTeacher.assignedClassIds = [];
      if (!newTeacher.assignedClassIds.includes(classId)) {
        newTeacher.assignedClassIds.push(classId);
        await repo.updateTeacher(newTeacher);
      }
    }

    // 3. Đồng bộ ca học (class_sections): đảm bảo bảng ca học có giờ/thứ/GV mới
    // để các màn hình đọc qua ca học (như GET /api/schedule) hiển thị đúng ngay lập tức.
    const originalSections = sections.map(sec => ({ ...sec }));
    try {
      if (!multi) {
        for (const sec of sections) {
          let secChanged = false;
          if (startTime !== undefined && sec.startTime !== startTime) {
            sec.startTime = startTime;
            secChanged = true;
          }
          if (endTime !== undefined && sec.endTime !== endTime) {
            sec.endTime = endTime;
            secChanged = true;
          }
          if (scheduleDays !== undefined && Array.isArray(scheduleDays)) {
            sec.scheduleDays = scheduleDays.map(Number);
            secChanged = true;
          }
          if (teacherId !== undefined && sec.teacherId !== teacherId) {
            sec.teacherId = teacherId;
            secChanged = true;
          }
          if (shiftId !== undefined && sec.shiftId !== Number(shiftId)) {
            sec.shiftId = Number(shiftId);
            secChanged = true;
          }
          if (secChanged) {
            await repo.updateClassSection(sec);
          }
        }
      }
    } catch {
      return NextResponse.json({ error: 'Đã lưu lớp nhưng chưa đồng bộ được ca học. Hãy tải lại lớp và kiểm tra từng ca.' }, { status: 500 });
    }

    // 4. Đồng bộ 2 chiều các buổi học tương lai (ScheduleSlot):
    // Sử dụng batch update để tránh lỗi "Too many subrequests" trên Cloudflare Workers.
    const today = getTodayDateStr();
    const sync = subject !== undefined || meetingLink !== undefined ||
      (!multi && [teacherId, startTime, endTime, scheduleDays, shiftId].some(v => v !== undefined));
    const allSlots = sync ? await repo.getScheduleSlotsByClassId(classId) : [];
    const slotsToUpdate: ScheduleSlot[] = [];
    const newScheduleDays = scheduleDays && Array.isArray(scheduleDays) ? scheduleDays.map(Number) : undefined;
    const daysChanged = !multi && newScheduleDays !== undefined &&
      [...original.scheduleDays].sort().join() !== [...newScheduleDays].sort().join();

    // Tìm thông tin shift nếu shiftId thay đổi mà không có startTime/endTime custom
    let shiftInfo = undefined;
    if (shiftId !== undefined) {
      const shifts = await ShiftService.getAllShifts();
      shiftInfo = shifts.find(s => s.id === Number(shiftId));
    }

    for (const slot of allSlots) {
      if (slot.classId === classId && upcomingSlot(slot, today, originalSections.find(sec => sec.id === slot.sectionId), original)) {
        let changed = false;

        // Nếu thứ học thay đổi và slot này rơi vào ngày không còn thuộc lịch học mới -> Hủy slot cũ
        if (daysChanged) {
          const dow = dateToDayOfWeek(slot.date);
          if (dow && !newScheduleDays.includes(dow)) {
            slot.status = "Đã hủy";
            slotsToUpdate.push(slot);
            continue;
          }
        }

        if (!multi && teacherId !== undefined && slot.teacherId !== teacherId) {
          slot.teacherId = teacherId;
          changed = true;
        }

        if (!multi && startTime !== undefined && slot.startTime !== startTime) {
          slot.startTime = startTime;
          changed = true;
        }

        if (!multi && endTime !== undefined && slot.endTime !== endTime) {
          slot.endTime = endTime;
          changed = true;
        }

        if (!multi && shiftId !== undefined) {
          const sNum = Number(shiftId);
          if (slot.shiftId !== sNum) {
            slot.shiftId = sNum;
            if (!startTime && !cls.startTime && shiftInfo) {
              slot.startTime = shiftInfo.startTime;
            }
            if (!endTime && !cls.endTime && shiftInfo) {
              slot.endTime = shiftInfo.endTime;
            }
            changed = true;
          }
        }

        if (subject !== undefined && cls.subject && slot.subject !== cls.subject) {
          slot.subject = cls.subject;
          changed = true;
        }

        if (meetingLink !== undefined && slot.meetingLink !== meetingLink) {
          slot.meetingLink = meetingLink;
          changed = true;
        }

        if (changed) {
          slotsToUpdate.push(slot);
        }
      }
    }

    if (slotsToUpdate.length > 0) {
      await repo.updateScheduleSlotsBatch(slotsToUpdate);
    }

    // 5. Nếu thứ học thay đổi: tự động sinh bổ sung các buổi học tương lai theo thứ mới
    let generationWarning = '';
    let generatedCount = 0;
    if (daysChanged && cls.isRecurring !== false && cls.status !== 'Đã kết thúc') {
      try {
        const bulkService = new BulkScheduleService(repo);
        const now = new Date();
        const endDateObj = new Date(now);
        endDateObj.setMonth(endDateObj.getMonth() + 3);
        const endDate = getTodayDateStrByDate(endDateObj);

        const genRes = await bulkService.generateRecurringSlots({
          classIds: [classId],
          startDate: today,
          endDate,
          scheduleDays: newScheduleDays,
          startTime: cls.startTime,
          endTime: cls.endTime,
          shiftId: cls.shiftId,
          overwriteExisting: false,
          actorId,
        });
        generatedCount = genRes.summary.createdCount;
        if (genRes.summary.conflictCount) generationWarning = 'Một số buổi trùng lịch nên chưa được tạo.';
      } catch {
        generationWarning = 'Đã lưu lớp nhưng chưa tạo đủ buổi mới. Hãy kiểm tra thời khóa biểu.';
      }
    }

    notifyPortal(cls.studentIds, 'schedule');
    const syncedSlotsCount = slotsToUpdate.length + generatedCount;

    // 6. Ghi Audit Log
    await repo.addAuditLog({
      action: 'UPDATE',
      userId: actorId,
      userName: auth.user.name,
      userRole: 'ADMIN',
      targetResource: 'CLASS_ASSIGNMENT',
      targetId: classId,
      details: `Cập nhật lớp ${classId} (${cls.name}) và đồng bộ ${syncedSlotsCount} ca học tương lai (date >= ${today})`,
    });

    return NextResponse.json({
      success: true,
      class: cls,
      syncedSlotsCount,
      warning: generationWarning,
      message: multi
        ? `Đã cập nhật lớp ${cls.name}. Lịch riêng và giáo viên từng ca được giữ nguyên.`
        : `Đã cập nhật lớp ${cls.name} và đồng bộ ${syncedSlotsCount} ca học tương lai`,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Lỗi khi cập nhật lớp học' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;
  const actorId = auth.user.id;
  let savedClassId: string | undefined;

  try {
    const body = await request.json();
    const {
      name,
      subject,
      teacherId,
      shiftId = 1,
      startTime = '18:30',
      endTime = '20:30',
      scheduleDays = [2, 4, 6],
      isRecurring = true,
      meetingLink = '',
      autoGenerateSchedule = true,
      generateMonths = 3,
      sections = [],
      allowDuplicateName = false,
    } = body;

    if (!name || !subject || !teacherId) {
      return NextResponse.json({ error: 'Vui lòng điền đủ Tên lớp, Môn học và Giảng viên phụ trách' }, { status: 400 });
    }

    const parsedStartTime = (startTime || '18:30').trim();
    const parsedEndTime = (endTime || '20:30').trim();
    const parsedIsRecurring = isRecurring !== undefined ? Boolean(isRecurring) : true;

    // Nếu khung giờ gửi lên khớp đúng một ca mẫu thì dùng ca đó; lớp dùng giờ
    // riêng vẫn giữ shift_id để lọc theo ca, nhưng giao diện luôn ưu tiên giờ thật.
    const [shifts, allClasses, teachers] = await Promise.all([
      ShiftService.getAllShifts(), repo.getAllClasses(), repo.getAllTeachers(),
    ]);
    const matchedShift = shifts.find(
      (s) => s.startTime === parsedStartTime && s.endTime === parsedEndTime
    );
    const resolvedShiftId = matchedShift ? matchedShift.id : Number(shiftId) || 1;
    const teacherIds = new Set(teachers.map(t => t.id));
    if (!teacherIds.has(teacherId)) {
      return NextResponse.json({ error: 'Không tìm thấy giảng viên phụ trách.' }, { status: 400 });
    }
    // Bấm lại sau khi mất phản hồi sẽ tạo thêm lớp cùng tên (nguồn của nhiều dòng
    // "Room 1 – Học Chì" giống nhau). Phải xác nhận rõ mới tạo lớp trùng tên.
    const sameName = allClasses.find(c => c.status !== 'Đã kết thúc' &&
      c.name.trim().toLocaleLowerCase('vi') === String(name).trim().toLocaleLowerCase('vi'));
    if (sameName && allowDuplicateName !== true) {
      return NextResponse.json({
        error: `Đã có lớp "${sameName.name}" (${sameName.id}). Mở lớp đó để thêm ca, hoặc xác nhận tạo thêm lớp cùng tên.`,
        existingClassId: sameName.id,
      }, { status: 409 });
    }
    const maxNum = allClasses.reduce((max, c) => {
      const match = String(c.id || '').match(/^CLS(\d+)$/i);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    const nextNum = maxNum + 1;
    const newId = `CLS${nextNum.toString().padStart(2, '0')}`;

    const newClass = {
      id: newId,
      name: name.trim(),
      subject: subject.trim(),
      teacherId,
      shiftId: resolvedShiftId,
      startTime: parsedStartTime,
      endTime: parsedEndTime,
      scheduleDays: Array.isArray(scheduleDays) ? scheduleDays.map(Number) : [2, 4, 6],
      isRecurring: parsedIsRecurring,
      tuitionFee: 0, // Cột cũ bắt buộc trong DB. Học phí được quản lý theo hóa đơn.
      meetingLink: meetingLink?.trim() || '',
      studentIds: [],
      status: 'Đang mở' as const,
      createdAt: new Date().toISOString(),
    };

    // Danh sách ca học cần tạo. Ưu tiên ca admin khai báo tường minh (nhiều ca);
    // nếu không có thì tạo 1 ca mặc định kế thừa lịch của lớp.
    const sectionInputs: Array<{
      name?: string;
      shiftId?: number;
      startTime?: string;
      endTime?: string;
      scheduleDays?: number[];
      teacherId?: string;
    }> = Array.isArray(sections) && sections.length > 0
      ? sections
      : [
          {
            name:
              (matchedShift?.name || 'Ca ' + resolvedShiftId) +
              ' (' + parsedStartTime + ' - ' + parsedEndTime + ')',
            shiftId: resolvedShiftId,
            startTime: parsedStartTime,
            endTime: parsedEndTime,
            scheduleDays: newClass.scheduleDays,
            teacherId,
          },
        ];

    const createdSections: ClassSection[] = [];
    const stamp = Date.now().toString().slice(-5);
    for (let i = 0; i < sectionInputs.length; i++) {
      const input = sectionInputs[i];
      const secStart = (input.startTime || parsedStartTime).trim();
      const secEnd = (input.endTime || parsedEndTime).trim();
      const secShiftId = input.shiftId !== undefined ? Number(input.shiftId) : resolvedShiftId;
      const secId = 'SEC_' + newId + '_' + stamp + '_' + i;
      const section: ClassSection = {
        id: secId,
        classId: newId,
        name: input.name || 'Ca ' + (i + 1) + ' (' + secStart + ' - ' + secEnd + ')',
        shiftId: secShiftId,
        startTime: secStart,
        endTime: secEnd,
        scheduleDays: Array.isArray(input.scheduleDays) && input.scheduleDays.length > 0
          ? input.scheduleDays.map(Number)
          : newClass.scheduleDays,
        teacherId: input.teacherId || teacherId,
        isActive: true,
        studentIds: [],
      };
      const error = invalidClassFields(section);
      if (error) return NextResponse.json({ error: `Ca ${i + 1}: ${error}` }, { status: 400 });
      if (!teacherIds.has(section.teacherId!)) {
        return NextResponse.json({ error: `Ca ${i + 1}: không tìm thấy giảng viên ${section.teacherId}.` }, { status: 400 });
      }
      createdSections.push(section);
    }
    const overlap = sameTeacherOverlap(createdSections);
    if (overlap) return NextResponse.json({ error: overlap }, { status: 400 });

    // Kiểm tra xong mọi ca mới ghi: lớp + toàn bộ ca trong hai lượt ghi. Giáo
    // viên phụ trách được suy ra từ lớp/ca (không cập nhật từng hồ sơ giáo viên).
    await repo.createClass(newClass);
    savedClassId = newId;
    try {
      await repo.createClassSections(createdSections);
    } catch (err) {
      // Lớp đã lưu: báo mã lớp để quản trị thêm ca vào đúng lớp, không tạo lại.
      return NextResponse.json({
        error: `Đã lưu lớp ${newId} (${newClass.name}) nhưng chưa lưu được ca học: ${err instanceof Error ? err.message : 'lỗi không rõ'}. ` +
          `Không bấm tạo lại; mở lớp ${newId} để thêm ca rồi dùng "Lên lịch nhanh".`,
        classId: newId,
        savedClass: newClass,
        stage: 'sections',
      }, { status: 500 });
    }
    const teacher = teachers.find(t => t.id === teacherId);

    await repo.addAuditLog({
      action: 'CREATE',
      userId: actorId,
      userName: auth.user.name,
      userRole: 'ADMIN',
      targetResource: 'CLASS',
      targetId: newId,
      details: `Tạo lớp học mới ${newId} - ${newClass.name} phụ trách bởi ${teacher?.name || teacherId}`,
    });

    let bulkScheduleResult = null;
    // Nếu isRecurring = true hoặc autoGenerateSchedule = true: sinh lịch tự động từ ngày hôm nay đến hết generateMonths tháng tới (mặc định 3 tháng)
    const shouldGenerate = parsedIsRecurring || autoGenerateSchedule;
    if (shouldGenerate) {
      const bulkService = new BulkScheduleService(repo);
      const now = new Date();
      const startDate = now.toISOString().split('T')[0];
      const endDateObj = new Date(now);
      const monthsToAdd = Math.max(1, Number(generateMonths) || (parsedIsRecurring ? 3 : 1));
      endDateObj.setMonth(endDateObj.getMonth() + monthsToAdd);
      const endDate = endDateObj.toISOString().split('T')[0];

      // Khi lớp có nhiều ca, không gửi override ở mức lớp để ca nào giữ lịch riêng của ca đó.
      const hasMultipleSections = createdSections.length > 1;
      try {
        bulkScheduleResult = await bulkService.generateRecurringSlots({
          classIds: [newId],
          startDate,
          endDate,
          shiftId: hasMultipleSections ? undefined : newClass.shiftId,
          startTime: hasMultipleSections ? undefined : newClass.startTime,
          endTime: hasMultipleSections ? undefined : newClass.endTime,
          scheduleDays: hasMultipleSections ? undefined : newClass.scheduleDays,
          overwriteExisting: false,
          actorId,
        });
      } catch (err) {
        // Lớp và ca đã lưu. Sinh lịch lại cho cùng lớp không tạo trùng buổi.
        return NextResponse.json({
          success: true,
          class: newClass,
          classId: newId,
          bulkScheduleResult: null,
          sectionCount: createdSections.length,
          stage: 'schedule',
          warning: `Đã lưu lớp ${newId} và ${createdSections.length} ca nhưng chưa sinh được lịch: ${err instanceof Error ? err.message : 'lỗi không rõ'}. ` +
            `Không tạo lại lớp; dùng "Lên lịch nhanh" cho lớp ${newId} (chạy lại an toàn, không tạo trùng buổi).`,
          message: `Đã tạo lớp ${newClass.name} (${newId}).`,
        });
      }
    }

    return NextResponse.json({
      success: true,
      class: newClass,
      classId: newId,
      bulkScheduleResult,
      sectionCount: createdSections.length,
      message: `Tạo lớp ${newClass.name} (${newId}) với ${createdSections.length} ca học thành công!${
        bulkScheduleResult ? ` Đã tự động sinh ${bulkScheduleResult.summary.createdCount} buổi học cho các ngày tới.` : ''
      }`,
    });
  } catch (error: any) {
    const message = error?.message || 'Lỗi khi tạo lớp học';
    return NextResponse.json(savedClassId
      ? { error: `Đã lưu lớp ${savedClassId} nhưng bước sau bị lỗi: ${message}. Không tạo lại; mở lớp ${savedClassId} để kiểm tra ca và lịch.`, classId: savedClassId }
      : { error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const actorId = auth.user.id;

    if (!id) {
      return NextResponse.json({ error: "Thiếu mã lớp học cần xóa" }, { status: 400 });
    }

    const cls = await repo.getClassById(id);
    if (!cls) {
      return NextResponse.json({ error: "Không tìm thấy lớp học" }, { status: 404 });
    }

    // 1. Gỡ lớp khỏi assignedClassIds của giáo viên chính và các ca
    const teachersToUpdate = new Set<string>();
    if (cls.teacherId) teachersToUpdate.add(cls.teacherId);
    try {
      const sections = await repo.getClassSections(id);
      for (const sec of sections) {
        if (sec.teacherId) teachersToUpdate.add(sec.teacherId);
      }
    } catch (_) {}

    for (const tid of teachersToUpdate) {
      try {
        const teacher = await repo.getTeacherById(tid);
        if (teacher && Array.isArray(teacher.assignedClassIds) && teacher.assignedClassIds.includes(id)) {
          teacher.assignedClassIds = teacher.assignedClassIds.filter((cid) => cid !== id);
          await repo.updateTeacher(teacher);
        }
      } catch (_) {}
    }

    // 2. Đánh dấu hủy các ca tương lai bằng 1 thao tác batch (tránh vượt subrequests của Cloudflare Workers)
    const today = getTodayDateStr();
    const allSlots = await repo.getScheduleSlotsForUpdate({ classId: id, dateFrom: today });
    let cancelledSlotsCount = 0;
    const slotsToCancel: ScheduleSlot[] = [];

    for (const slot of allSlots) {
      // Buổi đã hoàn thành (kể cả hôm nay) là căn cứ tính lương, không hủy.
      if (slot.status !== "Đã hủy" && slot.status !== "Đã hoàn thành") {
        slot.status = "Đã hủy";
        slotsToCancel.push(slot);
        cancelledSlotsCount++;
      }
    }

    if (slotsToCancel.length > 0) {
      await repo.updateScheduleSlotsBatch(slotsToCancel);
    }

    // 3. Xóa lớp học
    await repo.deleteClass(id);

    await repo.addAuditLog({
      action: "DELETE",
      userId: actorId,
      userName: auth.user.name,
      userRole: "ADMIN",
      targetResource: "CLASS",
      targetId: id,
      details: "Xóa lớp học " + id + " - " + cls.name + " và hủy " + cancelledSlotsCount + " ca học tương lai (date >= " + today + ")",
    });

    return NextResponse.json({
      success: true,
      cancelledSlotsCount,
      message: "Đã xóa lớp học " + id + " (" + cls.name + ") và hủy " + cancelledSlotsCount + " ca học tương lai thành công",
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || "Lỗi khi xóa lớp học" }, { status: 500 });
  }
}
