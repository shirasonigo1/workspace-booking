import type { AttributeField } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox, Select } from '@/components/ui/form';

/** Field editor for a resource type's attributes (UX_DESIGN §4.6). Options are typed comma-separated. */
export interface DraftField {
  key: string;
  label: string;
  type: AttributeField['type'];
  required: boolean;
  optionsText: string;
}

export const toDraft = (f: AttributeField): DraftField => ({
  key: f.key,
  label: f.label,
  type: f.type,
  required: f.required,
  optionsText: (f.options ?? []).join(', '),
});

/** The server validates the result; this only shapes it. */
export const fromDraft = (d: DraftField): AttributeField => ({
  key: d.key.trim(),
  label: d.label.trim(),
  type: d.type,
  required: d.required,
  ...(d.type === 'select' && {
    options: d.optionsText
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  }),
});

const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 40);

export function AttributeBuilder({
  fields,
  onChange,
  lockedKeys = [],
}: {
  fields: DraftField[];
  onChange: (f: DraftField[]) => void;
  /** Keys of saved fields: their key can't be renamed (existing resources use it). */
  lockedKeys?: string[];
}) {
  const set = (i: number, patch: Partial<DraftField>) =>
    onChange(fields.map((f, n) => (n === i ? { ...f, ...patch } : f)));

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Attribute fields</legend>
      {fields.length === 0 && <p className="text-sm text-muted-foreground">No fields yet.</p>}
      {fields.map((f, i) => {
        const locked = lockedKeys.includes(f.key);
        return (
          <div key={i} className="grid grid-cols-12 items-center gap-2">
            <Input
              aria-label={`Field ${i + 1} label`}
              className="col-span-3"
              placeholder="Label"
              value={f.label}
              onChange={(e) =>
                set(i, {
                  label: e.target.value,
                  ...(!locked &&
                    (f.key === '' || f.key === slug(f.label)) && { key: slug(e.target.value) }),
                })
              }
            />
            <Input
              aria-label={`Field ${i + 1} key`}
              className="col-span-2 font-mono"
              placeholder="key"
              value={f.key}
              disabled={locked}
              title={locked ? 'Saved keys cannot be renamed' : undefined}
              onChange={(e) => set(i, { key: e.target.value })}
            />
            <Select
              aria-label={`Field ${i + 1} type`}
              className="col-span-2"
              value={f.type}
              onChange={(e) => set(i, { type: e.target.value as DraftField['type'] })}
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="boolean">Yes / no</option>
              <option value="select">Choice</option>
            </Select>
            <Input
              aria-label={`Field ${i + 1} options`}
              className="col-span-3"
              placeholder={f.type === 'select' ? 'Options, comma separated' : '—'}
              disabled={f.type !== 'select'}
              value={f.type === 'select' ? f.optionsText : ''}
              onChange={(e) => set(i, { optionsText: e.target.value })}
            />
            <Checkbox
              className="col-span-1"
              label="Req."
              checked={f.required}
              onChange={(e) => set(i, { required: e.target.checked })}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="col-span-1"
              aria-label={`Remove field ${i + 1}`}
              onClick={() => onChange(fields.filter((_, n) => n !== i))}
            >
              ✕
            </Button>
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          onChange([
            ...fields,
            { key: '', label: '', type: 'text', required: false, optionsText: '' },
          ])
        }
      >
        Add field
      </Button>
    </fieldset>
  );
}
