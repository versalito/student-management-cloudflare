import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { GET as getCatalog } from '../src/app/api/student/classes/route';
import { POST as enroll } from '../src/app/api/classes/enroll/route';
import { POST as createStudent } from '../src/app/api/students/route';
import type { ClassCatalog } from '../src/app/api/student/classes/catalog';
import { enrollmentPayload, savedChoices, weekItems } from '../src/utils/enrollmentPlan';
import { authed } from './helpers/auth';

/**
 * Lớp "Room 1 – Học Chì" có 3 ca của 3 giáo viên, hai ca cùng giờ. Popup phân
 * lớp trước đây chỉ liệt kê lớp và tự ghi vào `sections[0]`.
 */
const classId = 'CLS_ROOM1';
const otherClassId = 'CLS_ROOM2';
const studentId = 'ST_ASSIGN';

const post = (body: Record<string, unknown>) =>
  enroll(authed('http://localhost/api/classes/enroll', { method: 'POST', body: JSON.stringify(body) }));
const catalogOf = async (id: string) => {
  const res = await getCatalog(authed('http://localhost/api/student/classes?studentId=' + id));
  assert.equal(res.status, 200);
  return res.json() as Promise<ClassCatalog>;
};
const newStudent = (body: Record<string, unknown>) =>
  createStudent(authed('http://localhost/api/students', {
    method: 'POST',
    body: JSON.stringify({ targetUniversity: 'HAU', examBlock: 'KHOI_V', ...body }),
  }));

