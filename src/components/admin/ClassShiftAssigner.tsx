'use client';

import React, { useMemo, useState } from 'react';
import { AlertCircle, Check, LogOut, RefreshCw, RotateCcw } from 'lucide-react';
import type { CatalogClass, ClassCatalog } from '@/app/api/student/classes/catalog';
import type { ClassSection } from '@/types/classroom';
import { Badge, Button, SearchInput } from '@/components/ui';
import { offeredDays, enrolledDays, sectionHours, weeklyRows, type WeeklyChoices } from '@/utils/weeklySchedule';
import { enrollmentPayload, savedChoices, weekItems, type EnrollmentPayload } from '@/utils/enrollmentPlan';
import { overlapsWeekday } from '@/utils/weeklyOverlap';

const DAY_LABELS: Record<number, string> = {
  2: 'Thứ 2', 3: 'Thứ 3', 4: 'Thứ 4', 5: 'Thứ 5', 6: 'Thứ 6', 7: 'Thứ 7', 8: 'Chủ nhật',
};
const WEEK = [2, 3, 4, 5, 6, 7, 8];

const formatDays = (days: number[]) =>
  days.length ? [...days].sort((a, b) => a - b).map(d => DAY_LABELS[d]).join(' · ') : 'Chưa có thứ';
const shortName = (name?: string) =>
  name?.replace(/(\s*\(\d{1,2}:\d{2}\s*[-–]\s*\d{1,2}:\d{2}\))+$/, '') || 'Ca học';

export interface ClassShiftAssignerProps {
  catalog?: ClassCatalog;
  loading: boolean;
  failed: boolean;
  onRefresh: () => void;
  /** Nháp khi tạo học viên: lưu cùng form. Không truyền thì lưu ngay từng lớp qua `onSave`. */
  draft?: { value: Record<string, WeeklyChoices>; onChange: (next: Record<string, WeeklyChoices>) => void };
  onSave?: (cls: CatalogClass, payload: EnrollmentPayload) => Promise<boolean>;
}

/**
 * Xếp học viên vào đúng ca/giáo viên theo từng thứ. Mỗi lớp hiện mã lớp, mã ca,
 * giáo viên, thứ, giờ và sĩ số thật của từng ca; lịch tuần xem trước gộp mọi lớp.
 */
