import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { repo } from '../src/repositories';
import { POST as createClass } from '../src/app/api/classes/route';
import { POST as createSection } from '../src/app/api/classes/sections/route';
import { POST as bulkGenerate } from '../src/app/api/schedule/bulk-generate/route';
import { ConflictEngine } from '../src/services/ConflictEngine';
import type { ScheduleSlot } from '../src/types/schedule';
import { authed } from './helpers/auth';

const post = (handler: (r: Request) => Promise<Response>, url: string, body: unknown) =>
  handler(authed('http://localhost' + url, { method: 'POST', body: JSON.stringify(body) }));
const classBody = (name: string, sections: unknown[]) => ({
  name, subject: 'Hình họa', teacherId: 'GV001', startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4], sections,
});
const classesNamed = async (name: string) => (await repo.getAllClasses()).filter(c => c.name === name);

describe('Tạo lớp: lỗi giữa chừng, lớp trùng tên và ca trùng giờ cùng giáo viên', () => {
  it('chặn hai ca khác mã cùng giáo viên trùng giờ trước khi ghi lớp', async () => {
    const res = await post(createClass, '/api/classes', classBody('Lớp trùng GV', [
      { teacherId: 'GV001', startTime: '08:00', endTime: '10:00', scheduleDays: [2, 4] },
      { teacherId: 'GV001', startTime: '09:00', endTime: '11:00', scheduleDays: [4] },
    ]));
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /cùng giáo viên GV001/);
    assert.equal((await classesNamed('Lớp trùng GV')).length, 0);
  });

  it('cho phép ca song song của giáo viên khác nhau', async () => {
    const res = await post(createClass, '/api/classes', classBody('Lớp song song', [
      { teacherId: 'GV001', startTime: '08:00', endTime: '10:00', scheduleDays: [2] },
      { teacherId: 'GV002', startTime: '08:00', endTime: '10:00', scheduleDays: [2] },
    ]));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.bulkScheduleResult.summary.conflictCount, 0);
  });

  it('gửi lại cùng tên lớp bị chặn, chỉ tạo khi xác nhận', async () => {
    const first = await (await post(createClass, '/api/classes', classBody('Room Lặp', []))).json();
    const again = await post(createClass, '/api/classes', classBody('room lặp ', []));
    assert.equal(again.status, 409);
    assert.equal((await again.json()).existingClassId, first.class.id);
    assert.equal((await classesNamed('Room Lặp')).length, 1);
    const confirmed = await post(createClass, '/api/classes', { ...classBody('Room Lặp', []), allowDuplicateName: true });
    assert.equal(confirmed.status, 200);
  });

  it('lưu lớp rồi lỗi khi ghi ca: trả mã lớp đã lưu, bấm lại không tạo lớp thứ hai', async t => {
    t.mock.method(repo, 'createClassSections', async () => { throw new Error('mất kết nối'); });
    const res = await post(createClass, '/api/classes', classBody('Lớp lỗi ca', []));
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.ok(data.classId);
    assert.match(data.error, new RegExp(`Đã lưu lớp ${data.classId}`));
    assert.ok(await repo.getClassById(data.classId));
    const retry = await post(createClass, '/api/classes', classBody('Lớp lỗi ca', []));
    assert.equal(retry.status, 409);
    assert.equal((await retry.json()).existingClassId, data.classId);
  });

  it('lưu lớp và ca rồi lỗi khi sinh lịch: cảnh báo kèm mã lớp, sinh lại an toàn', async t => {
    const failing = t.mock.method(repo, 'getMaxScheduleSlotNumber', async () => { throw new Error('quá giới hạn'); });
    const res = await post(createClass, '/api/classes', classBody('Lớp lỗi lịch', []));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.stage, 'schedule');
    assert.match(data.warning, new RegExp(`lớp ${data.classId}`));
    assert.equal((await repo.getClassSections(data.classId)).length, 1);
    failing.mock.restore();

    const today = new Date().toISOString().slice(0, 10);
    const until = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const first = await (await post(bulkGenerate, '/api/schedule/bulk-generate', { classIds: [data.classId], startDate: today, endDate: until })).json();
    const second = await (await post(bulkGenerate, '/api/schedule/bulk-generate', { classIds: [data.classId], startDate: today, endDate: until })).json();
    assert.ok(first.summary.createdCount > 0);
    assert.equal(second.summary.createdCount, 0);
  });

  it('thêm ca cùng giáo viên trùng giờ vào lớp có sẵn bị từ chối', async () => {
    const created = await (await post(createClass, '/api/classes', { ...classBody('Lớp thêm ca', []), autoGenerateSchedule: false, isRecurring: false })).json();
    const res = await post(createSection, '/api/classes/sections', {
      classId: created.class.id, teacherId: 'GV001', startTime: '09:30', endTime: '11:00', scheduleDays: [4],
    });
    assert.equal(res.status, 400);
    const ok = await post(createSection, '/api/classes/sections', {
      classId: created.class.id, teacherId: 'GV002', startTime: '09:30', endTime: '11:00', scheduleDays: [4],
    });
    assert.equal(ok.status, 200);
  });
});

describe('Quy tắc xung đột buổi học', () => {
  const base: ScheduleSlot = {
    id: 'X1', classId: 'C1', sectionId: 'S1', teacherId: 'T1', date: '2031-01-06', shiftId: 1,
    startTime: '08:00', endTime: '10:00', subject: 'Vẽ', status: 'Đã lên lịch',
  };
  const conflicts = (candidate: Partial<ScheduleSlot>) =>
    ConflictEngine.findConflicts({ ...base, ...candidate }, [base]).length;

  it('cùng lớp: khác ca khác giáo viên được song song; khác ca cùng giáo viên là trùng', () => {
    assert.equal(conflicts({ sectionId: 'S2', teacherId: 'T2' }), 0);
    assert.equal(conflicts({ sectionId: 'S2', teacherId: 'T1', startTime: '09:00', endTime: '11:00' }), 1);
    assert.equal(conflicts({ sectionId: undefined, teacherId: 'T2' }), 1, 'buổi cũ chưa gán ca vẫn bị coi là trùng');
  });

  it('lớp khác giữ quy tắc hiện hành: không chặn trùng giáo viên', () => {
    assert.equal(conflicts({ classId: 'C2', sectionId: 'S9' }), 0);
  });
});
