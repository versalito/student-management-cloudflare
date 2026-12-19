import { Field, Select } from '@/components/ui/Field';
import { blockLabel, examCodes, examGroups, isStudyTarget, nextBlock, regions, schoolLabel } from '@/lib/universities';

interface TargetProps {
  university: string;
  block: string;
  onUniversityChange: (code: string) => void;
  onBlockChange: (code: string) => void;
  filter?: boolean;
  required?: boolean;
}

export function StudyTargetFields({
  university, block, onUniversityChange, onBlockChange, filter, required,
}: TargetProps) {
  const code = block.replace(/^KHOI_/, '');
  const group = code.charAt(0);
  const groups = examGroups(university);
  const options = group ? examCodes(university).filter(item => item.startsWith(group)) : [];
  const visibleRegions = filter && block
    ? regions.map(region => ({
        name: region.name,
        codes: region.codes.filter(id => isStudyTarget(id, block)),
      })).filter(region => region.codes.length)
    : regions;
  return (
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(130px,1fr)_minmax(145px,1fr)]">
      <Field label="Trường mục tiêu" required={required} className="col-span-2 min-w-0 lg:col-span-1">
        <Select
          aria-label="Trường mục tiêu"
          title={university && university !== 'ALL' ? schoolLabel(university) : undefined}
          value={university}
          required={required}
          onChange={event => {
            const school = event.target.value;
            onUniversityChange(school);
            onBlockChange(nextBlock(school, block, !!required));
          }}
        >
          {filter && <option value="ALL">Tất cả trường</option>}
          {!filter && !required && <option value="">Chưa chọn</option>}
          {university && university !== 'ALL' && university !== 'KHAC' && !groups.length && (
            <option disabled value={university}>{schoolLabel(university)} (đã lưu)</option>
          )}
          {visibleRegions.map(({ name, codes }) => (
            <optgroup key={name} label={name}>
              {codes.map(id => (
                <option key={id} value={id}>{schoolLabel(id)} · {examGroups(id).join('/')}</option>
              ))}
            </optgroup>
          ))}
          <option value="KHAC">Trường nghệ thuật khác</option>
        </Select>
      </Field>
      <Field label="Khối thi" required={required}>
        <Select
          aria-label="Khối thi"
          value={group}
          required={required}
          onChange={event => onBlockChange(event.target.value ? 'KHOI_' + event.target.value : '')}
        >
          {filter && <option value="">Tất cả khối</option>}
          {!filter && !required && <option value="">Chưa chọn</option>}
          {group && !groups.includes(group) && <option disabled value={group}>{blockLabel(group)} (đã lưu)</option>}
          {groups.map(key => <option key={key} value={key}>{blockLabel(key)}</option>)}
        </Select>
      </Field>
      <Field label="Tổ hợp">
        <Select
          aria-label="Tổ hợp"
          disabled={!group || !options.length}
          value={code.length > 1 ? code : ''}
          onChange={event => onBlockChange('KHOI_' + (event.target.value || group))}
        >
          <option value="">{filter ? 'Tất cả tổ hợp' : 'Chưa chọn'}</option>
          {code.length > 1 && !options.includes(code) && <option disabled value={code}>{code} (đã lưu)</option>}
          {options.map(item => <option key={item} value={item}>{item}</option>)}
        </Select>
      </Field>
    </div>
  );
}
