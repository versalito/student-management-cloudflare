'use client';

import React, { useMemo } from 'react';
import type { ScheduleSlotWithClassName } from '@/repositories/IRepository';
import { Card } from '@/components/ui/Card';
import { Clock } from 'lucide-react';
import { dateToDayOfWeek, minutesTo24h } from '@/utils/date';
import { cn } from '@/lib/cn';
import {
  computeTimelineBounds,
  buildTicksBetween,
  layoutDaySlots,
  TimelineNowMarker,
} from '@/components/schedule/Timeline';

const DAY_LABELS: Record<number, string> = {
  2: 'Thứ 2',
  3: 'Thứ 3',
  4: 'Thứ 4',
  5: 'Thứ 5',
  6: 'Thứ 6',
  7: 'Thứ 7',
  8: 'Chủ nhật',
};

function formatDayLabel(dateStr: string): string {
  const day = dateToDayOfWeek(dateStr) ?? 2;
  const [, m, dd] = dateStr.split('-');
  return `${DAY_LABELS[day]} (${dd}/${m})`;
}

interface GridProps {
  weekDates: string[];
  weekSlots: ScheduleSlotWithClassName[];
  todayStr: string;
  renderSlot: (slot: ScheduleSlotWithClassName, conflict: boolean) => React.ReactNode;
}

export default function WeeklyGrid({ weekDates, weekSlots, todayStr, renderSlot }: GridProps) {
  // Trục giờ co giãn vừa đủ cho các buổi học trong tuần, không còn 06:00 – 23:00 trống trải
  const bounds = useMemo(() => computeTimelineBounds(weekSlots), [weekSlots]);
  const ticks = useMemo(
    () => buildTicksBetween(bounds.startMinutes, bounds.endMinutes, 30),
    [bounds.startMinutes, bounds.endMinutes]
  );
  const days = useMemo(() => weekDates.map(date => {
    const layout = layoutDaySlots(weekSlots.filter(s => s.date === date), bounds);
    const minWidth = 132 * Math.max(1, ...layout.map(item => item.columnCount));
    return { date, layout, minWidth };
  }), [weekDates, weekSlots, bounds]);
  const PX_PER_MINUTE = 1.75;
  const WEEK_ROW_HEIGHT_PX = (bounds.endMinutes - bounds.startMinutes) * PX_PER_MINUTE;
  const minuteToTopPx = (minutes: number): number =>
    (Math.min(Math.max(minutes, bounds.startMinutes), bounds.endMinutes) - bounds.startMinutes) *
    PX_PER_MINUTE;
  const boundsLabel = `${minutesTo24h(bounds.startMinutes)} – ${minutesTo24h(bounds.endMinutes)}`;

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="p-3 bg-muted/30 border-b border-line text-xs text-muted-foreground flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Clock size={13} className="text-primary" />
          <span>Khung giờ {boundsLabel}</span>
        </div>
        <span className="sm:hidden text-[11px] text-muted-foreground">
          Vuốt ngang để xem đủ tuần
        </span>
      </div>

      <div className="overflow-x-auto">
        <div style={{ minWidth: days.reduce((width, day) => width + day.minWidth, 56) }}>
          {/* Hàng Header ngày */}
          <div className="flex border-b border-line bg-muted/40">
            <div className="w-14 shrink-0 border-r border-line" />
            {days.map(({ date: d, minWidth }) => {
              const isToday = d === todayStr;
              return (
                <div
                  key={d}
                  style={{ minWidth }}
                  className={`flex-1 text-center px-2 py-2.5 border-l border-line first:border-l-0 ${
                    isToday ? 'bg-primary-soft/50 text-primary-ink' : 'text-foreground'
                  }`}
                >
                  <div
                    className={`text-[12px] font-bold ${
                      isToday ? 'text-primary-ink' : 'text-foreground'
                    }`}
                  >
                    {formatDayLabel(d)}
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                    {d}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Thân Timeline */}
          <div className="flex">
            {/* Cột nhãn giờ bên trái */}
            <div className="w-14 shrink-0 border-r border-line bg-muted/20">
              <div className="relative" style={{ height: `${WEEK_ROW_HEIGHT_PX}px` }}>
                {ticks.map((t) => (
                  <div
                    key={t.minutes}
                    className="absolute right-1.5 text-[10px] font-mono font-medium text-muted-foreground whitespace-nowrap -translate-y-1/2"
                    style={{ top: minuteToTopPx(t.minutes) }}
                  >
                    {t.label}
                  </div>
                ))}
              </div>
            </div>

            {/* 7 cột ngày */}
            {days.map(({ date: d, minWidth, layout }) => {
              const isToday = d === todayStr;
              return (
                <div
                  key={d}
                  style={{ minWidth }}
                  className={`flex-1 border-l border-line relative first:border-l-0 ${
                    isToday ? 'bg-primary-soft/10' : ''
                  }`}
                >
                  {/* Lưới giờ ngang */}
                  <div className="absolute inset-0 pointer-events-none">
                    {ticks.map((t) => (
                      <div
                        key={t.minutes}
                        className={`absolute left-0 right-0 h-px ${
                          t.minutes % 60 === 0 ? 'bg-line' : 'bg-line/40'
                        }`}
                        style={{ top: minuteToTopPx(t.minutes) }}
                      />
                    ))}
                  </div>

                  {/* Khối slot trong ngày */}
                  <div
                    className="relative"
                    style={{ height: `${WEEK_ROW_HEIGHT_PX}px` }}
                  >
                    {isToday && (
                      <TimelineNowMarker
                        startMinutes={bounds.startMinutes}
                        endMinutes={bounds.endMinutes}
                        pixelsPerMinute={PX_PER_MINUTE}
                      />
                    )}

                    {layout.map(({ slot, startMin, endMin, column, columnCount }) => {
                      // Với học viên, hai lớp của chính mình trùng giờ luôn là vấn đề cần xử lý
                      const hasConflict = columnCount > 1;
                      const topPx = minuteToTopPx(startMin);
                      const rawHeightPx = minuteToTopPx(endMin) - topPx;
                      const heightPx = Math.max(rawHeightPx - 2, 32);
                      const widthPct = 100 / columnCount;

                      return (
                        <div
                          key={slot.id}
                          className={cn(
                            'absolute rounded-field border border-primary/30 bg-card p-2 shadow-soft hover:shadow-pop transition overflow-y-auto flex flex-col justify-between',
                            hasConflict && 'ring-2 ring-warning border-warning'
                          )}
                          style={{
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            left: `calc(${column * widthPct}% + 4px)`,
                            width: `calc(${widthPct}% - 8px)`,
                          }}
                        >
                          {renderSlot(slot, hasConflict)}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
