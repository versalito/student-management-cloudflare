export type TuitionStatus = 'Đã nộp' | 'Còn nợ' | 'Quá hạn' | 'Miễn giảm' | 'Đã hủy' | 'DA_NOP' | 'CON_NO';

export interface TuitionInvoice {
  id: string; // TUI001..
  studentId: string;
  classId: string;
  packageId?: string; // Mã gói buổi học (nếu mua theo gói)
  packageName?: string; // Tên gói học sinh đã chọn (VD: Gói Cơ Bản (10 buổi))
  packagePrice?: number; // Giá gói tại thời điểm mua (snapshot, đơn vị VNĐ)
  sessionCount?: number; // Số buổi học tương ứng (10, 20, 30...)
  usedSessions?: number; // Số buổi đã dùng
  title: string; // "Học phí môn Lập trình React tháng 09/2026"
  amount: number; // Tổng tiền
  paidAmount: number; // Số tiền đã trả
  remainingAmount: number; // Số tiền còn thiếu
  dueDate: string; // Hạn chót YYYY-MM-DD
  status: TuitionStatus;
  paidDate?: string;
  paymentMethod?: 'Chuyển khoản QR' | 'Tiền mặt' | 'Thẻ ngân hàng';
  transactionCode?: string;
  note?: string; // Ghi chú hoặc lý do sửa thủ công
}

export interface PayrollRecord {
  id: string; // PAY001..
  teacherId: string;
  month: string; // "2026-09"
  totalSlots: number; // Số ca dạy đã hoàn thành
  totalHours: number; // Tổng số giờ
  hourlyRate: number; // Tên cột cũ: đơn giá đ/ca tại lúc tính/chốt kỳ
  grossSalary: number; // Lương gộp = totalSlots * đơn giá đ/ca
  bonus: number; // Thưởng chuyên cần, hỗ trợ
  deduction: number; // Giảm trừ
  netSalary: number; // Thực nhận = grossSalary + bonus - deduction
  status: 'Đã chốt' | 'Đã thanh toán' | 'Tạm tính';
  paidDate?: string;
}
