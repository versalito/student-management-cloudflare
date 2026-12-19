import { Field, Select } from '@/components/ui/Field';
import { blockLabel, combinations, schoolLabel, schoolNames, universities } from '@/lib/universities';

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
  const suffixes = combinations[group] || [];
  const known = code.length === 1 || suffixes.includes(code.slice(1));
  return (
    <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(130px,1fr)_minmax(145px,1fr)]">
      <Field label="Trường mục tiêu" required={required} className="col-span-2 min-w-0 lg:col-span-1">
        <Select
          aria-label="Trường mục tiêu"
          title={university && university !== 'ALL' ? schoolLabel(university) : undefined}
          value={university}
          required={required}
          onChange={event => onUniversityChange(event.target.value)}
        >
          {filter && <option value="ALL">Tất cả trường</option>}
          {!filter && !required && <option value="">Chưa chọn</option>}
          {university && university !== 'ALL' && university !== 'KHAC' && !schoolNames.has(university) && (
            <option value={university}>{university}</option>
          )}
          {Object.entries(universities).map(([region, schools]) => (
            <optgroup key={region} label={region}>
              {Object.keys(schools).map(id => <option key={id} value={id}>{schoolLabel(id)}</option>)}
            </optgroup>
          ))}
          <option value="KHAC">Trường khác</option>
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
          {group && !suffixes.length && <option value={group}>{group}</option>}
          {Object.keys(combinations).map(key => <option key={key} value={key}>{blockLabel(key)}</option>)}
        </Select>
      </Field>
      <Field label="Tổ hợp">
        <Select
          aria-label="Tổ hợp"
          disabled={!suffixes.length}
          value={code.length > 1 ? code : ''}
          onChange={event => onBlockChange('KHOI_' + (event.target.value || group))}
        >
          <option value="">{filter ? 'Tất cả tổ hợp' : 'Chưa chọn'}</option>
          {code && !known && <option value={code}>{code}</option>}
          {suffixes.map(n => <option key={n} value={group + n}>{group + n}</option>)}
        </Select>
      </Field>
    </div>
  );
}
