import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/session';
import { withReferenceCache } from '@/lib/cache/referenceCache';
import { repo } from '@/repositories';
import { TIME_SHIFTS } from '@/types/schedule';
import { studentCatalog } from './catalog';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await authenticate(request, ['STUDENT', 'ADMIN']);
  if (auth.response) return auth.response;
  // Quản trị xếp lớp cho học viên bất kỳ; học viên luôn chỉ xem được của chính mình.
  const isAdmin = auth.user.role === 'ADMIN';
  const requested = isAdmin ? new URL(request.url).searchParams.get('studentId')?.trim() : '';
  const studentId = requested || auth.user.id;
  try {
    // Rosters must be fresh immediately after editing. Only cache shared reference data.
    const [classes, sections, teachers, shifts] = await Promise.all([
      repo.getAllClasses(),
      repo.getAllClassSections(),
      withReferenceCache('teachers', 'names', async () =>
        (await repo.getAllTeachers()).map(({ id, name }) => ({ id, name }))
      ).catch(() => null),
      withReferenceCache('shifts', 'all', () => repo.getAllTimeShifts()).catch(() => null),
    ]);
    const data = studentCatalog(studentId, classes, sections, teachers?.value ?? [], shifts?.value ?? TIME_SHIFTS, isAdmin);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Không tải được dữ liệu lớp học.' }, { status: 500 });
  }
}
