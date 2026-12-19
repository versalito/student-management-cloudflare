import { timeToMinutes } from '@/utils/date';

type Hours = { startTime: string; endTime: string };

export function overlapsWeekday(day: number, hours: Hours, otherDay: number, other: Hours) {
  const interval = (weekday: number, { startTime, endTime }: Hours) => {
    const start = weekday * 1440 + timeToMinutes(startTime);
    const end = weekday * 1440 + timeToMinutes(endTime);
    return { start, end: end < start ? end + 1440 : end };
  };
  const a = interval(day, hours);
  const b = interval(otherDay, other);
  return [-7, 0, 7].some(week => a.start < b.end + week * 1440 && a.end > b.start + week * 1440);
}
