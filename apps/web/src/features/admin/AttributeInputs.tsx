import type { AttributeSchema, AttributeValues } from '@wb/shared';
import { Input } from '@/components/ui/input';
import { Checkbox, Field, Select } from '@/components/ui/form';

/** The resource form generated from a type's attribute fields. Empty values are left out. */
export function AttributeInputs({
  schema,
  values,
  onChange,
}: {
  schema: AttributeSchema;
  values: AttributeValues;
  onChange: (v: AttributeValues) => void;
}) {
  const set = (key: string, value: AttributeValues[string] | undefined) => {
    const next = { ...values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    onChange(next);
  };

  return (
    <div className="grid grid-cols-2 gap-3">
      {schema.map((f) => {
        const id = `attr-${f.key}`;
        const label = f.required ? `${f.label} *` : f.label;
        const v = values[f.key];
        if (f.type === 'boolean') {
          return (
            <Checkbox
              key={f.key}
              label={f.label}
              checked={v === true}
              onChange={(e) => set(f.key, e.target.checked || undefined)}
            />
          );
        }
        if (f.type === 'select') {
          return (
            <Field key={f.key} label={label} htmlFor={id}>
              <Select
                id={id}
                value={typeof v === 'string' ? v : ''}
                onChange={(e) => set(f.key, e.target.value || undefined)}
              >
                <option value="">—</option>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            </Field>
          );
        }
        return (
          <Field key={f.key} label={label} htmlFor={id}>
            <Input
              id={id}
              type={f.type === 'number' ? 'number' : 'text'}
              value={v === undefined ? '' : String(v)}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') return set(f.key, undefined);
                // A half-typed number stays as text; the server reports it if it is saved that way.
                set(f.key, f.type === 'number' && Number.isFinite(Number(raw)) ? Number(raw) : raw);
              }}
            />
          </Field>
        );
      })}
    </div>
  );
}
