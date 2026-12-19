import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { matchesUniFilter, uniFilterToSql } from '../src/lib/studentFilters';
import { examCodes, examGroups, isStudyTarget, nextBlock, regions, schoolLabel } from '../src/lib/universities';
import { SupabaseStudentRepo } from '../src/repositories/supabase/SupabaseStudentRepo';

test('Chỉ liệt kê trường có tổ hợp năng khiếu V/H, lọc được theo trường, khối và tổ hợp', () => {
  const schools = regions.flatMap(region => region.codes);
  assert.equal(new Set(schools).size, schools.length);
  for (const school of schools) {
    assert.notEqual(schoolLabel(school), school);
    assert.ok(examCodes(school).length);
    for (const code of examCodes(school)) {
      assert.match(code, /^[VH]\d{2}$/);
      const student = { targetUniversity: school, examBlock: 'KHOI_' + code };
      assert.ok(isStudyTarget(school, student.examBlock));
      assert.ok(matchesUniFilter(student, school));
      assert.ok(matchesUniFilter(student, school + '_' + code[0]));
      assert.ok(matchesUniFilter(student, school + '_' + code));
      assert.ok(matchesUniFilter(student, 'ALL_' + code[0]));
    }
  }
});

test('Đổi trường loại bỏ tổ hợp không phù hợp và giữ khối hợp lệ', () => {
  assert.deepEqual(examGroups('ALL'), ['V', 'H']);
  assert.deepEqual(examGroups('MTCN'), ['H']);
  assert.deepEqual(examGroups('CTU'), ['V']);
  assert.deepEqual(examCodes('HAU'), ['V00', 'V01', 'V02', 'H00', 'H02']);
  assert.equal(nextBlock('MTCN', 'KHOI_V01', true), 'KHOI_H');
  assert.equal(nextBlock('MTCN', 'KHOI_H01', false), 'KHOI_H');
  assert.equal(nextBlock('HAU', 'KHOI_V01', false), 'KHOI_V01');
  assert.equal(nextBlock('MTCN', 'KHOI_V', false), '');
  assert.equal(isStudyTarget('HAU', 'KHOI_A00'), false);
  assert.equal(isStudyTarget('NUAE', 'KHOI_V00'), false);
  assert.equal(isStudyTarget('HUST', 'KHOI_V'), false);
  assert.equal(isStudyTarget('KHAC', 'KHOI_H'), true);
  assert.equal(uniFilterToSql('ALL_D01'), null);
});

test('Giữ bộ lọc cũ, tách tổ hợp, trường khác và mã không hợp lệ', () => {
  const student = { targetUniversity: 'HAU', examBlock: 'KHOI_V' };
  assert.ok(matchesUniFilter(student, 'HAU_V'));
  assert.ok(!matchesUniFilter(student, 'HAU_V00'));
  assert.ok(!matchesUniFilter(student, 'ALL_H'));
  assert.ok(!matchesUniFilter(student, 'HUCE_V'));
  assert.ok(matchesUniFilter({ customUniversity: 'Trường tự nhập', examBlock: 'H' }, 'KHAC_H'));
  assert.ok(!matchesUniFilter({ targetUniversity: 'KHAC', examBlock: 'KHOI_H01' }, 'KHAC_H00'));
  assert.ok(!matchesUniFilter({ targetUniversity: 'VNU-SIS', examBlock: 'KHOI_H01' }, 'VNU-SIS_H02'));
  assert.equal(uniFilterToSql('HAU_V00_extra'), null);
  assert.equal(uniFilterToSql('UNKNOWN_H'), null);
});

test('Supabase áp dụng lọc khối độc lập, trường khác và tổ hợp trước phân trang', async () => {
  const queries: URLSearchParams[] = [];
  const client = createClient('https://example.invalid', 'test', {
    global: {
      fetch: async input => {
        queries.push(new URL(input.toString()).searchParams);
        return Response.json([], { headers: { 'content-range': '*/0' } });
      },
    },
  });
  const repo = new SupabaseStudentRepo(() => client);
  for (const uni of ['ALL_H', 'KHAC_V', 'TDTU_H01']) {
    await repo.getStudentsPage({ uni, limit: 10, page: 2 });
  }
  assert.equal(queries[0].has('target_university'), false);
  assert.match(queries[0].get('exam_block')!, /KHOI_H00/);
  assert.match(queries[1].get('or')!, /target_university.eq.KHAC/);
  assert.match(queries[1].get('exam_block')!, /KHOI_V01/);
  assert.equal(queries[2].get('target_university'), 'eq.TDTU');
  assert.equal(queries[2].get('exam_block'), 'in.(H01,KHOI_H01)');
  assert.equal(queries[2].get('offset'), '10');
});
