import assert from 'node:assert/strict';
import test from 'node:test';
import { GET as history } from '@/app/api/student/history/route';
import { GET as overview } from '@/app/api/student/overview/route';
import { GET as live } from '@/app/api/live/route';
import { repo } from '@/repositories';
import { refreshMessages } from '@/services/LiveUpdates';
import { authed, authedAsStudent } from './helpers/auth';

const base = 'http://localhost/api/';
const student = authedAsStudent('ST001');

test('tổng quan và lịch sử chỉ trả dữ liệu cá nhân, tách trang và giữ đúng tổng', async () => {
  const before = await repo.getAttendanceSummary('ST001');
  await repo.saveAttendanceBatch(Array.from({ length: 27 }, (_, i) => ({
    id: 'sample-' + i, date: '2026-09-01', classId: 'TEST', scheduleSlotId: 'SLOT-' + i,
    studentId: 'ST001', updatedAt: '2026-09-01T10:00:00Z', updatedBy: 'ADMIN001',
    status: i < 24 ? 'Có mặt' as const : 'Đi muộn' as const,
  })));
  const dashboard = await overview(student(base + 'student/overview?studentId=ST002'));
  const body = await dashboard.json();
  assert.equal(dashboard.status, 200);
  assert.equal(body.totals.total, before.total + 27);
  assert.equal(body.totals.late, before.late + 3);
  assert.equal(body.records, undefined);
  assert.match(dashboard.headers.get('Cache-Control') || '', /no-store/);
  const seen = new Set<string>();
  for (let page = 1; page <= Math.ceil(body.totals.total / 25); page++) {
    const response = await history(student(base + 'student/history?studentId=ST002&page=' + page));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.pageSize, 25);
    assert.deepEqual(data.totals, body.totals);
    const saved = data.records.filter((r: { status: string }) => r.status !== 'Chưa điểm danh');
    assert.ok(saved.length <= 25);
    for (const row of saved) {
      assert.equal(row.studentId, undefined);
      assert.equal(seen.has(row.id), false);
      seen.add(row.id);
    }
  }
  assert.equal(seen.size, body.totals.total);
  assert.equal((await history(student(base + 'student/history?page=0'))).status, 400);
  assert.equal((await overview(authed(base + 'student/overview'))).status, 403);
});

test('thông báo chỉ phát tín hiệu rỗng một lần cho từng nhóm', async () => {
  const messages = await refreshMessages(['ST001', 'ST001', 'ST002'], 'attendance');
  assert.equal(messages.length, 3);
  assert.equal(new Set(messages.map(m => m.topic)).size, 3);
  for (const message of messages) {
    assert.deepEqual(message.payload, {});
    assert.equal(message.event, 'attendance');
    assert.doesNotMatch(message.topic, /ST001|ST002/);
  }
  const url = base + 'live';
  assert.equal((await live(new Request(url))).status, 401);
  const config = await live(student(url));
  assert.equal(await config.json(), null);
  assert.match(config.headers.get('Cache-Control') || '', /no-store/);
});
