'use client';

import React from 'react';
import type { ScheduleSlotWithClassName } from '@/repositories/IRepository';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/cn';

interface AgendaProps {
  dates: string[];
  today: string;
  selected: string;
  chooseDate: (date: string) => void;
  slots: ScheduleSlotWithClassName[];
  renderSlot: (slot: ScheduleSlotWithClassName, conflict: boolean) => React.ReactNode;
}

/** Render only one day's cards on a phone. Switching days reuses this week's response. */
export function DayAgenda({ dates, today, selected, chooseDate, slots, renderSlot }: AgendaProps) {
  const counts = new Map<string, number>();
  for (const slot of slots) counts.set(slot.date, (counts.get(slot.date) || 0) + 1);
  const daySlots = slots.filter(s => s.date === selected);
  const selectedIndex = dates.indexOf(selected);
  const dayName = selectedIndex === 6 ? 'Chủ nhật' : 'Thứ ' + (selectedIndex + 2);
  return (
    <section className="space-y-3" aria-label="Lịch học theo ngày">
      <div className="grid grid-cols-7 gap-1">
        {dates.map((date, index) => {
          const count = counts.get(date) ?? 0;
          return (
            <button key={date} type="button"
              aria-label={`${index === 6 ? 'Chủ nhật' : 'Thứ ' + (index + 2)}, ${date.slice(8)}/${date.slice(5, 7)}, ${count} buổi`}
              aria-pressed={date === selected}
              aria-current={date === today ? 'date' : undefined}
              onClick={() => chooseDate(date)}
              className={cn('flex flex-col items-center gap-1 rounded-field border py-2 tabular',
                date === selected ? 'bg-primary text-white border-primary' :
                  date === today ? 'bg-primary-soft text-primary border-primary' : 'bg-card border-line text-foreground')}
            >
              <span className="text-[11px]">{index === 6 ? 'CN' : 'T' + (index + 2)}</span>
              <span className="font-bold">{date.slice(8)}</span>
              <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', count && (date === selected ? 'bg-white' : 'bg-primary'))} />
            </button>
          );
        })}
      </div>
      <h2 aria-live="polite" className="text-sm font-semibold">
        {selected === today ? 'Hôm nay' : dayName} · {selected.slice(8)}/{selected.slice(5, 7)} · {daySlots.length} buổi
      </h2>
      {!daySlots.length && <Card className="text-sm text-muted-foreground">Ngày này không có buổi học. Chọn ngày có dấu chấm để xem lịch.</Card>}
      {daySlots.map(slot => {
        const end = slot.endTime < slot.startTime ? '24:00' : slot.endTime;
        const conflict = daySlots.some(other => other.id !== slot.id && other.startTime < end &&
          (other.endTime < other.startTime || slot.startTime < other.endTime));
        return (
          <Card key={slot.id} className={cn('space-y-3 p-4', conflict && 'border-warning')}>
            {renderSlot(slot, conflict)}
          </Card>
        );
      })}
    </section>
  );
}
