import { notifyPortal } from '@/services/LiveUpdates';
import { NextResponse } from 'next/server';
import { applyEnrollment, EnrollmentError } from '@/services/EnrollmentService';
import { authenticate, isSelfOrStaff } from '@/lib/auth/session';
import { teacherTeachesClass } from '@/lib/auth/studentScope';

export const dynamic = 'force-dynamic';

function invalid(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN', 'TEACHER', 'STUDENT']);
  if (auth.response) return auth.response;
  const user = auth.user;
  try {
    const body = await request.json();
    const { classId, studentId, action } = body;
    if (!classId || !studentId || !action) {
      return invalid('Thiếu thông tin classId, studentId hoặc action');
    }
    if (user.role === 'STUDENT' && !isSelfOrStaff(user, studentId)) {
      return invalid('Không có quyền thao tác đăng ký lớp cho học viên khác', 403);
    }
    if (user.role === 'TEACHER' && !(await teacherTeachesClass(user.id, classId))) {
      return invalid('Lớp này không thuộc phạm vi bạn phụ trách', 403);
    }
    const result = await applyEnrollment(user, body);
    notifyPortal([studentId], 'schedule');
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof EnrollmentError) return invalid(error.message, error.status);
    return invalid(error instanceof Error ? error.message : 'Lỗi xử lý gán lớp', 500);
  }
}
