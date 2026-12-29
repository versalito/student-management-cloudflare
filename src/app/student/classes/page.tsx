'use client';

import React, { useMemo, useState } from 'react';
import { Header } from '@/components/common/Header';
import { useApp } from '@/context/AppContext';
import { RoleGuard } from '@/components/common/RoleGuard';
import { Card, StatCard } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { SearchInput } from '@/components/ui/SearchInput';
import { Sheet } from '@/components/ui/Sheet';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import dynamic from 'next/dynamic';
import { usePageState } from '@/hooks/usePageState';
import type { CatalogClass as ClassEntity, ClassCatalog } from '@/app/api/student/classes/catalog';
import { ClassSection } from '@/types/classroom';
import { TIME_SHIFTS } from '@/types/schedule';
import { readJson, useLiveQuery } from '@/hooks/useLiveQuery';
import { useStudentCheckin } from '@/hooks/useStudentCheckin';
import { overlapsWeekday } from '@/utils/weeklyOverlap';
import {
  enrolledDays, groupChoices, offeredDays, sectionHours, weeklyRows, type WeeklyChoices,
} from '@/utils/weeklySchedule';
import {
  Check,
  RotateCcw,
  BookOpen,
  Users,
  UserCheck,
  Plus,
  AlertCircle,
  Calendar,
  Video,
  ExternalLink,
  LogOut,
} from 'lucide-react';

const ExtraSessionsPanel = dynamic(
  () => import('@/components/student/ExtraSessionsPanel').then(mod => mod.ExtraSessionsPanel),
  { loading: () => <p role="status">Đang tải lịch buổi lẻ…</p> }
);

const DAY_LABELS: Record<number, string> = {
  2: 'Thứ 2',
  3: 'Thứ 3',
  4: 'Thứ 4',
  5: 'Thứ 5',
  6: 'Thứ 6',
  7: 'Thứ 7',
  8: 'Chủ nhật',
};

function formatDays(days: number[] = []): string {
  if (days.length === 0) return 'Chưa xếp ngày';
  return days
    .slice()
    .sort((a, b) => a - b)
    .map((d) => DAY_LABELS[d] || 'Thứ ' + d)
    .join(' · ');
}


interface Editor {
  cls: ClassEntity;
  editing: boolean;
  legacy: boolean;
  rows: ReturnType<typeof weeklyRows>;
  choices: WeeklyChoices;
}

// Ignore attendance counts and other unrelated changes while editing the schedule.
function scheduleKey(rows: Editor['rows']) {
  return JSON.stringify(rows.map(({ day, saved, ambiguous, options }) => [
    day, saved, ambiguous, options.map(s => [s.id, s.shiftId, s.startTime, s.endTime, s.teacherId]),
  ]));
}

