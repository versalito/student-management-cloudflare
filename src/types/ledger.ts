export interface ManualExpense {
  id: string; // EXP_...
  title: string;
  amount: number;
  category: 'Mặt bằng' | 'Thiết bị' | 'Giáo trình' | 'Vận hành' | 'Khác';
  expenseDate: string; // YYYY-MM-DD
  note?: string;
  createdBy: string;
  createdAt: string;
}

export interface TeacherTimesheetSummary {
  teacherId: string;
  teacherName: string;
  month: string;
  totalSessions: number;        // Số ca dùng để tính lương (đã chấm công, hoặc ca đã dạy)
  scheduledSessions?: number;   // Tổng số ca được xếp trong tháng
  checkedInSessions?: number;   // Số ca giáo viên đã chấm công
  lateSessions?: number;        // Số ca đi muộn
  ratePerSession: number;       // đ/ca; kỳ đã chốt = đơn giá lúc chốt
  totalEarnings: number;        // chưa gồm thưởng
  /** Bản sao (cùng lớp, cùng giáo viên, đúng cùng giờ) chỉ tính một lần. */
  mergedSessions?: number;
  /** Buổi vẫn được tính nhưng chồng một phần giờ với buổi khác cùng lớp: cần kiểm tra. */
  overlapSessions?: number;
  status: 'CHƯA_CHỐT' | 'ĐÃ_CHỐT' | 'ĐÃ_CHI';
}

export interface LedgerMonthlySummary {
  month: string;
  totalRevenue: number;
  totalTeacherExpense: number;
  totalManualExpense: number;
  totalExpense: number;
  netProfit: number;
  invoicesCount: number;
  teacherSessionsCount: number;
  teacherScheduledCount?: number; // Tổng ca xếp lịch (để đối chiếu với ca đã chấm)
  expenses: ManualExpense[];
}
