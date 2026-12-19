import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { SupabaseClassRepo } from '../src/repositories/supabase/SupabaseClassRepo';
import { GET as getSections } from '../src/app/api/classes/sections/route';
import { POST as enroll } from '../src/app/api/classes/enroll/route';
import { PUT as editClass } from '../src/app/api/classes/route';
import { authed, authedAsStudent } from './helpers/auth';
import { loadScheduleView } from '../src/services/ScheduleViewService';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('Lịch cố định theo từng thứ trong một lớp', () => {
  const studentId = 'ST_MULTI';
  const classId = 'CLS_MULTI';
  const teacherId = 'GV001';
  const subject = 'Hình họa';
  const request = authedAsStudent(studentId);
  const post = (sections: unknown, action = 'SET_SCHEDULE', who = studentId) =>
    enroll(request('http://localhost/api/classes/enroll', {
      method: 'POST', body: JSON.stringify({ studentId: who, classId, action, sections }),
    }));
  const morning = { sectionId: 'SEC_AM', scheduleDays: [2, 6] };
  const afternoon = { sectionId: 'SEC_PM', scheduleDays: [4] };
  const upcoming = async () => (await loadScheduleView({ studentId })).slots.map(s => s.id).sort();

  before(async () => {
    await repo.createUser({
      id: studentId, name: 'Học viên', username: studentId.toLowerCase(),
      role: 'STUDENT', isActive: true, passwordHash: '',
    });
    await repo.createStudent({
      id: studentId, name: 'Học viên', phone: '0900000000', enrolledClassIds: [],
      createdAt: new Date().toISOString(), status: 'Đang học',
    });
    await repo.createClass({
      id: classId, name: subject, subject, teacherId, studentIds: ['ST001'],
      tuitionFee: 0, scheduleDays: [2, 4, 6], status: 'Đang mở',
    });
    for (const [n, id] of ['SEC_AM', 'SEC_PM', 'SEC_CLOSED'].entries()) {
      const shiftId = n + 1;
      const startTime = n === 0 ? '09:00' : '14:00';
      const endTime = n === 0 ? '11:00' : '16:00';
      await repo.createClassSection({
        id, name: id, classId, teacherId, isActive: n < 2, shiftId, startTime, endTime,
        studentIds: ['ST001'], scheduleDays: [2, 4, 6],
      });
      for (const date of ['2026-10-12', '2026-10-14', '2026-10-16']) {
        await repo.createScheduleSlot({
          id: id + date, classId, sectionId: id, teacherId, date, shiftId, startTime,
          endTime, subject, status: 'Đã lên lịch',
        });
      }
    }
  });

  it('ghi danh hai ca khác thứ, đọc lại đúng lịch riêng và chỉ thấy buổi đã chọn', async () => {
    assert.equal((await post([morning, afternoon])).status, 200);
    const result = await getSections(request('http://localhost/api/classes/sections?classIds=CLS_MULTI,CLS01'));
    const { sectionsByClass } = await result.json();
    const [am, pm, closed] = sectionsByClass[classId];
    assert.equal(am.isMine, true);
    assert.deepEqual(am.myScheduleDays, [2, 6]);
    assert.deepEqual(pm.myScheduleDays, [4]);
    assert.equal(closed.isMine, false);
    assert.equal(am.studentIds, undefined);
    assert.equal(am.studentScheduleDays, undefined);
    assert.deepEqual(await upcoming(), ['SEC_AM2026-10-12', 'SEC_AM2026-10-16', 'SEC_PM2026-10-14']);
    assert.deepEqual((await repo.getStudentById(studentId))?.enrolledClassIds, [classId]);
  });

  it('từ chối ca khác lớp, ca đóng, ngày trùng, ngày ngoài lịch và học viên khác trước khi ghi', async () => {
    const old = await upcoming();
    for (const invalid of [
      [], [null], [{ sectionId: 'SEC_CLS01', scheduleDays: [2] }],
      [{ sectionId: 'SEC_CLOSED', scheduleDays: [2] }],
      [morning, { ...afternoon, scheduleDays: [2] }],
      [morning, { ...morning, scheduleDays: [4] }],
      [{ ...morning, scheduleDays: [3] }], [{ ...morning, scheduleDays: [] }],
    ]) {
      assert.equal((await post(invalid)).status, 400);
    }
    assert.equal((await post([], 'LEAVE_CLASS', 'ST001')).status, 403);
    assert.deepEqual(await upcoming(), old);
  });

  it('đổi một ngày, bỏ một ca, lưu lại nhiều lần không mất lớp', async () => {
    const revised = [{ ...morning, scheduleDays: [2] }, { ...afternoon, scheduleDays: [4, 6] }];
    assert.equal((await post(revised)).status, 200);
    assert.deepEqual(await upcoming(), ['SEC_AM2026-10-12', 'SEC_PM2026-10-14', 'SEC_PM2026-10-16']);
    assert.equal((await post([afternoon])).status, 200);
    assert.equal((await post([afternoon])).status, 200);
    assert.deepEqual(await upcoming(), ['SEC_PM2026-10-14']);
    assert.deepEqual((await repo.getClassById(classId))?.studentIds, ['ST001', studentId]);
  });

  it('sửa lớp nhiều ca không đè lịch riêng, giờ học và giáo viên của ca', async () => {
    await repo.createScheduleSlot({
      id: 'TEST_FUTURE_PM', classId, sectionId: 'SEC_PM', teacherId, date: '2099-01-07',
      shiftId: 2, startTime: '14:00', endTime: '16:00', subject, status: 'Đã lên lịch',
    });
    const result = await editClass(authed('http://localhost/api/classes', {
      method: 'PUT',
      body: JSON.stringify({
        classId, name: 'Hình họa chì', teacherId: 'GV002', shiftId: 1,
        scheduleDays: [2], startTime: '09:00', endTime: '11:00',
      }),
    }));
    assert.equal(result.status, 200);
    const pm = await repo.getSectionById('SEC_PM');
    assert.equal(pm?.teacherId, teacherId);
    assert.equal(pm?.startTime, '14:00');
    assert.deepEqual(pm?.scheduleDays, [2, 4, 6]);
    assert.deepEqual(pm?.studentScheduleDays?.[studentId], [4]);
    const slot = await repo.getScheduleSlotById('TEST_FUTURE_PM');
    assert.equal(slot?.status, 'Đã lên lịch');
    assert.equal(slot?.startTime, '14:00');
    assert.equal(slot?.teacherId, teacherId);
  });

  it('rời lớp xoá mọi ca của đúng học viên và giữ nguyên người khác', async () => {
    assert.equal((await post([morning, afternoon])).status, 200);
    assert.equal((await post([], 'LEAVE_CLASS')).status, 200);
    assert.deepEqual(await upcoming(), []);
    assert.deepEqual(await repo.getSectionsByStudentId(studentId), []);
    assert.deepEqual((await repo.getClassById(classId))?.studentIds, ['ST001']);
    assert.deepEqual((await repo.getStudentById(studentId))?.enrolledClassIds, []);
    for (const section of await repo.getClassSections(classId)) {
      assert.deepEqual(section.studentIds, ['ST001']);
    }
  });
});

it('Supabase khôi phục ca cũ nếu bước xoá ghi danh lớp thất bại', async () => {
  const writes: unknown[] = [];
  const client = {
    rpc: () => ({ error: { code: 'PGRST202' } }),
    from(table: string) {
      return {
        delete: () => ({
          eq: () => ({
            in: (_field: string, ids: string[]) => {
              writes.push([table, 'delete', ids]);
              return { error: null };
            },
            eq: () => ({ error: { message: 'write failed' } }),
          }),
        }),
        upsert: (rows: unknown) => {
          writes.push([table, 'upsert', rows]);
          return { error: null };
        },
      };
    },
  };
  const classes = new SupabaseClassRepo(() => client as unknown as SupabaseClient);
  await assert.rejects(classes.saveStudentSchedule({
    classId: 'CLS_MULTI', studentId: 'ST_MULTI', wasEnrolled: true,
    previous: [{ sectionId: 'SEC_AM', scheduleDays: [2] }], desired: [],
  }), /write failed/);
  assert.deepEqual(writes, [
    ['class_section_students', 'delete', ['SEC_AM']],
    ['class_section_students', 'upsert', [{ student_id: 'ST_MULTI', section_id: 'SEC_AM', schedule_days: [2] }]],
  ]);
});
