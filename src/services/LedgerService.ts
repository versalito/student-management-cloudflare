import { repo } from '../repositories';
import { ManualExpense, LedgerMonthlySummary, TeacherTimesheetSummary } from '../types/ledger';
import { overlappingSlots, payableSlots, sessionRate } from '../utils/teacherPay';
import { isClosedPayroll, monthRange } from './TuitionPayrollService';

export interface LedgerActor {
  id: string;
  name: string;
  role: string;
}

const SYSTEM_ACTOR: LedgerActor = { id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' };

export class LedgerService {
  private static expenses: Map<string, ManualExpense> = new Map();

  public static async addExpense(params: {
    title: string;
    amount: number;
    category?: 'Mặt bằng' | 'Thiết bị' | 'Giáo trình' | 'Vận hành' | 'Khác';
    expenseDate?: string;
    note?: string;
    createdBy?: string;
  }, actor: LedgerActor = SYSTEM_ACTOR): Promise<ManualExpense> {
    const id = 'EXP_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const exp: ManualExpense = {
      id,
      title: params.title,
      amount: Number(params.amount),
      category: params.category || 'Vận hành',
      expenseDate: params.expenseDate || new Date().toISOString().split('T')[0],
      note: params.note,
      createdBy: params.createdBy || actor.id,
      createdAt: new Date().toISOString()
    };
    this.expenses.set(id, exp);

    await repo.addAuditLog({
      action: 'CREATE',
      userId: exp.createdBy,
      userName: actor.name,
      userRole: actor.role,
      targetResource: 'FINANCE',
      targetId: id,
      details: 'Tạo khoản chi: ' + exp.title + ' - Số tiền: ' + exp.amount.toLocaleString('vi-VN') + ' đ',
    });

    return exp;
  }

  public static async deleteExpense(id: string, actor: LedgerActor = SYSTEM_ACTOR): Promise<boolean> {
    const exp = this.expenses.get(id);
    if (!exp) return false;
    this.expenses.delete(id);

    await repo.addAuditLog({
      action: 'DELETE',
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      targetResource: 'FINANCE',
      targetId: id,
      details: 'Xóa khoản chi: ' + exp.title + ' - ' + exp.amount + ' đ',
    });

    return true;
  }

  public static async getExpensesByMonth(month: string): Promise<ManualExpense[]> {
    return Array.from(this.expenses.values()).filter(e => e.expenseDate.startsWith(month));
  }

  public static async calculateMonthlyLedger(month: string): Promise<LedgerMonthlySummary> {
    const allInvoices = await repo.getAllTuitionInvoices();
    const monthInvoices = allInvoices.filter(inv => (inv.paidDate && inv.paidDate.startsWith(month)) || (inv.dueDate && inv.dueDate.startsWith(month)));
    const totalRevenue = monthInvoices.reduce((sum, inv) => sum + (Number(inv.paidAmount) || 0), 0);

    const { timesheets, monthSlots } = await this.buildTimesheets(month);
    const totalTeacherExpense = timesheets.reduce((sum, t) => sum + t.totalEarnings, 0);
    const totalTeacherSessions = timesheets.reduce((sum, t) => sum + t.totalSessions, 0);

    const manualList = await this.getExpensesByMonth(month);
    const totalManualExpense = manualList.reduce((sum, e) => sum + Number(e.amount), 0);

    const totalExpense = totalTeacherExpense + totalManualExpense;
    const netProfit = totalRevenue - totalExpense;

    return {
      month,
      totalRevenue,
      totalTeacherExpense,
      totalManualExpense,
      totalExpense,
      netProfit,
      invoicesCount: monthInvoices.length,
      teacherSessionsCount: totalTeacherSessions,
      teacherScheduledCount: monthSlots.filter(s => s.status !== 'Đã hủy').length,
      expenses: manualList,
    };
  }

  public static async getTeacherTimesheets(month: string): Promise<TeacherTimesheetSummary[]> {
    return (await this.buildTimesheets(month)).timesheets;
  }

  /**
   * Bảng công tháng (chi phí trước thưởng). Kỳ đã chốt lấy số buổi và tiền đã
   * chốt trong bảng lương để đổi đơn giá sau đó không làm đổi số liệu cũ.
   */
  private static async buildTimesheets(month: string) {
    const [teachers, monthSlots, payrolls] = await Promise.all([
      repo.getAllTeachers(),
      repo.getScheduleSlotsForUpdate(monthRange(month)),
      repo.getAllPayrollRecords(month),
    ]);

    const timesheets: TeacherTimesheetSummary[] = teachers.map(tc => {
      const tcSlots = monthSlots.filter(s => s.teacherId === tc.id);
      const scheduledSlots = tcSlots.filter(s => s.status !== 'Đã hủy');
      const checkedInSlots = tcSlots.filter(s => !!s.checkinTime);
      const paidSlots = payableSlots(tcSlots);
      const lateSlots = tcSlots.filter(s => s.checkinStatus === 'Đi muộn');
      const closed = payrolls.find(p => p.teacherId === tc.id && p.month === month && isClosedPayroll(p));
      const base = {
        teacherId: tc.id,
        teacherName: tc.name,
        month,
        scheduledSessions: scheduledSlots.length,
        checkedInSessions: checkedInSlots.length,
        lateSessions: lateSlots.length,
        mergedSessions: tcSlots.filter(s => s.status === 'Đã hoàn thành').length - paidSlots.length,
        overlapSessions: overlappingSlots(paidSlots).length,
      };
      if (closed) {
        return {
          ...base,
          totalSessions: closed.totalSlots,
          ratePerSession: closed.totalSlots ? Math.round(closed.grossSalary / closed.totalSlots) : closed.hourlyRate,
          totalEarnings: closed.grossSalary,
          status: closed.status === 'Đã thanh toán' ? 'ĐÃ_CHI' as const : 'ĐÃ_CHỐT' as const,
        };
      }
      const rate = sessionRate(tc);
      return {
        ...base,
        totalSessions: paidSlots.length,
        ratePerSession: rate,
        totalEarnings: paidSlots.length * rate,
        status: 'CHƯA_CHỐT' as const,
      };
    });
    return { timesheets, monthSlots };
  }

  public static clearAll(): void {
    this.expenses.clear();
  }
}
