import { NextResponse } from 'next/server';
import { repo } from '@/repositories';
import { AttendanceRecord, AttendanceStatus } from '@/types/attendance';
import { getTodayDateStr, getNowTimeStr, timeToMinutes, daysBetween } from '@/utils/date';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { getAttendanceRoster } from '@/services/AttendanceRosterService';
import type { ScheduleSlot } from '@/types/schedule';
import { evaluateSlotWindow } from '@/services/StudentSessionService';
import { authenticate, isSelfOrStaff } from '@/lib/auth/session';
import { getTeacherClassIds, teacherTeachesClass, teacherTeachesStudent } from '@/lib/auth/studentScope';
import { settleBookingsAttended } from '@/services/BookingService';
import { settleSlotStatusesFromAttendance } from '@/services/SlotSettlementService';

export const dynamic = 'force-dynamic';

/**
 * Trừ 1 buổi vào gói hoá đơn đang hoạt động của học sinh khi được ghi nhận có đi học.
 * Chỉ trừ cho các trạng thái tính là có mặt. Bọc lỗi để không làm hỏng thao tác điểm danh.
 */
async function deductSessionForAttendance(studentId: string, status: AttendanceStatus): Promise<void> {
  const countsAsAttended =
    status === 'Có mặt' || status === 'Đi muộn' || status === 'Điểm danh bù';
  if (!countsAsAttended) return;

  try {
    const invoices = await repo.getTuitionInvoicesByStudentId(studentId);
    const availableInvoice = (invoices || []).find(
      (inv) =>
        inv &&
        typeof inv.sessionCount === 'number' &&
        inv.sessionCount > 0 &&
        (inv.usedSessions || 0) < inv.sessionCount
    );
    if (availableInvoice) {
      availableInvoice.usedSessions = (availableInvoice.usedSessions || 0) + 1;
      await repo.updateTuitionInvoice(availableInvoice);
    }
  } catch {
    console.warn('[attendance] Không thể trừ buổi trong gói học.');
  }
}

export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER', 'STUDENT']);
  if (auth.response) return auth.response;

  // Học viên chỉ được đọc sổ điểm danh của chính mình.
  if (auth.user.role === 'STUDENT') {
    const requestedStudentId = new URL(request.url).searchParams.get('studentId');
    if (!isSelfOrStaff(auth.user, requestedStudentId)) {
      return NextResponse.json({ error: 'Không có quyền xem điểm danh của người khác' }, { status: 403 });
    }
  }

  // Giáo viên chỉ đọc sổ của lớp mình phụ trách.
  //
  // Trước đây nhánh này chỉ kiểm `classId` và trả sớm khi thiếu tham số, nên
  // `?slotId=` (đường trang Điểm danh dùng) bị chặn thành sổ rỗng, còn `?date=`
  // trả cả ngày của trung tâm. Giờ kiểm đúng khoá của từng nhánh rồi mới lọc.
  if (auth.user.role === 'TEACHER') {
    const searchParams = new URL(request.url).searchParams;
    const allowed = await getTeacherClassIds(auth.user.id);
    const requestedClassId = searchParams.get('classId');
    if (requestedClassId && !allowed.has(requestedClassId)) {
      return NextResponse.json({ error: 'Lớp này không thuộc phạm vi bạn phụ trách' }, { status: 403 });
    }

    const slotId = searchParams.get('slotId');
    if (slotId) {
      const slot = await repo.getScheduleSlotById(slotId);
      if (slot && !allowed.has(slot.classId)) {
        return NextResponse.json({ error: 'Ca này không thuộc phạm vi bạn phụ trách' }, { status: 403 });
      }
    }

    const requestedStudentId = searchParams.get('studentId');
    if (requestedStudentId && !(await teacherTeachesStudent(auth.user.id, requestedStudentId))) {
      return NextResponse.json({ error: 'Học viên này không thuộc lớp bạn phụ trách' }, { status: 403 });
    }

    // Không có khoá nào: đọc sổ trong ngày nhưng chỉ giữ lớp mình dạy.
    if (!requestedClassId && !slotId && !requestedStudentId) {
      const records = await repo.getAttendanceByDate(
        searchParams.get('date') || getTodayDateStr()
      );
      return NextResponse.json({
        records: records.filter((record) => allowed.has(record.classId)),
      });
    }
  }

  try {
    return await getAttendance(request, auth.user.role !== 'TEACHER');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi khi tải sổ điểm danh';
    return NextResponse.json({ records: [], error: message }, { status: 500 });
  }
}

