'use client';

import React, { useState, useMemo, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { DayAgenda } from './DayAgenda';
import { usePageState } from '@/hooks/usePageState';
import { Header } from '@/components/common/Header';
import { useApp } from '@/context/AppContext';
import { RoleGuard } from '@/components/common/RoleGuard';
import { ScheduleSlot } from '@/types/schedule';
import type { ScheduleSlotWithClassName } from '@/repositories/IRepository';
import { readJson, useLiveQuery } from '@/hooks/useLiveQuery';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { LinkButton } from '@/components/ui/LinkButton';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Sheet } from '@/components/ui/Sheet';
import { Field, Textarea } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useStudentCheckin } from '@/hooks/useStudentCheckin';
import {
  BookOpen,
  Video,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  CalendarX2,
  ArrowRightLeft,
  CheckCircle2,
  Trash2,
} from 'lucide-react';
import { getTodayDateStr, getWeekDates, shiftDate, getNowTimeStr, timeToMinutes } from '@/utils/date';
import { cn } from '@/lib/cn';

const QuickClassModal = dynamic(() => import('@/components/common/QuickClassModal').then(mod => mod.QuickClassModal));
const WeeklyGrid = dynamic(() => import('./WeeklyGrid'), {
  loading: () => <div role="status" className="h-64 bg-muted animate-pulse rounded-card" aria-label="Đang tải lịch tuần" />,
});

const COMPACT_SCREEN = '(max-width: 767px)';
function watchScreen(onChange: () => void) {
  const screen = window.matchMedia?.(COMPACT_SCREEN);
  screen?.addEventListener('change', onChange);
  return () => screen?.removeEventListener('change', onChange);
}
function compactScreen() {
  return window.matchMedia?.(COMPACT_SCREEN).matches ?? true;
}

function formatWeekRange(weekDates: string[]): string {
  if (weekDates.length === 0) return '';
  const first = weekDates[0];
  const last = weekDates[weekDates.length - 1];
  const [, fm, fdd] = first.split('-');
  const [, lm, ldd] = last.split('-');
  return `${fdd}/${fm} – ${ldd}/${lm}`;
}

