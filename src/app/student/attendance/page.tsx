'use client';

import React from 'react';
import { usePageState } from '@/hooks/usePageState';
import type { AttendanceTotals } from '@/utils/attendanceTotals';
import { readJson, useLiveQuery } from '@/hooks/useLiveQuery';
import { Header } from '@/components/common/Header';
import { useApp } from '@/context/AppContext';
import { RoleGuard } from '@/components/common/RoleGuard';
import { AttendanceRecord, AttendanceStatus } from '@/types/attendance';
import { StatCard } from '@/components/ui/Card';
import { AttendanceBadge } from '@/components/ui/Badge';
import { DataTable, Column, Pager } from '@/components/ui/DataTable';
import { CheckCircle2, Clock, FileCheck, UserX, Calendar } from 'lucide-react';

type HistoryRow = AttendanceRecord & { className?: string; startTime?: string; endTime?: string };

export default function StudentAttendancePage() {
  const { currentUser, isReady } = useApp();
  const [page, setPage] = usePageState('history.page', 1);
  const url = isReady && currentUser?.id ? '/api/student/history?page=' + page : null;
  const { data, loading, failed } = useLiveQuery(url, signal =>
    readJson<{ records: HistoryRow[]; totals: AttendanceTotals; pageSize: number }>(url!, signal),
    60000
  );
  const records = [...(data?.records ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date) || (a.startTime || '').localeCompare(b.startTime || '')
  );

  const columns: Column<HistoryRow>[] = [
    {
      key: 'date',
      header: 'Ngày',
      render: (r) => (
        <span className="font-semibold text-foreground flex items-center gap-1.5 tabular">
          <Calendar size={14} className="text-muted-foreground shrink-0" />
          {r.date}
        </span>
      ),
    },
    {
      key: 'classId',
      header: 'Lớp',
      render: (r) => <span className="font-semibold text-primary">{r.className || r.classId}</span>,
    },
    {
      key: 'scheduleSlotId',
      header: 'Ca',
      render: (r) => <span className="text-muted-foreground">{r.startTime && r.endTime ? r.startTime + " – " + r.endTime : r.scheduleSlotId}</span>,
    },
    {
      key: 'status',
      header: 'Trạng thái',
      render: (r) => <AttendanceBadge status={r.status as AttendanceStatus} />,
    },
    {
      key: 'checkinTime',
      header: 'Giờ vào',
      render: (r) => (
        <span className="tabular text-muted-foreground font-mono">{r.checkinTime || '—'}</span>
      ),
    },
    {
      key: 'note',
      header: 'Ghi chú',
      render: (r) => (
        <span className="text-muted-foreground italic">{r.note || 'Không có ghi chú'}</span>
      ),
    },
  ];

  const { present, late, excused, unexcused } = data?.totals ?? {
    present: '—', late: '—', excused: '—', unexcused: '—',
  };

  return (
    <RoleGuard allowedRoles={['STUDENT', 'ADMIN']}>
      <div className="flex-1 flex flex-col min-h-screen">
        <Header 
          title="Lịch Sử Chuyên Cần & Điểm Danh" 
          subtitle={`Theo dõi tình trạng đi học của ${currentUser?.name || ""} (${currentUser?.id || ""})`} 
        />

        <main className="p-4 sm:p-6 max-w-content mx-auto w-full space-y-5">
          {failed && <p role="alert">Chưa cập nhật được điểm danh. Hệ thống đang thử lại.</p>}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <StatCard
              label="Có mặt"
              value={present}
              hint="buổi học"
              tone="success"
              icon={<CheckCircle2 size={20} />}
            />
            <StatCard
              label="Đi muộn"
              value={late}
              hint="buổi học"
              tone="warning"
              icon={<Clock size={20} />}
            />
            <StatCard
              label="Vắng có phép"
              value={excused}
              hint="đã gửi đơn"
              tone="info"
              icon={<FileCheck size={20} />}
            />
            <StatCard
              label="Vắng không phép"
              value={unexcused}
              hint="cần giải trình"
              tone="danger"
              icon={<UserX size={20} />}
            />
          </div>

          <DataTable<HistoryRow>
            columns={columns}
            rows={records}
            rowKey={(r) => r.id}
            loading={loading}
            emptyTitle="Chưa có dữ liệu điểm danh"
            emptyDescription="Lịch sử điểm danh các buổi học sẽ hiển thị tại đây."
          />
          {data && (page > 1 || data.totals.total > data.pageSize) && (
            <Pager page={page} pageSize={data.pageSize} total={data.totals.total} onPageChange={setPage} />
          )}
        </main>
      </div>
    </RoleGuard>
  );
}