export default function StudentClassesPage() {
  const { currentUser, isReady } = useApp();
  const studentId = isReady ? currentUser?.id : undefined;
  const { sessionMap, checkinState, handleCheckin, checking, refreshSessionState, syncFailed } =
    useStudentCheckin({ studentId });
  const toast = useToast();
  const [searchTerm, setSearchTerm] = usePageState('student.classes.search', '');
  const [showExtras, setShowExtras] = usePageState('student.classes.extras', false);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pendingLeave, setPendingLeave] = useState<ClassEntity | null>(null);

  const { data, refresh: loadData, loading, failed: loadFailed } = useLiveQuery(
    studentId ? 'student.classes:' + studentId : null,
    signal => readJson<ClassCatalog>('/api/student/classes', signal),
    60000
  );
  const classes = data?.classes ?? [];
  const shifts = data?.shifts ?? TIME_SHIFTS;
  const teacherNames = data?.teacherNames ?? {};
  const sectionsMap: Record<string, ClassSection[]> = data?.sectionsMap ?? {};

  const mySections = (cls: ClassEntity) => (sectionsMap[cls.id] || []).filter(sec => sec.isMine);
  const { enrolledClasses, openClasses, enrolledIds, editableIds } = useMemo(() => {
    const enrolledIds = new Set(data?.enrolledIds);
    const editableIds = new Set<string>();
    const openClasses: ClassEntity[] = [];
    const enrolledClasses: ClassEntity[] = [];
    if (!data) return { enrolledClasses, openClasses, enrolledIds, editableIds };
    for (const cls of data.classes) {
      const offered = weeklyRows(cls, data.sectionsMap[cls.id]).length > 0;
      if (offered) editableIds.add(cls.id);
      if (enrolledIds.has(cls.id)) enrolledClasses.push(cls);
      else if (offered) openClasses.push(cls);
    }
    return { enrolledClasses, openClasses, enrolledIds, editableIds };
  }, [data]);
  const activeSessions = Object.values(sessionMap).filter(slot => slot.window === 'open');
  const keyword = searchTerm.trim().toLowerCase();
  const matchesKeyword = (cls: ClassEntity) => !keyword || [
    cls.name, cls.subject, cls.teacherId, teacherNames[cls.teacherId], formatDays(cls.scheduleDays),
    ...sectionsMap[cls.id].map(sec => teacherNames[sec.teacherId || '']),
  ].join(' ').toLowerCase().includes(keyword);
  const visibleOpenClasses = openClasses.filter(matchesKeyword);
  const visibleEnrolledClasses = enrolledClasses.filter(matchesKeyword);

  const openEditor = (cls: ClassEntity, editing: boolean) => {
    const rows = weeklyRows(cls, sectionsMap[cls.id], editing);
    setEditor({ cls, editing, legacy: !sectionsMap[cls.id].length, rows, choices: Object.fromEntries(rows.map(r => [r.day, r.saved])) });
  };

  const selected = editor ? groupChoices(editor.rows, editor.choices) : [];
  const selectedCount = selected.reduce((count, entry) => count + entry.scheduleDays.length, 0);
  const latest = classes.find(cls => cls.id === editor?.cls.id);
  const stale = editor && (!latest || enrolledIds.has(latest.id) !== editor.editing ||
    latest.teacherId !== editor.cls.teacherId || latest.shiftId !== editor.cls.shiftId || latest.startTime !== editor.cls.startTime || latest.endTime !== editor.cls.endTime ||
    scheduleKey(weeklyRows(latest, sectionsMap[latest.id], editor.editing)) !== scheduleKey(editor.rows));
  const unresolved = editor?.rows.some(row => row.ambiguous && editor.choices[row.day] === '');
  const unchanged = editor?.editing && editor.rows.every(row => editor.choices[row.day] === row.saved);

  const saveEnrollment = async () => {
    const cls = pendingLeave || editor?.cls;
    if (!cls || !studentId || saving || stale) return;
    setSaving(true);
    try {
      const update = pendingLeave ? { action: 'LEAVE_CLASS' }
        : editor?.legacy ? { action: 'ENROLL', scheduleDays: selected[0]?.scheduleDays }
        : { action: 'SET_SCHEDULE', sections: selected };
      const res = await fetch('/api/classes/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...update, studentId, classId: cls.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Không cập nhật được lịch học.');
        return;
      }
      toast.success(pendingLeave ? 'Đã rời lớp ' + cls.name : 'Đã lưu lịch học của lớp ' + cls.name);
      setEditor(null);
      setPendingLeave(null);
      await Promise.all([loadData(), refreshSessionState()]);
    } catch {
      toast.error('Không kết nối được, bạn thử lại nhé.');
    } finally {
      setSaving(false);
    }
  };

  const conflictForDay = (cls: ClassEntity, day: number, sec: ClassSection) => {
    const hours = sectionHours(cls, sec, shifts);
    return enrolledClasses.find(other => {
      if (other.id === cls.id) return false;
      const mine = mySections(other);
      return (mine.length ? mine.filter(s => s.isActive !== false) : [undefined]).some(section => {
        const days = section ? enrolledDays(other, section) : other.scheduleDays;
        const otherHours = sectionHours(other, section, shifts);
        return days.some(d => overlapsWeekday(day, hours, d, otherHours));
      });
    });
  };

  const sectionLabel = (cls: ClassEntity, sec?: ClassSection) => {
    const { startTime, endTime } = sectionHours(cls, sec, shifts);
    if (sec?.name?.includes(startTime) && sec.name.includes(endTime)) return sec.name;
    return [sec?.name, startTime + ' – ' + endTime].filter(Boolean).join(' · ');
  };

  const renderClassInfo = (cls: ClassEntity, editing = false) => {
    const sections = editing ? mySections(cls) : (sectionsMap[cls.id] || []).filter(s => s.isActive !== false);
    return (
      <div className="bg-muted rounded-field p-3.5 border border-line space-y-2 text-[13px]">
        {(sections.length ? sections : [undefined]).map(sec => (
          <div key={sec?.id || cls.id} className="space-y-1">
            <div className="font-semibold tabular">
              {sectionLabel(cls, sec)}
              {sec?.isActive === false && <Badge tone="warning">Ca đã ngừng mở</Badge>}
            </div>
            <div className="flex items-center gap-1.5">
              <Calendar size={14} className="shrink-0 text-primary" />
              {formatDays(sec ? editing ? enrolledDays(cls, sec) : offeredDays(cls, sec) : cls.scheduleDays)}
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <UserCheck size={14} className="shrink-0 text-primary" />
              {teacherNames[sec?.teacherId || cls.teacherId] || 'Chưa có thông tin giảng viên'}
              {sec?.studentCount != null && <span>· {sec.studentCount} học viên</span>}
            </div>
          </div>
        ))}
        {editing && cls.meetingLink && (
          <a href={cls.meetingLink} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-pill bg-primary-soft font-semibold">
            <Video size={12} /> Vào lớp <ExternalLink size={10} />
          </a>
        )}
      </div>
    );
  };

  return (
    <RoleGuard allowedRoles={['STUDENT', 'ADMIN']}>
      <div className="flex-1 flex flex-col min-h-screen">
        <Header title="Lớp học của tôi" subtitle="Xem lớp đang học, đổi ca và đăng ký lớp mới" />

        <main className="p-4 sm:p-6 max-w-content mx-auto w-full space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <StatCard
              label="Lớp đang học"
              value={enrolledClasses.length}
              hint="Số lớp bạn đang theo"
              tone="primary"
              icon={<BookOpen size={18} />}
            />
            <StatCard
              label="Lớp đang mở"
              value={openClasses.length}
              hint="Có thể đăng ký thêm"
              tone="info"
              icon={<Users size={18} />}
            />
          </div>

          {loadFailed && data && (
            <p role="status" className="text-sm text-warning">Chưa cập nhật được lớp học. Đang hiển thị dữ liệu gần nhất.</p>
          )}
          {syncFailed && (
            <p role="status" className="text-sm text-warning">Chưa cập nhật được điểm danh. Đang kết nối lại…</p>
          )}
          {activeSessions.map(slot => {
            const state = checkinState(slot);
            return (
              <Card key={slot.id} className="border-primary">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold">{slot.className || classes.find(c => c.id === slot.classId)?.name || 'Buổi học'}</h2>
                    <p className="text-sm text-muted-foreground tabular">
                      {slot.startTime} – {slot.endTime}
                      {slot.teacherName && ' · ' + slot.teacherName}
                      {slot.source === 'booking' && ' · Lịch lẻ'}
                    </p>
                  </div>
                  {state.type === 'open' ? (
                    <Button variant="success" loading={checking === slot.id} disabled={!!checking || saving}
                      onClick={() => handleCheckin(slot)} icon={<UserCheck size={16} />}>
                      Điểm danh ngay
                    </Button>
                  ) : state.type === 'done' ? (
                    <Badge tone="info">{state.status} {state.time}</Badge>
                  ) : <span>{state.reason}</span>}
                </div>
              </Card>
            );
          })}

          <SearchInput
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Tìm theo môn học, tên lớp hoặc giảng viên"
          />

          {loading ? (
            <div className="space-y-4">
              <div className="h-52 rounded-card bg-muted animate-pulse border border-line" />
              <div className="h-52 rounded-card bg-muted animate-pulse border border-line" />
            </div>
          ) : loadFailed && !data ? (
            <EmptyState icon={<AlertCircle size={24} />} title="Không tải được dữ liệu lớp học"
              action={<Button onClick={() => void loadData()}>Thử lại</Button>} />
          ) : (
            <>
              {/* Lớp đang học */}
              <section className="space-y-3">
                <h2 className="text-[15px] font-bold text-foreground flex items-center gap-2">
                  <BookOpen size={16} className="text-primary" /> Lớp đang học
                  <Badge tone="primary">{enrolledClasses.length}</Badge>
                </h2>

                {enrolledClasses.length === 0 ? (
                  <Card>
                    <EmptyState
                      icon={<BookOpen size={24} />}
                      title="Bạn chưa đăng ký lớp nào"
                      description="Chọn một lớp đang mở ở danh sách bên dưới để bắt đầu."
                    />
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">

                    {visibleEnrolledClasses.map(cls => (
                      <Card key={cls.id} className="border-primary ring-1 ring-primary/15">
                        <div className="space-y-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <Badge tone="primary">{cls.subject}</Badge>
                              <h3 className="text-base font-bold text-foreground mt-2">{cls.name}</h3>
                            </div>
                            <Badge tone="primary" dot>Đang học</Badge>
                          </div>
                          {renderClassInfo(cls, true)}
                          <div className="flex flex-wrap gap-2">
                            <Button variant="secondary" className="grow" disabled={saving || !editableIds.has(cls.id)}
                              onClick={() => openEditor(cls, true)} icon={<Calendar size={14} />}>
                              Đổi ca theo ngày
                            </Button>
                            <Button variant="danger-outline" disabled={saving || !!checking}
                              onClick={() => setPendingLeave(cls)} icon={<LogOut size={14} />}>
                              Rời lớp
                            </Button>
                          </div>
                        </div>
                      </Card>
                    ))}
                    {visibleEnrolledClasses.length === 0 && (
                      <Card>
                        <EmptyState
                          icon={<BookOpen size={24} />}
                          title="Không có lớp nào khớp từ khoá"
                          description="Thử từ khoá khác hoặc xoá tìm kiếm."
                          action={
                            <Button variant="secondary" onClick={() => setSearchTerm('')}>
                              Xoá tìm kiếm
                            </Button>
                          }
                        />
                      </Card>
                    )}
                  </div>
                )}
              </section>

              {/* Buổi lẻ: học từng buổi của lớp đang mở */}
              {studentId && (
                <section className="space-y-3">
                  <Button variant="secondary" aria-expanded={showExtras} aria-controls="extra-sessions"
                    onClick={() => setShowExtras(value => !value)} icon={<Calendar size={16} />}>
                    {showExtras ? 'Ẩn lịch buổi lẻ' : 'Xem và đăng ký buổi lẻ'}
                  </Button>
                  <div id="extra-sessions">
                    {showExtras && <ExtraSessionsPanel key={studentId} studentId={studentId} />}
                  </div>
                </section>
              )}

              {/* Lớp đang mở */}
              <section className="space-y-3">
                <h2 className="text-[15px] font-bold text-foreground flex items-center gap-2">
                  <Plus size={16} className="text-primary" /> Lớp đang mở
                  <Badge tone="info">{openClasses.length}</Badge>
                </h2>

                {visibleOpenClasses.length === 0 ? (
                  <Card>
                    <EmptyState
                      icon={<BookOpen size={24} />}
                      title="Không có lớp nào để đăng ký"
                      description={
                        searchTerm
                          ? 'Không có lớp nào khớp từ khoá tìm kiếm.'
                          : 'Hiện chưa có lớp mới nào đang mở.'
                      }
                      action={
                        searchTerm ? (
                          <Button variant="secondary" onClick={() => setSearchTerm('')}>
                            Xoá tìm kiếm
                          </Button>
                        ) : undefined
                      }
                    />
                  </Card>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                    {visibleOpenClasses.map((cls) => (
                      <Card key={cls.id} className="flex flex-col justify-between"
                        style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 320px' }}>
                        <div className="space-y-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Badge tone="primary">{cls.subject}</Badge>
                              </div>
                              <h3 className="text-base font-bold text-foreground mt-2 leading-snug">
                                {cls.name}
                              </h3>
                            </div>
                          </div>

                          {renderClassInfo(cls)}
                        </div>
                        <div className="pt-4 border-t border-line mt-4">
                          <Button fullWidth disabled={saving} onClick={() => openEditor(cls, false)}
                            icon={<Plus size={16} />}>
                            Đăng ký lớp này
                          </Button>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>

        <Sheet
          isOpen={!!editor}
          onClose={() => { if (!saving) setEditor(null); }}
          title={editor?.editing ? 'Đổi ca theo ngày' : 'Đăng ký lớp'}
          description={editor?.cls.name}
          size="lg"
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span aria-live="polite" className="text-sm font-semibold tabular">
                {selectedCount} buổi/tuần
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" disabled={saving} onClick={() => setEditor(null)}>Huỷ</Button>
                <Button loading={saving} disabled={!!checking || !!stale || !selected.length || unchanged || unresolved}
                  onClick={saveEnrollment}>
                  {editor?.editing ? 'Lưu lịch học' : 'Xác nhận đăng ký'}
                </Button>
              </div>
            </div>
          }
        >
          {stale ? <p role="alert">Lịch lớp đã thay đổi. Vui lòng đóng và mở lại để chọn ca mới.</p> :
            editor && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 pb-2">
                <p className="text-[13px] text-muted-foreground">
                  Mỗi ngày chọn một ca. Chạm lại để bỏ chọn.
                </p>
                <button type="button" disabled={saving || editor.rows.every(row => editor.choices[row.day] === row.saved)}
                  className="inline-flex min-h-10 items-center gap-1.5 text-xs font-bold text-primary-ink disabled:text-muted-foreground disabled:opacity-60"
                  onClick={() => setEditor({ ...editor, choices: Object.fromEntries(editor.rows.map(row => [row.day, row.saved])) })}>
                  <RotateCcw size={13} /> {editor.editing ? 'Khôi phục lịch cũ' : 'Bỏ chọn tất cả'}
                </button>
              </div>
              {editor.rows.map(({ day, options, ambiguous, saved }) => {
                const choice = editor.choices[day];
                const needsChoice = ambiguous && !choice;
                const skip = ambiguous ? 'none' : '';
                const choose = (id: string) => setEditor({
                  ...editor, choices: { ...editor.choices, [day]: id },
                });
                const cards = options.map(sec => ({
                  sec, ...sectionHours(editor.cls, sec, shifts), conflict: conflictForDay(editor.cls, day, sec),
                })).sort((a, b) => a.startTime.localeCompare(b.startTime));
                return (
                  <section key={day} aria-label={DAY_LABELS[day]} className="border-t border-line pb-4">
                    <div className="flex items-center justify-between gap-2 min-h-11">
                      <h3 className="text-sm font-bold">{DAY_LABELS[day]}</h3>
                      {needsChoice ? (
                        <button className="text-xs font-semibold text-primary-ink min-h-11" disabled={saving}
                          type="button" onClick={() => choose(skip)}>Không học</button>
                      ) : !choice || choice === skip ? (
                        <span className="text-xs text-muted-foreground">Không học</span>
                      ) : choice !== saved && editor.editing ? (
                        <span className="text-xs font-semibold text-primary-ink">{saved ? 'Đổi ca' : 'Thêm buổi'}</span>
                      ) : null}
                    </div>
                    {needsChoice && <p role="alert" className="mb-2 text-xs text-warning">Ngày này có nhiều ca đã đăng ký. Hãy chọn lại một ca hoặc chọn “Không học”.</p>}
                    <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr))]">
                      {cards.map(({ sec, startTime, endTime, conflict }) => {
                        const active = choice === sec.id;
                        const label = sec.name?.replace(/(\s*\(\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}\))+$/, '') || 'Ca học';
                        const teacher = teacherNames[sec.teacherId || editor.cls.teacherId];
                        return (
                          <button type="button" key={sec.id} aria-pressed={active} disabled={saving}
                            onClick={() => choose(active ? skip : sec.id)}
                            className={'flex min-w-0 flex-col items-stretch gap-1 rounded-field border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ' +
                              (active ? 'border-primary bg-primary-soft text-primary-ink ring-1 ring-primary' :
                                'border-line bg-card hover:border-primary/60')}>
                            <span className="flex items-center justify-between gap-1 text-xs font-semibold">
                              <span className="min-w-0 break-words">{label}</span>
                              <span aria-hidden className={'flex size-5 shrink-0 items-center justify-center rounded-full border ' +
                                (active ? 'bg-primary border-primary text-white' : 'border-line bg-muted')}>
                                {active && <Check size={13} strokeWidth={3} />}
                              </span>
                            </span>
                            <span className="text-[15px] font-extrabold tabular">{startTime} – {endTime}</span>
                            {endTime < startTime && <span className="text-xs">Kết thúc hôm sau</span>}
                            <span className="text-xs text-muted-foreground break-words">{teacher || 'Chưa phân công'}</span>
                            {saved === sec.id && !active && <span className="text-xs font-medium text-primary-ink">Ca đã lưu</span>}
                            {conflict && <span className="mt-1 flex items-start gap-1 text-xs font-semibold text-amber-800">
                              <AlertCircle size={14} className="shrink-0" /> Trùng giờ với lớp {conflict.name}
                            </span>}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
              {!selected.length && editor.editing && (
                <p className="text-sm text-muted-foreground">
                  Giữ ít nhất một ngày học hoặc dùng nút “Rời lớp” để bỏ toàn bộ lịch.
                </p>
              )}
            </div>
          )}
        </Sheet>

        <Sheet
          isOpen={!!pendingLeave}
          onClose={() => { if (!saving) setPendingLeave(null); }}
          title="Xác nhận rời lớp"
          description="Bạn chắc chắn muốn rời khỏi lớp học này?"
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button variant="secondary" disabled={saving} onClick={() => setPendingLeave(null)}>
                Huỷ
              </Button>
              <Button variant="danger" loading={saving} onClick={saveEnrollment}>
                Đồng ý rời lớp
              </Button>
            </div>
          }
        >
          {pendingLeave && (
            <div className="space-y-3 py-2 text-[13px]">
              <p className="text-foreground">
                Bạn sẽ rời khỏi lớp <strong className="text-primary">{pendingLeave.name}</strong>?
              </p>
              <p className="text-[12px] text-muted-foreground flex items-start gap-1.5">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                Bạn sẽ rời tất cả các ca cố định của lớp này. Lịch sử điểm danh đã ghi vẫn được giữ nguyên.
              </p>
            </div>
          )}
        </Sheet>
      </div>
    </RoleGuard>
  );
}
