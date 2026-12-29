import { NextResponse } from 'next/server';
import { repo } from '@/repositories';
import { ShiftService } from '@/services/ShiftService';
import { ClassDayIndex } from '@/services/ConflictEngine';
import { authenticate } from '@/lib/auth/session';
import type { ScheduleSlot } from '@/types/schedule';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;
  const actorId = auth.user.id;

  try {
    const body = await request.json();
    const {
      classId,
      fromDate,
      targetShiftId,
      targetTeacherId,
      targetMeetingLink,
    } = body;

    if (!classId || !fromDate) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng cung cấp classId và fromDate' },
        { status: 400 }
      );
    }

    let targetShift = null;
    if (targetShiftId !== undefined && targetShiftId !== null) {
      targetShift = await ShiftService.getShiftById(Number(targetShiftId));
      if (!targetShift) {
        return NextResponse.json(
          { success: false, error: `Không tìm thấy ca học với id ${targetShiftId}` },
          { status: 400 }
        );
      }
    }

    // Một lượt đọc (đủ cột, đủ trang) cho cả kiểm tra trùng lẫn ghi lại; xung đột
    // chỉ xét trong cùng lớp nên không cần đọc buổi của lớp khác.
    const classSlots = await repo.getScheduleSlotsForUpdate({ classId, dateFrom: fromDate });
    // Buổi đã hoàn thành là căn cứ tính lương: không đổi giáo viên/giờ.
    const targetSlots = classSlots.filter(s => s.status !== 'Đã hủy' && s.status !== 'Đã hoàn thành');
    const protectedCount = classSlots.filter(s => s.status === 'Đã hoàn thành').length;

    if (targetSlots.length === 0) {
      return NextResponse.json({
        success: true,
        updatedCount: 0,
        protectedCount,
        message: 'Không tìm thấy ca học nào phù hợp để cập nhật',
        updatedSlots: [],
      });
    }

    const index = new ClassDayIndex(classSlots);
    const updatedSlots: ScheduleSlot[] = [];
    const conflictErrors = [];

    for (const slot of targetSlots) {
      const updatedSlot = {
        ...slot,
        shiftId: targetShift ? targetShift.id : slot.shiftId,
        startTime: targetShift ? targetShift.startTime : slot.startTime,
        endTime: targetShift ? targetShift.endTime : slot.endTime,
        teacherId: targetTeacherId !== undefined && targetTeacherId !== '' ? targetTeacherId : slot.teacherId,
        meetingLink: targetMeetingLink !== undefined && targetMeetingLink !== '' ? targetMeetingLink : slot.meetingLink,
      };

      // Kiểm tra xung đột lịch học trước khi cập nhật
      const conflictCheck = index.conflicts(updatedSlot, slot.id);
      if (conflictCheck.hasConflict) {
        conflictErrors.push({
          slotId: slot.id,
          date: slot.date,
          error: conflictCheck.message,
        });
        continue;
      }

      index.replace(slot, updatedSlot);
      updatedSlots.push(updatedSlot);
    }

    await repo.updateScheduleSlotsBatch(updatedSlots);

    // Ghi AuditLog
    await repo.addAuditLog({
      action: 'SCHEDULE_CHANGE',
      userId: actorId,
      userName: auth.user.name,
      userRole: 'ADMIN',
      targetResource: 'SCHEDULE',
      targetId: classId,
      details: `Thay đổi lịch từ ngày ${fromDate} về sau cho lớp ${classId}: đã cập nhật ${updatedSlots.length}/${targetSlots.length} ca.${targetShift ? ` Ca mới: ${targetShift.name}.` : ''}${targetTeacherId ? ` GV mới: ${targetTeacherId}.` : ''}${protectedCount ? ` Giữ nguyên ${protectedCount} ca đã hoàn thành.` : ''}`,
    });

    return NextResponse.json({
      success: true,
      updatedCount: updatedSlots.length,
      totalMatched: targetSlots.length,
      protectedCount,
      conflicts: conflictErrors,
      message: `Đã cập nhật thành công ${updatedSlots.length}/${targetSlots.length} ca học từ ngày ${fromDate}` +
        (protectedCount ? `; giữ nguyên ${protectedCount} ca đã hoàn thành` : ''),
      updatedSlots,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Lỗi xử lý thay đổi lịch từ nay về sau' },
      { status: 500 }
    );
  }
}
