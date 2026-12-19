import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { repo } from '@/repositories';
import { TuitionPayrollService } from '@/services/TuitionPayrollService';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await authenticate(request, ['STUDENT']);
  if (auth.response) return auth.response;
  const id = auth.user.id;
  try {
    const [student, tuition, requests, totals] = await Promise.all([
      repo.getStudentById(id),
      new TuitionPayrollService(repo).getStudentTuitionSummary(id),
      repo.getRequestsByStudentId(id),
      repo.getAttendanceSummary(id),
    ]);
    const pending = requests.filter(r => r.status === 'CHỜ_DUYỆT')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 3).map(({ id, type }) => ({ id, type }));
    return NextResponse.json({
      remaining: student?.remainingSessions ?? 0, debt: tuition.totalDebt, pending, totals,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Chưa tải được tổng quan học tập.' }, { status: 500 });
  }
}
