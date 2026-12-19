import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { matchesUniFilter, uniFilterToSql } from '../src/lib/studentFilters';
import { combinations, universities, schoolNames, schoolLabel } from '../src/lib/universities';
import { SupabaseStudentRepo } from '../src/repositories/supabase/SupabaseStudentRepo';

test('Mọi trường đều lọc được theo khối và từng tổ hợp', () => {
  const codes = Object.values(universities).flatMap(group => Object.keys(group));
  assert.equal(codes.length, schoolNames.size);
  for (const school of codes) {
    assert.ok(schoolLabel(school).includes(school));
    for (const [group, suffixes] of Object.entries(combinations)) {
      for (const suffix of suffixes) {
        const student = { targetUniversity: school, examBlock: 'KHOI_' + group + suffix };
        assert.ok(matchesUniFilter(student, school));
        assert.ok(matchesUniFilter(student, school + '_' + group));
        assert.ok(matchesUniFilter(student, school + '_' + group + suffix));
        assert.ok(matchesUniFilter(student, 'ALL_' + group));
      }
    }
  }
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
