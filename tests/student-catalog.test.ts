import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GET } from '@/app/api/student/classes/route';
import type { ClassCatalog } from '@/app/api/student/classes/catalog';
import { DayAgenda } from '@/app/student/schedule/DayAgenda';
import WeeklyGrid from '@/app/student/schedule/WeeklyGrid';
import { repo } from '@/repositories';
import type { ScheduleSlotWithClassName } from '@/repositories/IRepository';
import type { ClassEntity } from '@/types/classroom';
import { getWeekDates } from '@/utils/date';
import { authed, authedAsStudent, teacherUser } from './helpers/auth';

const endpoint = 'http://localhost/api/student/classes';

test('student classes are private and require a student or admin session', async () => {
  assert.equal((await GET(new Request(endpoint))).status, 401);
  assert.equal((await GET(authed(endpoint, {}, teacherUser))).status, 403);
});

test('catalog includes only personal enrollment, linked teachers and authorized meeting links', async t => {
  const cls: ClassEntity = {
    id: 'art', name: 'Hình họa', teacherId: 'teacher', studentIds: [],
    tuitionFee: 25000, scheduleDays: [2, 4], subject: 'Vẽ', status: 'Đang mở',
    meetingLink: 'https://example.org/own',
  };
  t.mock.method(repo, 'getAllClasses', async () => [
    cls, { ...cls, id: 'new', studentIds: ['ST002'], meetingLink: 'https://example.org/private' },
    { ...cls, id: 'old', status: 'Đã kết thúc', studentIds: ['ST001'] },
  ]);
  t.mock.method(repo, 'getAllClassSections', async () => [{
    id: 'am', classId: 'art', name: 'Buổi sáng', shiftId: 2, scheduleDays: [2, 4],
    teacherId: 'cover', isActive: true, studentIds: ['ST001', 'ST002'],
    studentScheduleDays: { ST001: [2], ST002: [4] },
  }]);
  t.mock.method(repo, 'getAllTeachers', async () => [
    { id: 'teacher', name: 'Mai' }, { id: 'cover', name: 'An' }, { id: 'other', name: 'Thảo' },
  ]);
  const res = await GET(authedAsStudent('ST001')(endpoint + '?studentId=ST002'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
  const data: ClassCatalog = await res.json();
  assert.deepEqual(data.enrolledIds, ['art']);
  assert.deepEqual(data.teacherNames, { teacher: 'Mai', cover: 'An' });
  assert.deepEqual(data.classes.map(cls => cls.id), ['art', 'new']);
  assert.deepEqual(data.sectionsMap.new, []);
  const section = data.sectionsMap.art[0];
  assert.equal(section.studentCount, 2);
  assert.equal(section.shiftId, 2);
  assert.equal(section.isMine, true);
  assert.deepEqual(section.myScheduleDays, [2]);
  assert.equal(data.classes[0].meetingLink, cls.meetingLink);
  assert.doesNotMatch(JSON.stringify(data), /ST00[12]|studentIds|studentScheduleDays|private|tuitionFee/);
});

const dates = getWeekDates('2026-12-07');
const first: ScheduleSlotWithClassName = {
  id: 'one', classId: 'art', teacherId: 'teacher', shiftId: 1, date: dates[0],
  startTime: '08:00', endTime: '10:00', className: 'Hình họa', subject: 'Vẽ', status: 'Đã lên lịch',
};
const slots = [
  first,
  { ...first, id: 'two', className: 'Bố cục', startTime: '09:00' },
  { ...first, id: 'three', className: 'Màu sắc', startTime: '10:00', endTime: '12:00' },
  { ...first, id: 'four', className: 'Điêu khắc', date: dates[6] },
];
const renderSlot = (slot: ScheduleSlotWithClassName, conflict: boolean) =>
  slot.className + (conflict ? ' trùng giờ' : ' bình thường');

test('day view shows only selected sessions and flags overlapping but not adjacent shifts', () => {
  const agenda = (selected: string) => renderToStaticMarkup(React.createElement(DayAgenda, {
    dates, today: dates[0], selected, slots, renderSlot, chooseDate: () => {},
  }));
  const monday = agenda(dates[0]);
  assert.match(monday, /Hình họa trùng giờ/);
  assert.match(monday, /Bố cục trùng giờ/);
  assert.match(monday, /Màu sắc bình thường/);
  assert.doesNotMatch(monday, /Điêu khắc/);
  assert.match(agenda(dates[1]), /Ngày này không có buổi học/);
  assert.match(agenda(dates[6]), /Điêu khắc bình thường/);
});

test('week view includes the entire week and keeps the same conflict warnings', () => {
  const html = renderToStaticMarkup(React.createElement(WeeklyGrid, {
    weekDates: dates, todayStr: dates[0], weekSlots: slots, renderSlot,
  }));
  assert.match(html, /Hình họa trùng giờ/);
  assert.match(html, /Màu sắc bình thường/);
  assert.match(html, /Điêu khắc bình thường/);
});
