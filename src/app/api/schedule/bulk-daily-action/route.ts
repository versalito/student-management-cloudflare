import { NextResponse } from 'next/server';
import { repo } from '@/repositories';
import { ShiftService } from '@/services/ShiftService';
import { ClassDayIndex } from '@/services/ConflictEngine';
import { authenticate } from '@/lib/auth/session';
import type { ScheduleSlot } from '@/types/schedule';

export const dynamic = 'force-dynamic';

export type DailyActionType = 'RESCHEDULE_DAY' | 'SHIFT_MIGRATION' | 'CANCEL_DAY';

interface DailyConflict {
  slotId: string;
  classId: string;
  shiftId: number;
  error?: string;
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;
  const actorId = auth.user.id;

  try {
    const body = await request.json();
    const {
      currentDate,
      action,
      targetDate,
      fromShiftId,
      toShiftId,
      cancelStatus = 'Đã hủy', // 'Đã hủy' | 'Đổi lịch'
    } = body;

    if (!currentDate || !action) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng cung cấp currentDate và action' },
        { status: 400 }
      );
    }
    if (!['RESCHEDULE_DAY', 'SHIFT_MIGRATION', 'CANCEL_DAY'].includes(action)) {
      return NextResponse.json(
        { success: false, error: `Hành động ${action} không hợp lệ` },
        { status: 400 }
      );
    }
    if (action === 'RESCHEDULE_DAY' && !targetDate) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng cung cấp targetDate khi dời ngày' },
        { status: 400 }
      );
    }
    if (action === 'SHIFT_MIGRATION' && (fromShiftId === undefined || toShiftId === undefined)) {
      return NextResponse.json(
        { success: false, error: 'Vui lòng cung cấp fromShiftId và toShiftId' },
        { status: 400 }
      );
    }

    // Đọc một lần (đủ cột, đủ trang) các buổi của ngày gốc và ngày đích để kiểm
    // tra trùng trong bộ nhớ, rồi ghi lại theo lô.
    const moving = action === 'RESCHEDULE_DAY' && targetDate !== currentDate;
    const [dayRows, targetRows] = await Promise.all([
      repo.getScheduleSlotsForUpdate({ date: currentDate }),
      moving ? repo.getScheduleSlotsForUpdate({ date: targetDate }) : Promise.resolve([]),
    ]);
    // Buổi đã hoàn thành là căn cứ tính lương: không dời, đổi ca hay hủy.
    const daySlots = dayRows.filter(s => s.status !== 'Đã hủy' && s.status !== 'Đã hoàn thành');
    const protectedCount = dayRows.filter(s => s.status === 'Đã hoàn thành').length;

    if (daySlots.length === 0) {
      return NextResponse.json({
        success: true,
        affectedCount: 0,
        protectedCount,
        message: `Không có ca học nào hoạt động trong ngày ${currentDate}`,
        updatedSlots: [],
      });
    }

    const index = new ClassDayIndex([...dayRows, ...targetRows]);
    const updatedSlots: ScheduleSlot[] = [];
    const conflicts: DailyConflict[] = [];
    /** Kiểm tra trùng với dữ liệu đã nạp và các buổi vừa đổi trong cùng lượt. */
    const apply = (slot: ScheduleSlot, candidate: ScheduleSlot, check: boolean) => {
      const result = check ? index.conflicts(candidate, slot.id) : null;
      if (result?.hasConflict) {
        conflicts.push({ slotId: slot.id, classId: slot.classId, shiftId: slot.shiftId, error: result.message });
        return;
      }
      index.replace(slot, candidate);
      updatedSlots.push(candidate);
    };
    let details: string;

    if (action === 'RESCHEDULE_DAY') {
      for (const slot of daySlots) {
        apply(slot, { ...slot, date: targetDate, status: 'Đã lên lịch' }, true);
      }
      details = `Dời toàn bộ ca học từ ngày ${currentDate} sang ngày ${targetDate}: thành công ${updatedSlots.length}/${daySlots.length} ca.${conflicts.length > 0 ? ` Có ${conflicts.length} ca xung đột.` : ''}`;
    } else if (action === 'SHIFT_MIGRATION') {
      const targetShift = await ShiftService.getShiftById(Number(toShiftId));
      if (!targetShift) {
        return NextResponse.json(
          { success: false, error: `Không tìm thấy ca học đích với id ${toShiftId}` },
          { status: 400 }
        );
      }
      const matchingSlots = daySlots.filter(s => s.shiftId === Number(fromShiftId));
      for (const slot of matchingSlots) {
        apply(slot, {
          ...slot,
          shiftId: targetShift.id,
          startTime: targetShift.startTime,
          endTime: targetShift.endTime,
        }, true);
      }
      details = `Chuyển ca học trong ngày ${currentDate} từ Ca ${fromShiftId} sang ${targetShift.name}: thành công ${updatedSlots.length}/${matchingSlots.length} ca.`;
    } else {
      const finalStatus: ScheduleSlot['status'] = cancelStatus === 'Đổi lịch' ? 'Đổi lịch' : 'Đã hủy';
      for (const slot of daySlots) apply(slot, { ...slot, status: finalStatus }, false);
      details = `Đổi trạng thái toàn bộ ${updatedSlots.length} ca học ngày ${currentDate} sang "${finalStatus}".`;
    }

    await repo.updateScheduleSlotsBatch(updatedSlots);
    await repo.addAuditLog({
      action: 'SCHEDULE_CHANGE',
      userId: actorId,
      userName: auth.user.name,
      userRole: 'ADMIN',
      targetResource: 'SCHEDULE',
      targetId: currentDate,
      details: details + (protectedCount ? ` Giữ nguyên ${protectedCount} ca đã hoàn thành.` : ''),
    });

    return NextResponse.json({
      success: true,
      action,
      currentDate,
      affectedCount: updatedSlots.length,
      protectedCount,
      conflicts,
      message: `Thực hiện ${action} cho ngày ${currentDate} thành công (${updatedSlots.length} ca bị ảnh hưởng).`,
      updatedSlots,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Lỗi khi thực hiện thao tác theo ngày' },
      { status: 500 }
    );
  }
}
