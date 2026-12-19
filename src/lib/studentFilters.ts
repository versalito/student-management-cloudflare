import { combinations, schoolNames } from './universities';

export interface UniFilterSubject {
  targetUniversity?: string;
  examBlock?: string;
  customUniversity?: string;
}

const filterCodes = new Set(['ALL', 'KHAC', ...schoolNames.keys()]);

// Giữ định dạng HAU_V cũ. ALL_H lọc mọi trường, HAU_V01 lọc đúng tổ hợp.
export function uniFilterToSql(filter: string) {
  const [school, block, ...extra] = filter.split('_');
  if (!filterCodes.has(school) || extra.length || filter === 'ALL') return null;
  const university = school === 'ALL' ? undefined : school;
  if (block === undefined) return { university, blocks: undefined };
  if (!/^[A-Z](?:[0-9]{2})?$/.test(block)) return null;
  const group = block[0];
  const suffixes = combinations[group];
  if (!suffixes || (block.length > 1 && !suffixes.includes(block.slice(1)))) return null;
  const codes = block.length === 1 ? [group, ...suffixes.map(n => group + n)] : [block];
  // Một số hồ sơ cũ lưu V/H trực tiếp thay vì KHOI_V/KHOI_H.
  return { university, blocks: codes.flatMap(code => [code, 'KHOI_' + code]) };
}

export function isUniFilterCode(filter: string) {
  return uniFilterToSql(filter) !== null;
}

export function matchesUniFilter(student: UniFilterSubject, filter: string): boolean {
  const criteria = uniFilterToSql(filter);
  if (!criteria) return true;
  const { university, blocks } = criteria;
  if (blocks && !blocks.includes(student.examBlock || '')) return false;
  if (university === 'KHAC') return student.targetUniversity === 'KHAC' || !!student.customUniversity;
  return !university || student.targetUniversity === university;
}