export function ClassShiftAssigner({ catalog, loading, failed, onRefresh, draft, onSave }: ClassShiftAssignerProps) {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ classId: string; choices: WeeklyChoices } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const enrolled = useMemo(() => new Set(catalog?.enrolledIds), [catalog]);
  const teacherName = (id?: string) => (id && catalog?.teacherNames[id]) || 'Chưa phân công';
  const sectionsOf = (cls: CatalogClass) => catalog?.sectionsMap[cls.id] || [];

  const overrides = useMemo(() => {
    if (draft) return draft.value;
    return editing ? { [editing.classId]: editing.choices } : {};
  }, [draft, editing]);
  const preview = useMemo(() => catalog ? weekItems(catalog, overrides) : [], [catalog, overrides]);

  const keyword = search.trim().toLowerCase();
  const classes = useMemo(() => {
    if (!catalog) return [];
    const matches = (cls: CatalogClass) => !keyword || [
      cls.id, cls.name, cls.subject, teacherName(cls.teacherId),
      ...sectionsOf(cls).flatMap(sec => [sec.id, sec.name, teacherName(sec.teacherId)]),
    ].join(' ').toLowerCase().includes(keyword);
    const chosen = (cls: CatalogClass) => enrolled.has(cls.id) || !!draft?.value[cls.id];
    return catalog.classes.filter(matches).sort((a, b) => Number(chosen(b)) - Number(chosen(a)));
    // teacherName/sectionsOf chỉ đọc từ catalog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, keyword, enrolled, draft]);

  const choicesOf = (cls: CatalogClass): WeeklyChoices => {
    if (draft) return draft.value[cls.id] ?? {};
    if (editing?.classId === cls.id) return editing.choices;
    return savedChoices(cls, sectionsOf(cls), enrolled.has(cls.id));
  };

  const setChoices = (cls: CatalogClass, choices: WeeklyChoices) => {
    if (draft) {
      const next = { ...draft.value };
      if (Object.values(choices).some(Boolean)) next[cls.id] = choices;
      else delete next[cls.id];
      draft.onChange(next);
    } else {
      setEditing({ classId: cls.id, choices });
    }
  };

  const save = async (cls: CatalogClass, payload: EnrollmentPayload | null) => {
    if (!onSave) return;
    if (!payload) {
      setConfirmLeave(cls.id);
      return;
    }
    setSaving(cls.id);
    try {
      if (await onSave(cls, payload)) {
        setEditing(null);
        setConfirmLeave(null);
      }
    } finally {
      setSaving(null);
    }
  };

  // Rời một ca: giữ các thứ còn lại; rời ca cuối cùng thì cần xác nhận rời lớp.
  const leaveSection = (cls: CatalogClass, sec: ClassSection) => {
    const saved = savedChoices(cls, sectionsOf(cls), true);
    const rest = Object.fromEntries(Object.entries(saved).filter(([, id]) => id !== sec.id));
    void save(cls, enrollmentPayload(cls, sectionsOf(cls), rest));
  };

  /** Lớp khác trùng giờ với một ca nếu học viên chọn ca đó vào thứ `day`. */
  const conflictFor = (cls: CatalogClass, day: number, sec: ClassSection) => {
    const hours = sectionHours(cls, sectionsOf(cls).length ? sec : undefined, catalog?.shifts ?? []);
    return preview.find(item => item.classId !== cls.id && overlapsWeekday(day, hours, item.day, item))?.className;
  };

  if (loading && !catalog) return <p role="status" className="text-sm text-muted-foreground">Đang tải lớp và ca học…</p>;
  if (!catalog) {
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p>Không tải được danh sách lớp và ca học.</p>
        <Button size="sm" variant="secondary" onClick={onRefresh}>Thử lại</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="grow">
          <SearchInput value={search} onChange={setSearch} placeholder="Tìm mã lớp, tên lớp, mã ca hoặc giáo viên" />
        </div>
        <Button size="sm" variant="secondary" onClick={onRefresh} disabled={loading} icon={<RefreshCw size={14} />}>
          Làm mới
        </Button>
      </div>
      {failed && <p role="status" className="text-xs text-warning">Chưa làm mới được dữ liệu. Đang hiển thị bản gần nhất.</p>}

      <section aria-label="Lịch tuần xem trước" className="space-y-2">
        <h3 className="text-xs font-semibold text-muted-foreground">Lịch tuần xem trước</h3>
        <div className="grid grid-cols-1 sm:grid-cols-7 gap-1.5">
          {WEEK.map(day => {
            const items = preview.filter(item => item.day === day);
            return (
              <div key={day} className="rounded-field border border-line bg-muted/40 p-1.5 min-h-16">
                <div className="text-[11px] font-bold text-foreground">{DAY_LABELS[day]}</div>
                {items.length === 0 && <div className="text-[11px] text-subtle-foreground">Trống</div>}
                {items.map(item => (
                  <div key={item.classId + (item.sectionId || '') + day}
                    className={'mt-1 rounded border px-1 py-0.5 text-[11px] leading-tight ' +
                      (item.conflictWith ? 'border-danger bg-danger-soft' : item.pending ? 'border-primary bg-primary-soft' : 'border-line bg-card')}>
                    <div className="font-semibold tabular">{item.startTime}–{item.endTime}</div>
                    <div className="break-words">{item.className}</div>
                    <div className="font-mono text-muted-foreground break-all">{item.sectionId || 'Ca mặc định'}</div>
                    <div className="text-muted-foreground">{teacherName(item.teacherId)}</div>
                    {item.conflictWith && <div className="font-semibold text-danger">Trùng {item.conflictWith}</div>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <div className="space-y-3">
        {classes.length === 0 && (
          <p className="p-4 text-center text-sm text-muted-foreground">
            {keyword ? 'Không có lớp hoặc ca nào khớp từ khoá.' : 'Chưa có lớp học nào đang mở.'}
          </p>
        )}
        {classes.map(cls => {
          const sections = sectionsOf(cls);
          const isEnrolled = enrolled.has(cls.id);
          const legacy = !sections.length;
          const rows = weeklyRows(cls, sections, isEnrolled);
          const choices = choicesOf(cls);
          const open = draft ? !!draft.value[cls.id] || editing?.classId === cls.id : editing?.classId === cls.id;
          const classWide = isEnrolled && !legacy && !sections.some(sec => sec.isMine);
          const payload = enrollmentPayload(cls, sections, choices);
          const unresolved = rows.some(row => row.ambiguous && choices[row.day] === '');
          const unchanged = isEnrolled && rows.every(row => (choices[row.day] ?? '') === row.saved);
          const busy = saving === cls.id;
          return (
            <article key={cls.id} className="rounded-card border border-line p-3 space-y-2">
              <header className="flex flex-wrap items-center gap-2">
                <h4 className="font-semibold text-sm text-foreground">{cls.name}</h4>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-muted border border-line">{cls.id}</span>
                {cls.status && cls.status !== 'Đang mở' && <Badge tone="warning">{cls.status}</Badge>}
                {isEnrolled && <Badge tone="primary" dot>Đang học</Badge>}
                {draft?.value[cls.id] && <Badge tone="primary" dot>Đã chọn</Badge>}
                {legacy && <Badge tone="neutral">Lớp chưa tách ca</Badge>}
              </header>
              {classWide && (
                <p className="text-xs text-warning flex items-start gap-1">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  Học viên đang ghi danh cả lớp nhưng chưa thuộc ca nào. Chọn ca theo thứ để xếp đúng giáo viên.
                </p>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1 pr-2 font-medium">Mã ca</th>
                      <th className="py-1 pr-2 font-medium">Giáo viên</th>
                      <th className="py-1 pr-2 font-medium">Thứ</th>
                      <th className="py-1 pr-2 font-medium">Giờ</th>
                      <th className="py-1 pr-2 font-medium text-right">Sĩ số</th>
                      <th className="py-1 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {(legacy ? [undefined] : sections).map(sec => {
                      const hours = sectionHours(cls, sec, catalog.shifts);
                      return (
                        <tr key={sec?.id || 'default'} className="border-t border-line align-top">
                          <td className="py-1 pr-2">
                            <div className="font-mono break-all">{sec?.id || 'Ca mặc định'}</div>
                            {sec && <div className="text-muted-foreground">{shortName(sec.name)}</div>}
                            {sec?.isActive === false && <Badge tone="warning">Ngừng mở</Badge>}
                          </td>
                          <td className="py-1 pr-2">{teacherName(sec?.teacherId || cls.teacherId)}</td>
                          <td className="py-1 pr-2">
                            {formatDays(sec ? offeredDays(cls, sec) : cls.scheduleDays)}
                            {sec?.isMine && (
                              <div className="font-semibold text-primary-ink">Đang học: {formatDays(enrolledDays(cls, sec))}</div>
                            )}
                          </td>
                          <td className="py-1 pr-2 tabular whitespace-nowrap">{hours.startTime}–{hours.endTime}</td>
                          <td className="py-1 pr-2 text-right tabular">{sec?.studentCount ?? '—'}</td>
                          <td className="py-1 text-right">
                            {!draft && sec?.isMine && (
                              <Button size="sm" variant="ghost" disabled={!!saving}
                                onClick={() => leaveSection(cls, sec)}>Rời ca</Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {open && (
                <div className="space-y-2 border-t border-line pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] text-muted-foreground">Mỗi thứ chọn một ca. Chạm lại để bỏ chọn.</p>
                    {!draft && (
                      <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-ink"
                        onClick={() => setChoices(cls, savedChoices(cls, sections, isEnrolled))}>
                        <RotateCcw size={12} /> Khôi phục
                      </button>
                    )}
                  </div>
                  {rows.map(({ day, options, ambiguous }) => {
                    const choice = choices[day] ?? '';
                    return (
                      <div key={day} className="grid grid-cols-[4.5rem_1fr] gap-2 items-start">
                        <div className="text-xs font-bold pt-2">{DAY_LABELS[day]}</div>
                        <div className="grid gap-1.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr))]">
                          {ambiguous && !choice && (
                            <p role="alert" className="col-span-full text-xs text-warning">
                              Thứ này đang có hai ca. Chọn lại một ca hoặc bỏ trống.
                            </p>
                          )}
                          {options.map(sec => {
                            const active = choice === sec.id;
                            const hours = sectionHours(cls, legacy ? undefined : sec, catalog.shifts);
                            const conflict = conflictFor(cls, day, sec);
                            return (
                              <button type="button" key={sec.id} aria-pressed={active} disabled={busy}
                                onClick={() => setChoices(cls, { ...choices, [day]: active ? '' : sec.id })}
                                className={'rounded-field border p-2 text-left text-[12px] transition-colors ' +
                                  (active ? 'border-primary bg-primary-soft ring-1 ring-primary' : 'border-line bg-card hover:border-primary/60')}>
                                <span className="flex items-center justify-between gap-1">
                                  <span className="font-mono break-all">{legacy ? 'Ca mặc định' : sec.id}</span>
                                  {active && <Check size={13} className="shrink-0 text-primary" />}
                                </span>
                                <span className="block font-bold tabular">{hours.startTime} – {hours.endTime}</span>
                                <span className="block text-muted-foreground">{teacherName(legacy ? cls.teacherId : sec.teacherId || cls.teacherId)}</span>
                                {!legacy && <span className="block text-muted-foreground">Sĩ số {sec.studentCount ?? 0}</span>}
                                {conflict && <span className="block font-semibold text-danger">Trùng giờ {conflict}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {confirmLeave === cls.id ? (
                <div role="alert" className="flex flex-wrap items-center gap-2 rounded-field bg-danger-soft p-2 text-[12px]">
                  <span className="grow">
                    Rời lớp <strong>{cls.name}</strong>: bỏ mọi ca cố định của lớp này. Lịch sử điểm danh vẫn được giữ.
                  </span>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmLeave(null)}>Huỷ</Button>
                  <Button size="sm" variant="danger" loading={busy}
                    onClick={() => void save(cls, { action: 'LEAVE_CLASS' })}>Xác nhận rời lớp</Button>
                </div>
              ) : (
                <div className="flex flex-wrap justify-end gap-2">
                  {draft ? (
                    open ? (
                      <Button size="sm" variant="ghost" onClick={() => { setChoices(cls, {}); setEditing(null); }}>Bỏ chọn lớp</Button>
                    ) : (
                      <Button size="sm" variant="secondary" disabled={!rows.length}
                        onClick={() => setEditing({ classId: cls.id, choices: {} })}>Chọn ca</Button>
                    )
                  ) : open ? (
                    <>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(null)}>Huỷ</Button>
                      <Button size="sm" loading={busy} disabled={!!saving || unresolved || unchanged || (!payload && !isEnrolled)}
                        onClick={() => void save(cls, payload)}>
                        {payload ? 'Lưu ca học' : 'Rời lớp…'}
                      </Button>
                    </>
                  ) : (
                    <>
                      {isEnrolled && (
                        <Button size="sm" variant="danger-outline" disabled={!!saving} icon={<LogOut size={13} />}
                          onClick={() => setConfirmLeave(cls.id)}>Rời lớp</Button>
                      )}
                      {cls.status !== 'Đã kết thúc' && rows.length > 0 && (
                        <Button size="sm" variant={isEnrolled ? 'secondary' : 'primary'} disabled={!!saving}
                          onClick={() => setEditing({ classId: cls.id, choices: savedChoices(cls, sections, isEnrolled) })}>
                          {isEnrolled ? 'Đổi ca theo thứ' : 'Xếp vào lớp'}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
