import { examCodes, regions } from './universities';

export interface UniFilterSubject {
  targetUniversity?: string;
  examBlock?: string;
  customUniversity?: string;
}

const filterCodes = new Set(['ALL', 'KHAC', ...regions.flatMap(region => region.codes)]);

// Giữ định dạng HAU_V cũ. ALL_H lọc mọi trường, HAU_V01 lọc đúng tổ hợp.
export function uniFilterToSql(filter: string) {
  const [school, block, ...extra] = filter.split('_');
  if (!filterCodes.has(school) || extra.length || filter === 'ALL') return null;
  const university = school === 'ALL' ? undefined : school;
  if (block === undefined) return { university, blocks: undefined };
  if (!/^[VH](?:[0-9]{2})?$/.test(block)) return null;
  // Lọc theo khối bao gồm cả tổ hợp cũ đã ngừng tuyển.
  const codes = block.length === 1
    ? [block, ...Array.from({ length: 14 }, (_, i) => block + String(i).padStart(2, '0'))]
    : [block];
  if (block.length > 1 && !examCodes('ALL').includes(block)) return null;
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
