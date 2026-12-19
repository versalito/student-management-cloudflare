import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClassEntity, ClassSection } from '../src/types/classroom';
import { overlapsWeekday } from '@/utils/weeklyOverlap';
import {
  enrolledDays, groupChoices, sectionHours, weeklyRows,
} from '../src/app/student/classes/weeklySchedule';

const cls: ClassEntity = {
  id: 'cls', name: 'Hình họa', subject: 'Vẽ', teacherId: 't', studentIds: [],
  tuitionFee: 0, status: 'Đang mở', scheduleDays: [2, 4, 8], startTime: '08:00', endTime: '10:00',
};
const morning: ClassSection = {
  id: 'am', name: 'Sáng', classId: cls.id, isActive: true, isMine: true,
  scheduleDays: [], myScheduleDays: [2, 8],
};
const evening: ClassSection = {
  ...morning, id: 'pm', name: 'Tối', scheduleDays: [2, 4], myScheduleDays: [4],
  startTime: '18:00:00', endTime: '20:00:00',
};

test('student schedule reads myScheduleDays, ignores inactive sections and respects class fallback', () => {
  const rows = weeklyRows(cls, [morning, evening, { ...evening, id: 'off', isActive: false, scheduleDays: [5] }]);
  assert.deepEqual(rows.map(r => [r.day, r.saved, r.options.length]), [[2, 'am', 2], [4, 'pm', 2], [8, 'am', 1]]);
  assert.deepEqual(enrolledDays(cls, { ...morning, myScheduleDays: [] }), [2, 4, 8]);
  assert.deepEqual(sectionHours(cls, evening, []), { startTime: '18:00', endTime: '20:00' });
  assert.deepEqual(sectionHours(cls, morning, []), { startTime: '08:00', endTime: '10:00' });
  const sectionOnly = { ...cls, startTime: undefined, endTime: undefined, shiftId: 1 };
  assert.deepEqual(sectionHours(sectionOnly, { ...morning, shiftId: 2 }, [
    { id: 2, name: 'Ca 2', startTime: '10:15', endTime: '12:15' },
  ]), { startTime: '10:15', endTime: '12:15' });
});

test('changing one weekday preserves other weekdays, and removing a section omits its payload', () => {
  const rows = weeklyRows(cls, [morning, evening]);
  const saved = Object.fromEntries(rows.map(r => [r.day, r.saved]));
  assert.deepEqual(groupChoices(rows, { ...saved, 2: 'pm' }), [
    { sectionId: 'pm', scheduleDays: [2, 4] }, { sectionId: 'am', scheduleDays: [8] },
  ]);
  assert.deepEqual(groupChoices(rows, { ...saved, 4: '' }), [{ sectionId: 'am', scheduleDays: [2, 8] }]);
  assert.deepEqual(groupChoices(rows, { 8: 'pm', 5: 'pm' }), []);
});

test('ambiguous existing enrollments require an explicit choice', () => {
  const [row] = weeklyRows(cls, [morning, { ...evening, myScheduleDays: [2] }]);
  assert.equal(row.ambiguous, true);
  assert.equal(row.saved, '');
});

test('day conflict warnings account for overnight classes crossing Sunday and back-to-back shifts', () => {
  const late = { startTime: '23:00', endTime: '01:00' };
  assert.ok(overlapsWeekday(8, late, 2, { startTime: '00:30', endTime: '01:30' }));
  assert.ok(!overlapsWeekday(8, late, 2, { startTime: '01:00', endTime: '02:00' }));
  assert.ok(!overlapsWeekday(2, late, 4, late));
});

test('legacy class-only schedule supports choosing weekdays before the default section is created', () => {
  const rows = weeklyRows(cls, [], true);
  assert.deepEqual(rows.map(r => [r.day, r.saved]), [[2, 'default'], [4, 'default'], [8, 'default']]);
  assert.deepEqual(groupChoices(rows, { 2: 'default', 8: 'default' })[0].scheduleDays, [2, 8]);
  assert.deepEqual(weeklyRows({ ...cls, scheduleDays: [] }, []), []);
});