describe('Phân lớp học viên theo ca và giáo viên', () => {
  before(async () => {
    await repo.createUser({ id: studentId, name: 'Học viên', username: 'st_assign', role: 'STUDENT', isActive: true, passwordHash: '' });
    await repo.createStudent({ id: studentId, name: 'Học viên', phone: '0911111111', enrolledClassIds: [], createdAt: new Date().toISOString(), status: 'Đang học' });
    await repo.createClass({ id: classId, name: 'Room 1 – Học Chì', subject: 'Hình họa', teacherId: 'GV001', studentIds: [], tuitionFee: 0, scheduleDays: [2, 4, 6], startTime: '08:00', endTime: '10:00', status: 'Đang mở' });
    await repo.createClass({ id: otherClassId, name: 'Room 2 – Màu', subject: 'Màu', teacherId: 'GV004', studentIds: [], tuitionFee: 0, scheduleDays: [2], startTime: '08:30', endTime: '09:30', status: 'Đang mở' });
    const sections = [
      { id: 'SEC_R1_A', teacherId: 'GV001', startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4, 6], shiftId: 1 },
      { id: 'SEC_R1_B', teacherId: 'GV002', startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4, 6], shiftId: 1 },
      { id: 'SEC_R1_C', teacherId: 'GV003', startTime: '14:00', endTime: '16:00', scheduleDays: [3, 5], shiftId: 3 },
    ];
    for (const sec of sections) {
      await repo.createClassSection({ ...sec, classId, name: 'Ca ' + sec.id, isActive: true, studentIds: [] });
    }
    await repo.createClassSection({ id: 'SEC_R2', classId: otherClassId, name: 'Ca màu', teacherId: 'GV004', startTime: '08:30', endTime: '09:30', scheduleDays: [2], isActive: true, studentIds: [] });
  });

  it('danh mục quản trị trả đủ ca thật, giáo viên, sĩ số và không lộ mã học viên khác', async () => {
    const data = await catalogOf(studentId);
    const room = data.sectionsMap[classId];
    assert.deepEqual(room.map(s => s.id).sort(), ['SEC_R1_A', 'SEC_R1_B', 'SEC_R1_C']);
    assert.deepEqual(room.map(s => s.teacherId).sort(), ['GV001', 'GV002', 'GV003']);
    assert.ok(room.every(s => s.studentCount === 0 && s.isMine === false));
    assert.ok(data.teacherNames.GV002, 'phải có tên giáo viên của ca B');
    assert.doesNotMatch(JSON.stringify(data), /studentIds|studentScheduleDays|tuitionFee|hourlyRate|ratePerSession/);
  });

  it('không tự chọn ca đầu khi lớp có nhiều ca', async () => {
    const res = await post({ classId, studentId, action: 'ENROLL' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /nhiều ca/);
    assert.deepEqual(await repo.getSectionsByStudentId(studentId), []);
  });

  it('gán Thứ 2 ca giáo viên B, Thứ 5 ca giáo viên C và nạp lại đúng lựa chọn', async () => {
    const res = await post({ classId, studentId, action: 'SET_SCHEDULE', sections: [
      { sectionId: 'SEC_R1_B', scheduleDays: [2] }, { sectionId: 'SEC_R1_C', scheduleDays: [5] },
    ] });
    assert.equal(res.status, 200);
    const data = await catalogOf(studentId);
    const byId = Object.fromEntries(data.sectionsMap[classId].map(s => [s.id, s]));
    assert.equal(byId.SEC_R1_A.isMine, false);
    assert.deepEqual(byId.SEC_R1_B.myScheduleDays, [2]);
    assert.deepEqual(byId.SEC_R1_C.myScheduleDays, [5]);
    assert.equal(byId.SEC_R1_B.studentCount, 1);
    const cls = data.classes.find(c => c.id === classId)!;
    const saved = savedChoices(cls, data.sectionsMap[classId], true);
    assert.deepEqual(saved, { 2: 'SEC_R1_B', 4: '', 5: 'SEC_R1_C', 6: '', 3: '' });
    // Lưu lại đúng lựa chọn cũ không đổi gì.
    assert.deepEqual(enrollmentPayload(cls, data.sectionsMap[classId], saved), {
      action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_B', scheduleDays: [2] }, { sectionId: 'SEC_R1_C', scheduleDays: [5] }],
    });
  });

  it('chặn trùng giờ với lớp khác và cảnh báo trên lịch tuần xem trước', async () => {
    const res = await post({ classId: otherClassId, studentId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R2', scheduleDays: [2] }] });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /Room 1/);
    const data = await catalogOf(studentId);
    const items = weekItems(data, { [otherClassId]: { 2: 'SEC_R2' } });
    const monday = items.filter(item => item.day === 2);
    assert.equal(monday.length, 2);
    assert.ok(monday.every(item => item.conflictWith), 'cả hai ca Thứ 2 phải được đánh dấu trùng giờ');
    assert.equal(monday.find(item => item.classId === otherClassId)?.pending, true);
  });

  it('rời riêng một ca giữ ca còn lại; rời lớp xoá mọi ca của học viên', async () => {
    assert.equal((await post({ classId, studentId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_C', scheduleDays: [5] }] })).status, 200);
    let mine = await repo.getSectionsByStudentId(studentId);
    assert.deepEqual(mine.map(s => s.id), ['SEC_R1_C']);
    assert.equal((await post({ classId, studentId, action: 'LEAVE_CLASS' })).status, 200);
    mine = await repo.getSectionsByStudentId(studentId);
    assert.deepEqual(mine, []);
    assert.ok(!(await repo.getClassById(classId))?.studentIds.includes(studentId));
  });

  it('tạo học viên kèm ca: kiểm tra trước khi tạo tài khoản', async () => {
    const before = (await repo.getAllStudents()).length;
    for (const body of [
      { name: 'Lỗi 1', enrolledClassIds: [classId] },
      { name: 'Lỗi 2', enrollments: [{ classId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R2', scheduleDays: [2] }] }] },
      { name: 'Lỗi 3', enrollments: [
        { classId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_A', scheduleDays: [2] }] },
        { classId: otherClassId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R2', scheduleDays: [2] }] },
      ] },
    ]) {
      const res = await newStudent(body);
      assert.ok(res.status === 400 || res.status === 409, body.name + ' phải bị từ chối, nhận ' + res.status);
    }
    assert.equal((await repo.getAllStudents()).length, before, 'không được để lại tài khoản khi dữ liệu ca sai');
  });

  it('tạo học viên mới vào đúng ca và chặn tạo trùng khi gửi lại form', async () => {
    const body = {
      name: 'Nguyễn Văn Ca', phone: '0987000111',
      enrollments: [{ classId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_B', scheduleDays: [4, 6] }] }],
    };
    const res = await newStudent(body);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.enrollmentErrors, []);
    const mine = await repo.getSectionsByStudentId(data.student.id);
    assert.deepEqual(mine.map(s => [s.id, s.studentScheduleDays?.[data.student.id]]), [['SEC_R1_B', [4, 6]]]);

    const count = (await repo.getAllStudents()).length;
    const retry = await newStudent(body);
    assert.equal(retry.status, 409);
    assert.equal((await retry.json()).existingStudentId, data.student.id);
    assert.equal((await repo.getAllStudents()).length, count);
  });

  it('tạo tài khoản xong nhưng gán ca lỗi: báo lỗi, giữ tài khoản và gán lại được', async t => {
    const save = t.mock.method(repo, 'saveStudentSchedule', async () => { throw new Error('mất kết nối'); });
    const res = await newStudent({
      name: 'Trần Thị Lỗi', phone: '0987000222',
      enrollments: [{ classId, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_A', scheduleDays: [2] }] }],
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.enrollmentErrors, [{ classId, error: 'mất kết nối' }]);
    assert.deepEqual(data.student.enrolledClassIds, []);
    assert.ok(await repo.getStudentById(data.student.id));
    save.mock.restore();

    const retry = await post({ classId, studentId: data.student.id, action: 'SET_SCHEDULE', sections: [{ sectionId: 'SEC_R1_A', scheduleDays: [2] }] });
    assert.equal(retry.status, 200);
    assert.deepEqual((await repo.getSectionsByStudentId(data.student.id)).map(s => s.id), ['SEC_R1_A']);
  });

  it('lớp cũ chưa tách ca vẫn ghi danh được bằng ca mặc định', async () => {
    const legacyId = 'CLS_LEGACY_ASSIGN';
    await repo.createClass({ id: legacyId, name: 'Lớp cũ', subject: 'Vẽ', teacherId: 'GV001', studentIds: [], tuitionFee: 0, scheduleDays: [7], startTime: '18:00', endTime: '20:00', status: 'Đang mở' });
    const data = await catalogOf(studentId);
    const cls = data.classes.find(c => c.id === legacyId)!;
    const payload = enrollmentPayload(cls, [], { 7: 'default' });
    assert.deepEqual(payload, { action: 'ENROLL', scheduleDays: [7] });
    assert.equal((await post({ classId: legacyId, studentId, ...payload })).status, 200);
    assert.deepEqual((await repo.getSectionsByStudentId(studentId)).map(s => s.classId), [legacyId]);
  });
});
