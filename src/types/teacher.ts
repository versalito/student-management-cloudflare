export type TeacherStatus = 'Đang dạy' | 'Nghỉ phép';

export interface Teacher {
  id: string; // GV001..GV020
  name: string;
  ratePerSession?: number; // Đơn giá đ/ca — nguồn chính cho lương và chi phí
  phone: string;
  specialty: string; // Môn chuyên môn
  hourlyRate: number; // Trường cũ; form cũ ghi đ/ca vào đây. Đọc qua `sessionRate()`
  status: TeacherStatus;
  bio?: string;
  assignedClassIds: string[];
  createdAt: string;
}