function pendingRecord(slot: ScheduleSlot, studentId: string) {
  return {
    id: `ATT_ROSTER_${slot.id}_${studentId}`,
    scheduleSlotId: slot.id,
    studentId,
    classId: slot.classId,
    date: slot.date,
    status: 'Chưa điểm danh' as const,
    note: 'Học viên trong ca học',
    method: 'MANUAL' as const,
    updatedBy: 'SYSTEM',
    updatedAt: new Date().toISOString(),
  };
}

async function getAttendance(request: Request, allowStudentHistory: boolean) {
  const { searchParams } = new URL(request.url);
  const slotId = searchParams.get('slotId');
  const studentId = searchParams.get('studentId');
  const classId = searchParams.get('classId');
  const date = searchParams.get('date');

  let records: (AttendanceRecord | ReturnType<typeof pendingRecord>)[] = [];

  if (slotId) {
    const [stored, slot] = await Promise.all([
      repo.getAttendanceBySlotId(slotId),
      repo.getScheduleSlotById(slotId),
    ]);
    records = [...stored];
    if (slot) {
      const recorded = new Set(stored.map((r) => r.studentId));
      for (const id of await getAttendanceRoster(slot)) {
        if (!recorded.has(id)) records.push(pendingRecord(slot, id));
      }
    }
  } else if (classId) {
    records = await repo.getAttendanceByClassId(classId);
  } else if (studentId) {
    if (allowStudentHistory && searchParams.get('includePending') === 'true') {
      const today = getTodayDateStr();
      const [stored, classes] = await Promise.all([
        repo.getAttendanceByStudentId(studentId),
        repo.getAllClasses(),
      ]);
      const names = new Map(classes.map((cls) => [cls.id, cls.name]));
      // Chỉ dựng các dòng tạm của hôm nay. Lịch sử không thể suy từ ca hiện tại.
      const { slots } = !date || date === today
        ? await loadScheduleView({ studentId, date: today }, { classes })
        : { slots: [] };
      const todayById = new Map(slots.map((slot) => [slot.id, slot]));
      records = stored.filter((r) => !date || r.date === date);
      const recorded = new Set(records.map((r) => r.scheduleSlotId));
      for (const slot of slots) {
        if (!recorded.has(slot.id)) records.push(pendingRecord(slot, studentId));
      }
      return NextResponse.json({
        records: records.map((r) => {
          const slot = todayById.get(r.scheduleSlotId);
          return { ...r, className: names.get(r.classId), startTime: slot?.startTime, endTime: slot?.endTime };
        }),
      });
    }
    records = await repo.getAttendanceByStudentId(studentId);
  } else {
    // Không có filter: chỉ đọc sổ điểm danh của hôm nay (1 query theo index `idx_attendance_date`)
    // thay vì N+1 query cho từng lớp rồi gộp cả bảng.
    records = await repo.getAttendanceByDate(date || getTodayDateStr());
  }

  // Filter further by date, classId, slotId, studentId if multiple params provided
  if (date) {
    records = records.filter(r => r.date === date);
  }
  if (classId && slotId) {
    records = records.filter(r => r.classId === classId);
  }
  if (studentId && (slotId || classId)) {
    records = records.filter(r => r.studentId === studentId);
  }

  return NextResponse.json({ records });
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER', 'STUDENT']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json();

    // 1. Action: STUDENT_CHECKIN - Điểm danh nhanh phía học sinh (Self check-in)
    if (body.action === 'STUDENT_CHECKIN') {
      const { studentId, scheduleSlotId } = body;
      // Học viên chỉ tự điểm danh cho chính mình.
      if (!isSelfOrStaff(auth.user, studentId)) {
        return NextResponse.json(
          { success: false, error: 'Không có quyền điểm danh cho học viên khác' },
          { status: 403 }
        );
      }
      if (!studentId || !scheduleSlotId) {
        return NextResponse.json(
          { success: false, error: 'Thiếu thông tin studentId hoặc scheduleSlotId' },
          { status: 400 }
        );
      }

      // Slot tồn tại
      const slot = await repo.getScheduleSlotById(scheduleSlotId);
      if (!slot) {
        return NextResponse.json(
          { success: false, error: 'Ca học không tồn tại' },
          { status: 400 }
        );
      }

      // Cùng một lịch với session-state: đúng thứ trong ca, kể cả đổi
      // một buổi và đặt buổi lẻ. Không truyền classId (chế độ xem ca thay thế).
      const { slots } = await loadScheduleView({ studentId, date: slot.date });
      const effective = slots.find((s) => s.id === slot.id);
      if (!effective || effective.status === 'Đã hủy') {
        return NextResponse.json(
          { success: false, error: 'Buổi học không thuộc lịch hiện tại của học viên' },
          { status: 403 }
        );
      }

      const todayStr = getTodayDateStr();
      const nowTimeStr = getNowTimeStr();
      const dayOffset = daysBetween(slot.date, todayStr);
      const nowMins = timeToMinutes(nowTimeStr);
      const window = evaluateSlotWindow(effective, nowMins, dayOffset);

      if (!window.open) {
        return NextResponse.json(
          {
            success: false,
            error: `${window.reason}. Ca học ${effective.startTime} - ${effective.endTime}, hiện tại là ${nowTimeStr}.`,
            code: window.status === 'ended' ? 'SESSION_ENDED' : 'SESSION_NOT_OPEN',
          },
          { status: 400 }
        );
      }

      // Tính status theo mốc 30 phút:
      // Trong 30 phút đầu ca (từ startTime đến startTime + 30') -> 'Có mặt'
      // Sau 30 phút nhưng vẫn trong ca (đến endTime) -> 'Đi muộn'
      const startMins = timeToMinutes(effective.startTime);
      const currentElapsedMins = dayOffset * 1440 + nowMins;
      const status: AttendanceStatus = (currentElapsedMins <= startMins + 30) ? 'Có mặt' : 'Đi muộn';
      const newRecord: AttendanceRecord = {
        id: `ATT_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        scheduleSlotId: slot.id,
        classId: slot.classId,
        studentId: studentId,
        date: slot.date,
        status: status,
        checkinTime: nowTimeStr,
        method: 'STUDENT_QUICK',
        note: `Học sinh tự điểm danh nhanh lúc ${nowTimeStr} (${status})`,
        updatedBy: studentId,
        updatedAt: new Date().toISOString(),
      };

      const inserted = await repo.insertStudentCheckin(newRecord);
      if (!inserted) {
        const existing = (await repo.getAttendanceBySlotId(scheduleSlotId))
          .find((r) => r.studentId === studentId);
        return NextResponse.json(
          { success: false, error: 'Bạn đã được điểm danh trong ca học này rồi', record: existing },
          { status: 409 }
        );
      }
      const saved = newRecord;

      // Buổi lẻ đã dùng thì chốt `Đã học`, không cho huỷ nữa.
      await settleBookingsAttended(repo, [saved]);

      // Chốt buổi sang "Đã hoàn thành" khi buổi đã kết thúc, để lương giáo viên
      // và công nợ tính được (xem SlotSettlementService).
      await settleSlotStatusesFromAttendance([saved]);

      // Tự động trừ 1 buổi (usedSessions) khỏi gói hoá đơn đang hoạt động của học sinh.
      await deductSessionForAttendance(studentId, status);

      const studentObj = await repo.getStudentById(studentId);
      await repo.addAuditLog({
        userId: studentId,
        userName: studentObj?.name || `Học sinh ${studentId}`,
        userRole: 'STUDENT',
        action: 'ATTENDANCE_CHECK',
        targetResource: 'ATTENDANCE',
        targetId: saved.scheduleSlotId || saved.id,
        details: `Học sinh ${studentObj?.name || studentId} tự điểm danh nhanh: ${status} lúc ${nowTimeStr}`,
      });

      return NextResponse.json({ success: true, record: saved });
    }

    // Các nhánh còn lại là sổ điểm danh do giáo viên/quản trị ghi.
    if (auth.user.role === 'STUDENT') {
      return NextResponse.json(
        { success: false, error: 'Học viên chỉ được tự điểm danh, không được sửa sổ điểm danh' },
        { status: 403 }
      );
    }

    const updatedBy = auth.user.id;
    const updaterName = auth.user.name;
    const userRole = auth.user.role;

    // Giáo viên chỉ ghi sổ điểm danh cho lớp/ca mình phụ trách. Trước đây mọi
    // tài khoản TEACHER ghi được cho bất kỳ lớp nào (đổi trạng thái, trừ buổi
    // của học viên lớp khác).
    if (userRole === 'TEACHER') {
      const classIds = new Set<string>();
      for (const record of Array.isArray(body.records) ? body.records : []) {
        if (record?.classId) classIds.add(record.classId);
      }
      if (body.record?.classId) classIds.add(body.record.classId);
      if (body.classId) classIds.add(body.classId);
      for (const classId of classIds) {
        if (!(await teacherTeachesClass(updatedBy, classId))) {
          return NextResponse.json(
            { success: false, error: 'Lớp này không thuộc phạm vi bạn phụ trách' },
            { status: 403 }
          );
        }
      }
    }

    if (Array.isArray(body.records)) {
      // Bỏ qua các dòng chỉ để hiển thị trên sổ (học viên chưa được điểm danh).
      // Chỉ lưu những dòng có trạng thái thật, tránh ghi placeholder vào DB.
      const realRecords = (body.records as AttendanceRecord[]).filter(
        (r) => r && String(r.status) !== 'Chưa điểm danh'
      )
        // Người ghi sổ do phiên quyết định, không tin `updatedBy` client gửi lên.
        .map((r) => ({ ...r, updatedBy: updatedBy }));

      // Phải đọc sổ hiện có TRƯỚC khi lưu để biết dòng nào là mới, tránh trừ buổi trùng.
      const alreadyRecorded = new Set<string>();
      const slotIdsToCheck = Array.from(
        new Set(realRecords.map((r) => r.scheduleSlotId).filter(Boolean))
      );
      for (const sid of slotIdsToCheck) {
        const existing = await repo.getAttendanceBySlotId(sid);
        existing.forEach((r) => alreadyRecorded.add(`${r.scheduleSlotId}::${r.studentId}`));
      }

      const saved = await repo.saveAttendanceBatch(realRecords);
      await settleBookingsAttended(repo, saved);
      await settleSlotStatusesFromAttendance(saved);

      // Trừ buổi cho các bản ghi có mặt và chưa từng được ghi nhận trước đó.
      const toDeduct = realRecords.filter(
        (r) => !alreadyRecorded.has(`${r.scheduleSlotId}::${r.studentId}`)
      );
      for (const rec of toDeduct) {
        await deductSessionForAttendance(rec.studentId, rec.status);
      }

      await repo.addAuditLog({
        userId: updatedBy,
        userName: updaterName,
        userRole,
        action: 'ATTENDANCE_CHECK',
        targetResource: 'ATTENDANCE',
        targetId: body.slotId || 'BATCH',
        details: `Cập nhật sổ điểm danh cho ${saved.length} học viên (Ca: ${body.slotId || 'Nhiều ca'})`,
      });
      return NextResponse.json({ success: true, count: saved.length, records: saved });
    } else if (body.record) {
      if (body.record.status === 'Chưa điểm danh') {
        return NextResponse.json({ success: false, error: 'Chưa chọn trạng thái điểm danh' }, { status: 400 });
      }
      const existing = await repo.getAttendanceBySlotId(body.record.scheduleSlotId);
      const saved = await repo.saveAttendanceRecord({ ...body.record, updatedBy });
      await settleBookingsAttended(repo, [saved]);
      await settleSlotStatusesFromAttendance([saved]);
      if (!existing.some((r) => r.studentId === saved.studentId)) {
        await deductSessionForAttendance(saved.studentId, saved.status);
      }
      await repo.addAuditLog({
        userId: updatedBy,
        userName: updaterName,
        userRole,
        action: 'ATTENDANCE_CHECK',
        targetResource: 'ATTENDANCE',
        targetId: saved.scheduleSlotId || saved.id,
        details: `Cập nhật điểm danh cho học viên ${saved.studentId} trạng thái: ${saved.status}`,
      });
      return NextResponse.json({ success: true, record: saved });
    }
    return NextResponse.json({ success: false, error: 'Dữ liệu không hợp lệ' }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Không thể cập nhật điểm danh';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
