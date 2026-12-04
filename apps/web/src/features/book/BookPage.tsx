import { useState } from 'react';
import type { CatalogResourceType } from '@wb/shared';
import { Input } from '@/components/ui/input';
import { Field, FormError, Select } from '@/components/ui/form';
import { Empty, PageHeader } from '@/components/ui/layout';
import {
  type CatalogFilter,
  useCatalogLocations,
  useCatalogResources,
  useCatalogTypes,
} from './queries';
import { ResourceCard } from './ResourceCard';

function AttributeFilters({
  type,
  values,
  onChange,
}: {
  type: CatalogResourceType;
  values: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) {
  return (
    <>
      {type.attributeSchema.map((f) => {
        const id = `f-attr-${f.key}`;
        const set = (v: string) => onChange({ ...values, [f.key]: v });
        if (f.type === 'boolean' || f.type === 'select') {
          const options =
            f.type === 'boolean'
              ? [
                  ['true', 'Yes'],
                  ['false', 'No'],
                ]
              : (f.options ?? []).map((o) => [o, o]);
          return (
            <Field key={f.key} label={f.label} htmlFor={id}>
              <Select id={id} value={values[f.key] ?? ''} onChange={(e) => set(e.target.value)}>
                <option value="">Any</option>
                {options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          );
        }
        return (
          <Field key={f.key} label={f.label} htmlFor={id}>
            <Input
              id={id}
              type={f.type === 'number' ? 'number' : 'text'}
              value={values[f.key] ?? ''}
              onChange={(e) => set(e.target.value)}
            />
          </Field>
        );
      })}
    </>
  );
}

export function BookPage() {
  const types = useCatalogTypes();
  const locations = useCatalogLocations();
  const [filter, setFilter] = useState<CatalogFilter>({});
  const resources = useCatalogResources(filter);
  const type = types.data?.items.find((t) => t.id === filter.typeId);
  const schemaOf = (typeId: string) =>
    types.data?.items.find((t) => t.id === typeId)?.attributeSchema;
  const nothingBookable = types.data?.items.length === 0;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Book" />
      {nothingBookable ? (
        <Empty>
          There's nothing you can book yet. Ask your admin to give one of your groups access.
        </Empty>
      ) : (
        <>
          <form
            role="search"
            className="mb-6 grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={(e) => e.preventDefault()}
          >
            <Field label="Type" htmlFor="f-type">
              <Select
                id="f-type"
                value={filter.typeId ?? ''}
                onChange={(e) =>
                  setFilter({ ...filter, typeId: e.target.value || undefined, attr: {} })
                }
              >
                <option value="">All types</option>
                {types.data?.items.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Location" htmlFor="f-loc">
              <Select
                id="f-loc"
                value={filter.locationId ?? ''}
                onChange={(e) => setFilter({ ...filter, locationId: e.target.value || undefined })}
              >
                <option value="">All locations</option>
                {locations.data?.items.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="At least (people)" htmlFor="f-cap">
              <Input
                id="f-cap"
                type="number"
                min={1}
                value={filter.minCapacity ?? ''}
                onChange={(e) => setFilter({ ...filter, minCapacity: e.target.value })}
              />
            </Field>
            <Field label="Search" htmlFor="f-q">
              <Input
                id="f-q"
                type="search"
                placeholder="Name or description"
                value={filter.q ?? ''}
                onChange={(e) => setFilter({ ...filter, q: e.target.value })}
              />
            </Field>
            {type && (
              <AttributeFilters
                type={type}
                values={filter.attr ?? {}}
                onChange={(attr) => setFilter({ ...filter, attr })}
              />
            )}
          </form>
          <FormError error={resources.error ?? types.error} />
          {resources.data && resources.data.items.length === 0 && (
            <Empty>Nothing matches these filters. Try removing one.</Empty>
          )}
          <div
            aria-busy={resources.isFetching}
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {resources.data?.items.map((r) => (
              <ResourceCard key={r.id} resource={r} schema={schemaOf(r.type.id)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
