import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { repo } from '@/repositories';
import { loadScheduleView } from '@/services/ScheduleViewService';
import { getTodayDateStr } from '@/utils/date';

export const dynamic = 'force-dynamic';

async function loadOverview() {
  const date = getTodayDateStr();
  const [classes, teachers, sections, students, invoices, audit] = await Promise.all([
    repo.getAllClasses(),
    repo.getAllTeachers(),
    repo.getAllClassSections(),
    repo.getStudentsPage({ limit: 1 }),
    repo.getAllTuitionInvoices(),
    repo.getAuditLogsPage({ limit: 8 }),
  ]);
  const { slots } = await loadScheduleView({ date }, { classes, teachers, sections });
  const stats = {
    totalStudents: students.total,
    totalTeachers: teachers.length,
    totalClasses: classes.length,
    totalRevenue: 0,
    outstandingDebt: 0,
  };
  for (const invoice of invoices) {
    stats.totalRevenue += invoice.paidAmount;
    stats.outstandingDebt += invoice.remainingAmount;
  }
  return {
    stats,
    recentLogs: audit.logs.map(({ id, userName, timestamp, details }) => ({ id, userName, timestamp, details })),
    todaySlots: slots.slice(0, 6).map(({
      id, date, classId, className, subject, shiftId, startTime, endTime, teacherId, teacherName, status,
    }) => ({ id, date, classId, className, subject, shiftId, startTime, endTime, teacherId, teacherName, status })),
  };
}

export type AdminOverview = Awaited<ReturnType<typeof loadOverview>>;

export async function GET(request: Request) {
  const auth = await authenticate(request, ['ADMIN']);
  if (auth.response) return auth.response;
  try {
    return NextResponse.json(await loadOverview(), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Chưa tải được tổng quan vận hành.' }, { status: 500 });
  }
}
