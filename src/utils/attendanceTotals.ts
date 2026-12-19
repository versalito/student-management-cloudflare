export function attendanceTotals(records: { status: string }[]) {
  let present = 0, late = 0, excused = 0, unexcused = 0, makeup = 0;
  for (const { status } of records) {
    if (status === 'Có mặt') present++;
    if (status === 'Đi muộn') late++;
    if (status === 'Vắng có phép') excused++;
    if (status === 'Vắng không phép') unexcused++;
    if (status === 'Điểm danh bù') makeup++;
  }
  const attended = present + late + makeup;
  const absent = excused + unexcused;
  const total = attended + absent;
  return { present, late, excused, unexcused, makeup, attended, absent, total };
}
export type AttendanceTotals = ReturnType<typeof attendanceTotals>;
