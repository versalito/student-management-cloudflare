import { NextResponse } from 'next/server';
import { isStudyTarget, nextBlock } from '@/lib/universities';
import { repo } from '@/repositories';
import { MAX_STUDENT_PAGE_LIMIT } from '@/repositories/IRepository';
import { StudentService } from '@/services/StudentService';
import { applyEnrollment, EnrollmentError, planInitialEnrollments } from '@/services/EnrollmentService';
import { authenticate, isSelfOrStaff } from '@/lib/auth/session';
import { getTeacherStudentIds, teacherTeachesStudent } from '@/lib/auth/studentScope';

export const dynamic = 'force-dynamic';


export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN','TEACHER','STUDENT']);
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);

  // Học viên chỉ đọc được hồ sơ của chính mình: danh sách học viên chứa SĐT,
  // phụ huynh, địa chỉ, ngày sinh. Trước đây STUDENT gọi `?limit=all` là lấy
  // được toàn bộ bảng, và `?id=<người khác>` là đọc được hồ sơ bất kỳ ai.
  if (auth.user.role === 'STUDENT') {
    const requestedId = searchParams.get('id');
    // Gọi trần (không id) = đọc hồ sơ của chính mình; id của người khác thì chặn.
    if (requestedId && !isSelfOrStaff(auth.user, requestedId)) {
      return NextResponse.json(
        { error: 'Không có quyền xem hồ sơ học viên khác' },
        { status: 403 }
      );
    }
    try {
      const student = await repo.getStudentById(auth.user.id);
      if (!student) return NextResponse.json({ student: null });
      const enrolledClasses = await repo.getClassesByStudentId(auth.user.id);
      return NextResponse.json({
        student: { ...student, enrolledClassIds: enrolledClasses.map(c => c.id) },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Lỗi khi tải học viên';
      return NextResponse.json({ student: null, error: message }, { status: 500 });
    }
  }

  const id = searchParams.get('id');
  const search = searchParams.get('search')?.toLowerCase();
  const status = searchParams.get('status');
  const uni = searchParams.get('uni');
  const limitParam = searchParams.get('limit');
  const page = parseInt(searchParams.get('page') || '1', 10);
  // limit=all dùng cho các ô chọn học sinh (hoá đơn, đơn từ) cần đủ danh sách,
  // nhưng vẫn bị chặn trần: một request không được kéo cả bảng (và bỏ `range()`).
  const parsedLimit = parseInt(limitParam || '50', 10);
  const limit = limitParam === 'all'
    ? MAX_STUDENT_PAGE_LIMIT
    : Math.min(MAX_STUDENT_PAGE_LIMIT, Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50);

  if (id) {
    try {
      // Giáo viên chỉ đọc hồ sơ học viên thuộc lớp/ca mình dạy.
      if (auth.user.role === 'TEACHER' && !(await teacherTeachesStudent(auth.user.id, id))) {
        return NextResponse.json(
          { student: null, error: 'Học viên này không thuộc lớp bạn phụ trách' },
          { status: 403 }
        );
      }
      const student = await repo.getStudentById(id);
      if (!student) return NextResponse.json({ student: null });
      const enrolledClasses = await repo.getClassesByStudentId(id);
      return NextResponse.json({
        student: { ...student, enrolledClassIds: enrolledClasses.map(c => c.id) },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Lỗi khi tải học viên';
      return NextResponse.json({ student: null, error: message }, { status: 500 });
    }
  }

  // Đọc thuần: lọc `search` + phân trang ở tầng dữ liệu (1 query + count),
  // kèm lớp ghi danh embed. Việc đối soát hồ sơ thiếu chuyển sang
  // POST /api/admin/reconcile (npm run db:reconcile) — không ghi trong GET.
  try {
    // Giáo viên chỉ nhận học viên thuộc lớp/ca mình dạy. Lọc ở tầng dữ liệu để
    // `total` và phân trang không lệch (ước lượng ở JS sẽ hiện trang rỗng).
    const scopedIds = auth.user.role === 'TEACHER'
      ? Array.from(await getTeacherStudentIds(auth.user.id))
      : undefined;

    const { students, total } = await repo.getStudentsPage({
      search,
      page,
      limit,
      all: limitParam === 'all',
      status: status || undefined,
      uni: uni || undefined,
      studentIds: scopedIds,
    });

    return NextResponse.json({
      students,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi khi tải danh sách học viên';
    return NextResponse.json({ students: [], total: 0, page, totalPages: 0, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;
  const actorId = auth.user.id;
  const actorName = auth.user.name;

  try {
    const body = await request.json();
    const {
      name,
      phone,
      dateOfBirth,
      gender = 'Nam',
      address,
      enrolledClassIds = [],
      enrollments,
      allowDuplicate = false,
      actorName = 'Quản trị viên',
      homeTown,
      gradeLevel = 'Lớp 12',
      targetUniversity = 'HAU',
      customUniversity,
      examBlock,
      studyGoal,
      parentPhone,
      facebookUrl,
      otherNotes,
      totalSessionsInMonth = 12,
      remainingSessions = 12,
    } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ error: 'Vui lòng cung cấp họ và tên học sinh' }, { status: 400 });
    }

    if (typeof targetUniversity !== 'string') {
      return NextResponse.json({ error: 'Trường mục tiêu không hợp lệ.' }, { status: 400 });
    }
    const selectedBlock = examBlock === undefined ? nextBlock(targetUniversity, '', true) : examBlock;
    if (!isStudyTarget(targetUniversity, selectedBlock)) {
      return NextResponse.json({ error: 'Vui lòng chọn trường và tổ hợp khối V hoặc H phù hợp.' }, { status: 400 });
    }

    // Kiểm tra lịch ghi danh trước khi tạo tài khoản để không để lại hồ sơ dở dang.
    let plans;
    try {
      plans = await planInitialEnrollments(enrollments, enrolledClassIds);
    } catch (error) {
      if (error instanceof EnrollmentError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }

    // Gửi lại form sau khi mất phản hồi không được tạo thêm tài khoản thứ hai.
    const trimmedPhone = typeof phone === 'string' ? phone.trim() : '';
    if (trimmedPhone && allowDuplicate !== true) {
      const sameName = name.trim().toLocaleLowerCase('vi');
      const { students: matches } = await repo.getStudentsPage({ search: trimmedPhone, limit: 20 });
      const existing = matches.find(s => (s.phone || '').trim() === trimmedPhone &&
        s.name.trim().toLocaleLowerCase('vi') === sameName);
      if (existing) {
        return NextResponse.json({
          error: `Học viên ${existing.name} (${existing.id}) với số điện thoại này đã có trong hệ thống. Hãy mở hồ sơ đó để gán lớp.`,
          existingStudentId: existing.id,
        }, { status: 409 });
      }
    }

    const studentService = new StudentService(repo);

    // Hỗ trợ Fast Onboarding hoặc Full Form
    const result = await studentService.createStudentFastOnboarding({
      name: name.trim(),
      phone: phone || '',
      actorId,
      actorName,
      actorRole: auth.user.role,
    });

    const student = result.student;

    // Nếu form gửi các trường mở rộng (ngày sinh, giới tính, địa chỉ, lớp học...)
    let updatedDetails = false;
    if (dateOfBirth && dateOfBirth !== '2008-01-01') {
      student.dateOfBirth = dateOfBirth;
      updatedDetails = true;
    }
    if (gender && gender !== 'Nam') {
      student.gender = gender;
      updatedDetails = true;
    }
    if (address && address !== 'TP. Hồ Chí Minh') {
      student.address = address;
      updatedDetails = true;
    }
    if (homeTown) { student.homeTown = homeTown.trim(); updatedDetails = true; }
    if (gradeLevel) { student.gradeLevel = gradeLevel; updatedDetails = true; }
    if (targetUniversity) { student.targetUniversity = targetUniversity; updatedDetails = true; }
    if (customUniversity) { student.customUniversity = customUniversity.trim(); updatedDetails = true; }
    if (selectedBlock) { student.examBlock = selectedBlock; updatedDetails = true; }
    if (studyGoal) { student.studyGoal = studyGoal.trim(); updatedDetails = true; }
    if (parentPhone) { student.parentPhone = parentPhone.trim(); updatedDetails = true; }
    if (facebookUrl) { student.facebookUrl = facebookUrl.trim(); updatedDetails = true; }
    if (otherNotes) { student.otherNotes = otherNotes.trim(); updatedDetails = true; }
    student.totalSessionsInMonth = Number(totalSessionsInMonth) || 12;
    student.remainingSessions = Number(remainingSessions) || 12;
    student.attendedSessionsInMonth = 0;
    student.absentSessionsInMonth = 0;
    updatedDetails = true;

    if (updatedDetails) {
      await repo.updateStudent(student);
    }

    // Tài khoản đã tạo xong: lỗi gán ca được trả về để quản trị gán lại trên hồ sơ
    // này (không tạo lại học viên).
    const enrolled: string[] = [];
    const enrollmentErrors: { classId: string; error: string }[] = [];
    for (const plan of plans) {
      try {
        await applyEnrollment(auth.user, { ...plan, studentId: student.id });
        enrolled.push(plan.classId!);
      } catch (error) {
        enrollmentErrors.push({
          classId: plan.classId!,
          error: error instanceof Error ? error.message : 'Không gán được ca học',
        });
      }
    }
    student.enrolledClassIds = enrolled;

    return NextResponse.json({
      success: true,
      student,
      defaultPassword: result.defaultPassword,
      enrollmentErrors,
      message: enrollmentErrors.length
        ? `Đã tạo học viên ${student.id} (${student.name}) nhưng chưa gán được ${enrollmentErrors.length} lớp. Mở "Phân lớp" của học viên này để gán lại.`
        : `Thêm học viên ${student.id} (${student.name}) thành công`,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Lỗi khi tạo học viên' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Thiếu mã học viên cần xoá' }, { status: 400 });
    }

    const student = await repo.getStudentById(id);
    if (!student) {
      return NextResponse.json({ error: 'Không tìm thấy học viên' }, { status: 404 });
    }

    // Xoá học viên khỏi các lớp học liên quan
    for (const classId of student.enrolledClassIds || []) {
      const cls = await repo.getClassById(classId);
      if (cls) {
        cls.studentIds = cls.studentIds.filter(stId => stId !== id);
        await repo.updateClass(cls);
      }
    }

    await repo.deleteStudent(id);

    // Cũng có thể xóa hoặc khóa tài khoản user tương ứng nếu có
    try {
      await repo.deleteUser(id);
    } catch (e) {
      // bỏ qua nếu không có user
    }

    await repo.addAuditLog({
      action: 'DELETE',
      userId: auth.user.id,
      userName: 'Quản trị viên',
      userRole: 'ADMIN',
      targetResource: 'STUDENT',
      targetId: id,
      details: `Xoá học viên ${id} - ${student.name}`,
    });

    return NextResponse.json({ success: true, message: `Đã xoá học viên ${id} (${student.name})` });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Lỗi khi xoá học viên' }, { status: 500 });
  }
}