export default function StudentSchedulePage() {
  const { currentUser, isReady } = useApp();
  const [weekRefDate, setWeekRefDate] = usePageState('student.schedule.week', getTodayDateStr());
  const [selected, selectDate] = usePageState('student.schedule.day', '');
  const [view, setView] = usePageState<'day' | 'week' | 'auto'>('student.schedule.view', 'auto');
  const compact = useSyncExternalStore(watchScreen, compactScreen, () => true);
  const dayView = view === 'day' || (view === 'auto' && compact);
  const toast = useToast();
  const [absenceSlot, setAbsenceSlot] = useState<ScheduleSlotWithClassName | null>(null);
  const [absenceReason, setAbsenceReason] = useState('');
  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [cancelingBookingId, setCancelingBookingId] = useState<string | null>(null);
  // Modal xem thông tin lớp học
  const [selectedClassForModal, setSelectedClassForModal] = useState<{ classId: string; slot?: ScheduleSlot } | null>(null);
  // Cửa sổ điểm danh do server quyết định; TKB chỉ hiển thị đúng trạng thái đó.
  const { sessionState, sessionMap, checking, checkinState, handleCheckin, refreshSessionState } =
    useStudentCheckin({ studentId: currentUser?.id });
  const todayStr = sessionState?.today || getTodayDateStr();
  const nowTimeStr = sessionState?.now || getNowTimeStr();

  const weekDates = useMemo(() => getWeekDates(weekRefDate), [weekRefDate]);
  const scheduleUrl = isReady && currentUser?.id
    ? `/api/schedule?studentId=${encodeURIComponent(currentUser.id)}&from=${weekDates[0]}&to=${weekDates[6]}`
    : null;
  const { data, loading, failed, refresh: loadSchedule } = useLiveQuery(
    scheduleUrl,
    (signal) => readJson<{ slots: ScheduleSlotWithClassName[] }>(scheduleUrl!, signal),
    60000
  );
  const weekSlots = useMemo(() => data?.slots ?? [], [data]);
  const goPrevWeek = () => setWeekRefDate(shiftDate(weekRefDate, -7));
  const goNextWeek = () => setWeekRefDate(shiftDate(weekRefDate, 7));
  const goThisWeek = () => { setWeekRefDate(todayStr); selectDate(todayStr); };
  const selectedDay = weekDates.includes(selected) ? selected :
    weekSlots.find(s => s.date >= todayStr)?.date ?? weekSlots[0]?.date ?? weekRefDate;

  const openAbsenceModal = (slot: ScheduleSlotWithClassName) => {
    setAbsenceSlot(slot);
    setAbsenceReason('');
  };

  // Huỷ buổi lẻ ngay trên TKB: server chỉ cho huỷ trước giờ bắt đầu.
  const cancelBooking = async (slot: ScheduleSlotWithClassName) => {
    if (!currentUser?.id) return;
    setCancelingBookingId(slot.id);
    try {
      const res = await fetch(
        `/api/student/bookings?studentId=${encodeURIComponent(currentUser.id)}&slotId=${encodeURIComponent(
          slot.id
        )}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Huỷ buổi thất bại');
      toast.success('Đã huỷ buổi lẻ.');
      await Promise.all([loadSchedule(), refreshSessionState()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Lỗi kết nối mạng.');
    } finally {
      setCancelingBookingId(null);
    }
  };
  const submitAbsenceRequest = async () => {
    if (!absenceSlot || !currentUser?.id) return;
    if (!absenceReason.trim()) {
      toast.error('Vui lòng nhập lý do xin vắng mặt.');
      return;
    }
    setRequestSubmitting(true);
    try {
      const res = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: currentUser.id,
          classId: absenceSlot.classId,
          scheduleSlotId: absenceSlot.id,
          type: 'XIN_NGHI',
          reason: absenceReason.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success('Đã gửi đơn xin vắng mặt.');
        setAbsenceSlot(null);
        setAbsenceReason('');
      } else {
        toast.error(data.error || 'Gửi đơn thất bại.');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Lỗi kết nối mạng.');
    } finally {
      setRequestSubmitting(false);
    }
  };

  const renderSlot = (slot: ScheduleSlotWithClassName, conflict: boolean) => {
    const booking = slot.source === 'booking';
    const started = slot.date < todayStr || (slot.date === todayStr && timeToMinutes(nowTimeStr) >= timeToMinutes(slot.startTime));
    const state = slot.date === todayStr || sessionMap[slot.id]
      ? checkinState(slot) : null;
    const actionStyle = dayView ? 'px-2' : 'h-6 px-1 text-[10px] gap-1';
    return (
      <>
        <button type="button" className="block w-full text-left" onClick={() => setSelectedClassForModal({ classId: slot.classId, slot })}>
          <span className="flex items-center flex-wrap gap-1">
            <Badge tone="primary" className="text-[10px] px-1.5">{slot.shiftId ? 'Ca ' + slot.shiftId : 'Chi tiết'}</Badge>
            {slot.endTime < slot.startTime && <Badge tone="warning" className="text-[10px]">Qua đêm</Badge>}
            {booking && <Badge tone="primary" className="text-[10px]">Lịch lẻ</Badge>}
            {conflict && <Badge tone="warning" className="text-[10px]">Trùng giờ</Badge>}
          </span>
          <span className={cn('block font-semibold text-primary tabular mt-1', dayView ? 'text-sm' : 'text-[11px]')}>
            {slot.startTime} – {slot.endTime}
          </span>
          <span className={cn('block font-bold text-foreground leading-tight break-words hover:underline', dayView ? 'mt-1 text-base' : 'text-xs')}>
            {slot.className || slot.classId}
          </span>
          {slot.teacherName && <span className={cn('block text-muted-foreground', dayView ? 'text-sm' : 'text-[11px]')}>{slot.teacherName}</span>}
        </button>
        <div className={cn('border-t border-line/60 pt-1 mt-1', dayView ? 'text-sm' : 'text-[11px]')}>
          {slot.meetingLink ? (
            <a href={slot.meetingLink} target="_blank" rel="noopener noreferrer"
              className={cn('inline-flex items-center gap-1 text-primary font-semibold hover:underline', dayView && 'min-h-11')}>
              <Video size={14} /> Phòng online <ExternalLink size={12} />
            </a>
          ) : <span className="text-muted-foreground">Trực tiếp</span>}
        </div>
        <div className={cn('grid py-1', dayView ? 'gap-2' : 'gap-1')}>
          {state?.type === 'open' && (
            <Button className={actionStyle} disabled={!!checking} loading={checking === slot.id}
              onClick={() => handleCheckin(slot)} icon={<CheckCircle2 size={14} />}>Điểm danh</Button>
          )}
          {state?.type === 'done' && (
            <Badge tone="info" className={cn('justify-center', dayView ? 'py-2' : 'text-[10px] px-1')}>
              {state.status} {state.time}
            </Badge>
          )}
          {state?.type === 'closed' && (
            <span title={state.reason} className={cn('text-muted-foreground', dayView ? 'text-sm' : 'truncate text-[10px]')}>{state.reason}</span>
          )}
          {booking ? (
            <Button variant="danger-outline" className={actionStyle} disabled={started || !!cancelingBookingId}
              loading={cancelingBookingId === slot.id} onClick={() => cancelBooking(slot)} icon={<Trash2 size={12} />}>
              {started ? 'Đã bắt đầu' : 'Huỷ buổi'}
            </Button>
          ) : (
            <div className={cn('grid gap-1', dayView && 'grid-cols-2')}>
              <Button variant="danger-outline" className={actionStyle} onClick={() => openAbsenceModal(slot)}
                icon={<CalendarX2 size={12} />}>Xin vắng</Button>
              <LinkButton href="/student/classes" variant="secondary" className={actionStyle}
                icon={<ArrowRightLeft size={12} />}>Đổi ca</LinkButton>
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <RoleGuard allowedRoles={['STUDENT', 'ADMIN']}>
      <div className="flex-1 flex flex-col min-h-screen">
        <Header
          title="Thời khóa biểu"
          subtitle={`Lịch học của học viên ${currentUser?.name || ''} (${currentUser?.id || ''})`}
        />

        <main className="p-4 sm:p-6 max-w-content mx-auto w-full space-y-5">
          {failed && <p role="alert">Chưa cập nhật được lịch học. Hệ thống đang thử lại.</p>}
          <Card className="space-y-3 p-3 sm:p-4">
            <div className="flex flex-wrap gap-2 items-center justify-between">
              <div role="group" aria-label="Kiểu hiển thị" className="flex items-center gap-1 rounded-pill bg-muted p-1">
                {(['day', 'week'] as const).map(mode => {
                  const active = dayView === (mode === 'day');
                  return (
                    <Button key={mode} size="sm" variant={active ? 'primary' : 'ghost'}
                      aria-pressed={active} onClick={() => setView(mode)}>
                      {mode === 'day' ? 'Ngày' : 'Tuần'}
                    </Button>
                  );
                })}
              </div>
              <LinkButton href="/student/classes" variant="ghost" size="sm" className="px-2 text-primary" icon={<BookOpen size={15} />}>
                Đổi ca học
              </LinkButton>
            </div>
            <div className="flex items-center justify-between gap-1 border-t border-line pt-2">
              <Button size="icon" variant="ghost" onClick={goPrevWeek} aria-label="Tuần trước"><ChevronLeft size={17} /></Button>
              <div className="text-sm font-bold text-center tabular">
                {formatWeekRange(weekDates)}
                <div className="text-xs font-normal text-muted-foreground">{weekSlots.length} buổi</div>
              </div>
              <Button size="icon" variant="ghost" onClick={goNextWeek} aria-label="Tuần sau"><ChevronRight size={17} /></Button>
              <Button variant="secondary" size="sm" onClick={goThisWeek} className="px-3">Hôm nay</Button>
            </div>
          </Card>

          {loading ? (
            <Card padded className="space-y-3">
              <div className="h-6 w-48 bg-muted rounded-field animate-pulse" />
              <div className="h-64 bg-muted rounded-field animate-pulse" />
            </Card>
          ) : failed && !data ? null : weekSlots.length === 0 ? (
            <Card padded>
              <EmptyState
                icon={<CalendarDays size={32} />}
                title="Chưa có lịch học trong tuần này"
                description="Chuyển tuần hoặc xem các ca học đang mở."
                action={
                  <LinkButton href="/student/classes" variant="primary" icon={<BookOpen size={15} />}>
                    Đăng ký ca học ngay
                  </LinkButton>
                }
              />
            </Card>
          ) : (
            dayView ? (
              <DayAgenda dates={weekDates} today={todayStr} selected={selectedDay}
                chooseDate={selectDate} slots={weekSlots} renderSlot={renderSlot} />
            ) : (
              <WeeklyGrid weekDates={weekDates} weekSlots={weekSlots} todayStr={todayStr} renderSlot={renderSlot} />
            )
          )}
        <Sheet
          isOpen={!!absenceSlot}
          onClose={() => {
            if (!requestSubmitting) setAbsenceSlot(null);
          }}
          title="Xin vắng mặt"
          description={
            absenceSlot
              ? (absenceSlot.className || absenceSlot.classId) + ' - ' + absenceSlot.date + ' (' + absenceSlot.startTime + ' - ' + absenceSlot.endTime + ')'
              : undefined
          }
          size="sm"
          footer={
            <Button variant="primary" fullWidth loading={requestSubmitting} onClick={submitAbsenceRequest}>
              Gửi đơn xin phép
            </Button>
          }
        >
          {absenceSlot && (
            <div className="space-y-4">
              <div className="rounded-field bg-muted border border-line p-3 text-[13px] space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Lớp</span>
                  <span className="font-semibold">{absenceSlot.className || absenceSlot.classId}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Buổi học</span>
                  <span className="font-semibold tabular">{absenceSlot.date}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Khung giờ</span>
                  <span className="font-semibold tabular">
                    {absenceSlot.startTime} – {absenceSlot.endTime}
                  </span>
                </div>
              </div>
              <Field label="Lý do xin vắng" required>
                <Textarea
                  value={absenceReason}
                  onChange={(e) => setAbsenceReason(e.target.value)}
                  placeholder="VD: Bận việc gia đình, ốm đau..."
                />
              </Field>
            </div>
          )}
        </Sheet>

        {selectedClassForModal && (
          <QuickClassModal classId={selectedClassForModal.classId} slot={selectedClassForModal.slot}
            onClose={() => setSelectedClassForModal(null)} />
        )}

        </main>
      </div>
    </RoleGuard>
  );
}
