import { IRepository } from '@/repositories/IRepository';
import { repo as defaultRepo } from '@/repositories';
import { ShiftService } from './ShiftService';
import { ClassDayIndex } from './ConflictEngine';
import { ScheduleSlot, ScheduleConflict } from '@/types/schedule';
import { ClassEntity, ClassSection } from '@/types/classroom';

export interface BulkGenerateParams {
  classIds: string[]; // ['CLS01', ...] hoặc ['all']
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  shiftId?: number;
  startTime?: string;
  endTime?: string;
  scheduleDays?: number[];
  onlySectionId?: string;
  overwriteExisting?: boolean;
  actorId?: string;
  /** Chỉ tính toán và trả về kế hoạch, không ghi gì xuống cơ sở dữ liệu. */
  previewOnly?: boolean;
}

export interface BulkGenerateConflictItem {
  classId: string;
  date: string;
  shiftId: number;
  conflicts: ScheduleConflict[];
}

export interface BulkGenerateResult {
  summary: {
    totalAttempted: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    conflictCount: number;
  };
  createdSlots: ScheduleSlot[];
  conflicts: BulkGenerateConflictItem[];
}

export class BulkScheduleService {
  constructor(private repo: IRepository = defaultRepo) {}

  public async generateRecurringSlots(params: BulkGenerateParams): Promise<BulkGenerateResult> {
    const {
      classIds,
      startDate,
      endDate,
      shiftId: overrideShiftId,
      startTime: overrideStartTime,
      endTime: overrideEndTime,
      scheduleDays: overrideScheduleDays,
      overwriteExisting = false,
      actorId = 'SYSTEM',
      previewOnly = false,
    } = params;

    // 1. Đọc lớp, khung giờ và ca của các lớp cần sinh lịch: mỗi loại một lượt đọc,
    // không đọc riêng từng lớp/giáo viên/ca trong vòng lặp (giới hạn subrequest của Worker).
    const [allClasses, shifts] = await Promise.all([this.repo.getAllClasses(), ShiftService.getAllShifts()]);
    const isAll = classIds.length === 0 || classIds.includes('all') || classIds.includes('ALL');
    const idSet = new Set(classIds);
    const targetClasses: ClassEntity[] = isAll
      ? allClasses.filter(c => c.status === 'Đang mở')
      : allClasses.filter(c => idSet.has(c.id));

    if (targetClasses.length === 0) {
      return {
        summary: {
          totalAttempted: 0,
          createdCount: 0,
          updatedCount: 0,
          skippedCount: 0,
          conflictCount: 0,
        },
        createdSlots: [],
        conflicts: [],
      };
    }

    const targetIds = targetClasses.map(c => c.id);
    const [sectionRows, existingSlots] = await Promise.all([
      targetIds.length === 1 ? this.repo.getClassSections(targetIds[0]) : this.repo.getAllClassSections(),
      // Chỉ các buổi của đúng lớp trong khoảng ngày cần sinh, đọc đủ mọi trang.
      this.repo.getScheduleSlotsForUpdate({ classIds: targetIds, dateFrom: startDate, dateTo: endDate }),
    ]);

    // Mỗi lớp có thể có nhiều ca học: sinh lịch cho từng ca đang mở.
    // Lớp cũ chưa có ca (dữ liệu legacy) thì tự suy một "ca ảo" từ thông tin lớp.
    const sectionsByClass = new Map<string, ClassSection[]>();
    for (const section of sectionRows) {
      if (section.isActive === false || !targetIds.includes(section.classId)) continue;
      const list = sectionsByClass.get(section.classId) ?? [];
      list.push(section);
      sectionsByClass.set(section.classId, list);
    }
    for (const cls of targetClasses) {
      if (sectionsByClass.has(cls.id)) continue;
      sectionsByClass.set(cls.id, [{
        id: '',
        classId: cls.id,
        name: cls.name || 'Ca học',
        shiftId: cls.shiftId,
        startTime: cls.startTime,
        endTime: cls.endTime,
        scheduleDays: [...(cls.scheduleDays || [])],
        teacherId: cls.teacherId,
        isActive: true,
        studentIds: [],
      }]);
    }
    const shiftMap = new Map<number, (typeof shifts)[0]>();
    shifts.forEach(s => shiftMap.set(s.id, s));

    // Chuẩn bị danh sách ngày từ startDate đến endDate
    const dateList: string[] = [];
    const [sY, sM, sD] = startDate.split('-').map(Number);
    const [eY, eM, eD] = endDate.split('-').map(Number);
    const curr = new Date(Date.UTC(sY, sM - 1, sD));
    const end = new Date(Date.UTC(eY, eM - 1, eD));

    while (curr <= end) {
      const y = curr.getUTCFullYear();
      const m = String(curr.getUTCMonth() + 1).padStart(2, '0');
      const d = String(curr.getUTCDate()).padStart(2, '0');
      dateList.push(`${y}-${m}-${d}`);
      curr.setUTCDate(curr.getUTCDate() + 1);
    }

    let totalAttempted = 0;
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let conflictCount = 0;

    const createdSlots: ScheduleSlot[] = [];
    const conflicts: BulkGenerateConflictItem[] = [];

    // Tra cứu trong bộ nhớ: buổi đã có theo ca + ngày (hoặc lớp + ngày với buổi
    // cũ chưa gán ca) và theo lớp + ngày để kiểm tra trùng. Chạy lại cùng khoảng
    // ngày sẽ gặp buổi đã tạo nên không tạo trùng.
    const existingByKey = new Map<string, ScheduleSlot>();
    const slotKey = (classId: string, sectionId: string, date: string) =>
      sectionId ? 'S|' + sectionId + '|' + date : 'C|' + classId + '|' + date;
    for (const slot of existingSlots) {
      if (slot.status === 'Đã hủy') continue;
      const key = slotKey(slot.classId, slot.sectionId || '', slot.date);
      if (!existingByKey.has(key)) existingByKey.set(key, slot);
    }
    const index = new ClassDayIndex(existingSlots);
    const slotsToCreate: ScheduleSlot[] = [];
    const slotsToUpdate: ScheduleSlot[] = [];

    // Duyệt qua từng ngày, mỗi ca học (section) của lớp sinh slot riêng.
    for (const dateStr of dateList) {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dateObj = new Date(Date.UTC(y, m - 1, d));
      const jsDay = dateObj.getUTCDay(); // 0: CN, 1: T2, 2: T3, ..., 6: T7
      const dayOfWeek = jsDay === 0 ? 8 : jsDay + 1; // 2..7 cho T2..T7, 8 cho CN

      for (const cls of targetClasses) {
        const sections = sectionsByClass.get(cls.id) || [];

        for (const section of sections) {
          if (params.onlySectionId && params.onlySectionId !== section.id) continue;
          // Override lịch (quick schedule) áp cho mọi ca; ngược lại ưu tiên thứ của ca, fallback về lớp.
          const sectionDays = overrideScheduleDays && overrideScheduleDays.length > 0
            ? overrideScheduleDays
            : (section.scheduleDays && section.scheduleDays.length > 0
                ? section.scheduleDays
                : cls.scheduleDays || []);

          if (!sectionDays.includes(dayOfWeek)) {
            continue;
          }

          totalAttempted++;

          const rawShiftId = overrideShiftId !== undefined && overrideShiftId !== null
            ? Number(overrideShiftId)
            : (section.shiftId ?? cls.shiftId ?? 1);
          const currentShiftId = Number(rawShiftId) || 1;

          const defaultShift = shiftMap.get(currentShiftId) || shifts[0] || {
            id: currentShiftId,
            startTime: '18:30',
            endTime: '20:30',
          };

          const slotStartTime = overrideStartTime || section.startTime || cls.startTime || defaultShift.startTime || '18:30';
          const slotEndTime = overrideEndTime || section.endTime || cls.endTime || defaultShift.endTime || '20:30';
          const slotTeacherId = section.teacherId || cls.teacherId;

          // Ưu tiên khớp theo sectionId; dữ liệu cũ chưa có sectionId thì khớp theo lớp + ngày.
          const existingSlot = existingByKey.get(slotKey(cls.id, section.id, dateStr));

          if (existingSlot) {
            // Buổi đã hoàn thành là căn cứ tính lương: không ghi đè giáo viên/giờ.
            if (overwriteExisting && existingSlot.status !== 'Đã hoàn thành') {
              const updatedSlot: ScheduleSlot = {
                ...existingSlot,
                sectionId: section.id || existingSlot.sectionId,
                teacherId: slotTeacherId,
                shiftId: currentShiftId,
                startTime: slotStartTime,
                endTime: slotEndTime,
                subject: cls.subject || existingSlot.subject,
                meetingLink: cls.meetingLink || existingSlot.meetingLink,
                status: 'Đã lên lịch',
              };

              const check = index.conflicts(updatedSlot, existingSlot.id);
              if (check.hasConflict) {
                conflictCount++;
                conflicts.push({
                  classId: cls.id,
                  date: dateStr,
                  shiftId: currentShiftId,
                  conflicts: check.conflicts,
                });
              } else {
                slotsToUpdate.push(updatedSlot);
                index.replace(existingSlot, updatedSlot);
                existingByKey.set(slotKey(cls.id, section.id, dateStr), updatedSlot);
                updatedCount++;
                createdSlots.push(updatedSlot);
              }
            } else {
              skippedCount++;
            }
            continue;
          }

          // Trường hợp chưa có slot: Kiểm tra xung đột
          const candidateSlot: ScheduleSlot = {
            id: '',
            classId: cls.id,
            sectionId: section.id || undefined,
            teacherId: slotTeacherId,
            date: dateStr,
            shiftId: currentShiftId,
            startTime: slotStartTime,
            endTime: slotEndTime,
            subject: cls.subject || cls.name,
            topic: `Buổi học định kỳ - ${cls.name}`,
            meetingLink: cls.meetingLink || '',
            status: 'Đã lên lịch',
          };

          const conflictResult = index.conflicts(candidateSlot);

          if (conflictResult.hasConflict) {
            conflictCount++;
            conflicts.push({
              classId: cls.id,
              date: dateStr,
              shiftId: currentShiftId,
              conflicts: conflictResult.conflicts,
            });
          } else {
            slotsToCreate.push(candidateSlot);
            index.add(candidateSlot);
            existingByKey.set(slotKey(cls.id, section.id, dateStr), candidateSlot);
            createdCount++;
            createdSlots.push(candidateSlot);
          }
        }
      }
    }

    // Cấp mã sau khi biết số buổi cần tạo: không có buổi mới thì không đọc mã lớn nhất.
    if (slotsToCreate.length > 0) {
      let maxNum = await this.repo.getMaxScheduleSlotNumber();
      for (const slot of slotsToCreate) {
        maxNum++;
        slot.id = `SCH${maxNum.toString().padStart(4, '0')}`;
      }
    }

    // Ghi theo lô thay vì gọi riêng từng ca.
    if (!previewOnly && slotsToCreate.length > 0) {
      await this.repo.createScheduleSlotsBatch(slotsToCreate);
    }
    if (!previewOnly && slotsToUpdate.length > 0) {
      await this.repo.updateScheduleSlotsBatch(slotsToUpdate);
    }

    // Ghi nhận Audit Log tổng kết
    if (!previewOnly) {
      await this.repo.addAuditLog({
        action: 'CREATE',
        userId: actorId,
        userName: actorId === 'SYSTEM' ? 'Hệ thống' : actorId,
        userRole: 'ADMIN',
        targetResource: 'SCHEDULE',
        targetId: 'BULK_GENERATE',
        details: `Sinh lịch lặp dài hạn từ ${startDate} đến ${endDate}: Tạo mới ${createdCount}, Cập nhật ${updatedCount}, Bỏ qua ${skippedCount}, Xung đột ${conflictCount} (Tổng quét: ${totalAttempted}) cho ${targetClasses.length} lớp.`,
      });
    }

    return {
      summary: {
        totalAttempted,
        createdCount,
        updatedCount,
        skippedCount,
        conflictCount,
      },
      createdSlots,
      conflicts,
    };
  }
}
