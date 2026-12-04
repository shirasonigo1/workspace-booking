import { useState } from 'react';
import type {
  AdminResource,
  AttributeValues,
  BookingMode,
  Location,
  PriceModel,
  ResourceType,
} from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError, Select, Textarea } from '@/components/ui/form';
import {
  Badge,
  Card,
  ConfirmButton,
  Empty,
  PageHeader,
  Table,
  Td,
  Th,
} from '@/components/ui/layout';
import { useMeData } from '@/features/auth/useMe';
import { formatMoney, minorFactor, parseMajorToMinor } from '@/lib/money';
import { AttributeBuilder, type DraftField, fromDraft, toDraft } from './AttributeBuilder';
import { AttributeInputs } from './AttributeInputs';
import {
  useCreateLocation,
  useCreateResource,
  useCreateType,
  useLocations,
  useResources,
  useTypes,
  useUpdateLocation,
  useUpdateResource,
  useUpdateType,
} from './queries';

export const MODE_HELP: Record<BookingMode, string> = {
  exclusive: 'One booking per time slot (rooms, cars)',
  pooled: 'Several identical units; bookings share the pool (laptops)',
  order: 'No time-slot clash; ordered for a time (catering)',
};
const PRICE_LABEL: Record<PriceModel, string> = {
  free: 'Free',
  per_booking: 'Per booking',
  per_hour: 'Per hour',
  per_unit: 'Per unit / person',
};

export function ResourcesPage() {
  return (
    <div className="space-y-10">
      <LocationsSection />
      <TypesSection />
      <ResourcesSection />
    </div>
  );
}

// ------------------------------------------------------------ locations
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ZONES: string[] =
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [browserZone];

function TimeZoneSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const zones = ZONES.includes(value) ? ZONES : [value, ...ZONES];
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {zones.map((z) => (
        <option key={z} value={z}>
          {z}
        </option>
      ))}
    </Select>
  );
}

function LocationForm({ initial, onDone }: { initial?: Location; onDone: () => void }) {
  const create = useCreateLocation();
  const update = useUpdateLocation();
  const m = initial ? update : create;
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    address: initial?.address ?? '',
    timezone: initial?.timezone ?? browserZone,
  });
  const key = initial?.id ?? 'new';
  return (
    <Card className="space-y-3">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name" htmlFor={`loc-name-${key}`}>
          <Input
            id={`loc-name-${key}`}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <Field label="Address" htmlFor={`loc-addr-${key}`}>
          <Input
            id={`loc-addr-${key}`}
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
          />
        </Field>
        <Field label="Time zone" htmlFor={`loc-tz-${key}`}>
          <TimeZoneSelect
            id={`loc-tz-${key}`}
            value={form.timezone}
            onChange={(timezone) => setForm({ ...form, timezone })}
          />
        </Field>
      </div>
      <FormError error={m.error} />
      <div className="flex gap-2">
        <Button
          disabled={m.isPending}
          onClick={() =>
            initial
              ? update.mutate({ id: initial.id, body: form }, { onSuccess: onDone })
              : create.mutate(form, { onSuccess: onDone })
          }
        >
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

function LocationsSection() {
  const locations = useLocations();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section>
      <PageHeader
        title="Locations"
        actions={
          editing !== 'new' && <Button onClick={() => setEditing('new')}>Add location</Button>
        }
      />
      {editing === 'new' && <LocationForm onDone={() => setEditing(null)} />}
      <FormError error={locations.error} />
      {locations.data?.items.length === 0 && editing !== 'new' && <Empty>No locations yet.</Empty>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {locations.data?.items.map((l) =>
          editing === l.id ? (
            <div key={l.id} className="md:col-span-2">
              <LocationForm initial={l} onDone={() => setEditing(null)} />
            </div>
          ) : (
            <Card key={l.id} className="flex items-start justify-between">
              <div>
                <h3 className="font-medium">{l.name}</h3>
                <p className="text-sm text-muted-foreground">
                  {[l.address, l.timezone].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEditing(l.id)}>
                Edit
              </Button>
            </Card>
          ),
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- types
function TypeForm({ initial, onDone }: { initial?: ResourceType; onDone: () => void }) {
  const create = useCreateType();
  const update = useUpdateType();
  const m = initial ? update : create;
  const [key, setKey] = useState(initial?.key ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [mode, setMode] = useState<BookingMode>(initial?.bookingMode ?? 'exclusive');
  const [fields, setFields] = useState<DraftField[]>((initial?.attributeSchema ?? []).map(toDraft));
  const modeLocked = (initial?.resourceCount ?? 0) > 0;
  const id = initial?.id ?? 'new';

  const save = () => {
    const attributeSchema = fields.map(fromDraft);
    if (initial) {
      update.mutate(
        {
          id: initial.id,
          body: { name, attributeSchema, ...(!modeLocked && { bookingMode: mode }) },
        },
        { onSuccess: onDone },
      );
    } else {
      create.mutate({ key, name, bookingMode: mode, attributeSchema }, { onSuccess: onDone });
    }
  };

  return (
    <Card className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name" htmlFor={`t-name-${id}`}>
          <Input id={`t-name-${id}`} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label="Key"
          htmlFor={`t-key-${id}`}
          hint={initial ? 'Keys cannot change.' : 'e.g. meeting_room'}
        >
          <Input
            id={`t-key-${id}`}
            className="font-mono"
            value={key}
            disabled={Boolean(initial)}
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
        <Field
          label="Booking mode"
          htmlFor={`t-mode-${id}`}
          hint={modeLocked ? 'Fixed: this type already has resources.' : MODE_HELP[mode]}
        >
          <Select
            id={`t-mode-${id}`}
            value={mode}
            disabled={modeLocked}
            onChange={(e) => setMode(e.target.value as BookingMode)}
          >
            <option value="exclusive">Exclusive</option>
            <option value="pooled">Pooled</option>
            <option value="order">Order</option>
          </Select>
        </Field>
      </div>
      <AttributeBuilder
        fields={fields}
        onChange={setFields}
        lockedKeys={initial?.attributeSchema.map((f) => f.key)}
      />
      <FormError error={m.error} />
      <div className="flex gap-2">
        <Button disabled={m.isPending} onClick={save}>
          Save type
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

function TypesSection() {
  const types = useTypes();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section>
      <PageHeader
        title="Resource types"
        actions={editing !== 'new' && <Button onClick={() => setEditing('new')}>Add type</Button>}
      />
      {editing === 'new' && <TypeForm onDone={() => setEditing(null)} />}
      <FormError error={types.error} />
      <div className="mt-3 space-y-3">
        {types.data?.items.map((t) =>
          editing === t.id ? (
            <TypeForm key={t.id} initial={t} onDone={() => setEditing(null)} />
          ) : (
            <Card key={t.id} className="flex items-start justify-between">
              <div>
                <h3 className="font-medium">
                  {t.name} <span className="font-mono text-xs text-muted-foreground">{t.key}</span>
                </h3>
                <p className="text-sm text-muted-foreground">
                  <Badge>{t.bookingMode}</Badge> {t.resourceCount} resource
                  {t.resourceCount === 1 ? '' : 's'}
                  {t.attributeSchema.length > 0 &&
                    ` · fields: ${t.attributeSchema.map((f) => f.label).join(', ')}`}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEditing(t.id)}>
                Edit
              </Button>
            </Card>
          ),
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------ resources
interface ResourceDraft {
  resourceTypeId: string;
  locationId: string;
  name: string;
  description: string;
  capacity: string;
  quantity: string;
  priceModel: PriceModel;
  price: string;
  attributes: AttributeValues;
}

function ResourceForm({
  initial,
  types,
  locations,
  onDone,
}: {
  initial?: AdminResource;
  types: ResourceType[];
  locations: Location[];
  onDone: () => void;
}) {
  const { organization } = useMeData();
  const currency = organization.currency;
  const create = useCreateResource();
  const update = useUpdateResource();
  const m = initial ? update : create;
  const [d, setD] = useState<ResourceDraft>({
    resourceTypeId: initial?.resourceTypeId ?? types[0]?.id ?? '',
    locationId: initial?.locationId ?? '',
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    capacity: initial?.capacity?.toString() ?? '',
    quantity: (initial?.quantity ?? 1).toString(),
    priceModel: initial?.priceModel ?? 'free',
    price: initial ? (initial.unitPriceMinor / minorFactor(currency)).toString() : '',
    attributes: initial?.attributes ?? {},
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const type = types.find((t) => t.id === d.resourceTypeId);
  const id = initial?.id ?? 'new';

  const save = () => {
    setLocalError(null);
    const unitPriceMinor = d.priceModel === 'free' ? 0 : parseMajorToMinor(d.price, currency);
    if (unitPriceMinor === null) return setLocalError('Enter the price as a number, e.g. 12.50');
    const int = (s: string) => (s.trim() === '' ? null : Number(s));
    const body = {
      locationId: d.locationId || null,
      name: d.name,
      description: d.description,
      attributes: d.attributes,
      capacity: int(d.capacity),
      quantity: int(d.quantity) ?? 1,
      priceModel: d.priceModel,
      unitPriceMinor,
    };
    if (initial) update.mutate({ id: initial.id, body }, { onSuccess: onDone });
    else create.mutate({ ...body, resourceTypeId: d.resourceTypeId }, { onSuccess: onDone });
  };

  return (
    <Card className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Field
          label="Type"
          htmlFor={`r-type-${id}`}
          hint={initial ? 'The type cannot change.' : type && MODE_HELP[type.bookingMode]}
        >
          <Select
            id={`r-type-${id}`}
            value={d.resourceTypeId}
            disabled={Boolean(initial)}
            onChange={(e) =>
              setD({ ...d, resourceTypeId: e.target.value, attributes: {}, quantity: '1' })
            }
          >
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name" htmlFor={`r-name-${id}`}>
          <Input
            id={`r-name-${id}`}
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
          />
        </Field>
        <Field label="Location" htmlFor={`r-loc-${id}`}>
          <Select
            id={`r-loc-${id}`}
            value={d.locationId}
            onChange={(e) => setD({ ...d, locationId: e.target.value })}
          >
            <option value="">No location</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Capacity (people)" htmlFor={`r-cap-${id}`}>
          <Input
            id={`r-cap-${id}`}
            type="number"
            min={1}
            value={d.capacity}
            onChange={(e) => setD({ ...d, capacity: e.target.value })}
          />
        </Field>
        {type?.bookingMode === 'pooled' && (
          <Field label="Quantity (units in the pool)" htmlFor={`r-qty-${id}`}>
            <Input
              id={`r-qty-${id}`}
              type="number"
              min={1}
              value={d.quantity}
              onChange={(e) => setD({ ...d, quantity: e.target.value })}
            />
          </Field>
        )}
        <Field label="Pricing" htmlFor={`r-pm-${id}`}>
          <Select
            id={`r-pm-${id}`}
            value={d.priceModel}
            onChange={(e) => setD({ ...d, priceModel: e.target.value as PriceModel })}
          >
            {Object.entries(PRICE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {d.priceModel !== 'free' && (
          <Field label={`Price (${currency})`} htmlFor={`r-price-${id}`}>
            <Input
              id={`r-price-${id}`}
              inputMode="decimal"
              value={d.price}
              onChange={(e) => setD({ ...d, price: e.target.value })}
            />
          </Field>
        )}
      </div>
      <Field label="Description" htmlFor={`r-desc-${id}`}>
        <Textarea
          id={`r-desc-${id}`}
          value={d.description}
          onChange={(e) => setD({ ...d, description: e.target.value })}
        />
      </Field>
      {type && type.attributeSchema.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{type.name} details</legend>
          <AttributeInputs
            schema={type.attributeSchema}
            values={d.attributes}
            onChange={(attributes) => setD({ ...d, attributes })}
          />
        </fieldset>
      )}
      <FormError error={localError ? new Error(localError) : m.error} />
      <div className="flex gap-2">
        <Button disabled={m.isPending || !type} onClick={save}>
          Save resource
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

function ResourcesSection() {
  const { organization } = useMeData();
  const resources = useResources();
  const types = useTypes();
  const locations = useLocations();
  const update = useUpdateResource();
  const [editing, setEditing] = useState<string | null>(null);
  const typeList = types.data?.items ?? [];
  const locList = locations.data?.items ?? [];
  const typeName = new Map(typeList.map((t) => [t.id, t.name]));
  const locName = new Map(locList.map((l) => [l.id, l.name]));

  return (
    <section>
      <PageHeader
        title="Resources"
        actions={
          editing !== 'new' && (
            <Button
              disabled={!types.data || typeList.length === 0}
              title={types.data && typeList.length === 0 ? 'Add a resource type first' : undefined}
              onClick={() => setEditing('new')}
            >
              Add resource
            </Button>
          )
        }
      />
      {editing === 'new' && (
        <ResourceForm types={typeList} locations={locList} onDone={() => setEditing(null)} />
      )}
      <FormError error={resources.error ?? update.error} />
      {resources.data?.items.length === 0 && editing !== 'new' && <Empty>No resources yet.</Empty>}
      {resources.data && resources.data.items.length > 0 && (
        <div className="mt-3">
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Type</Th>
                <Th>Location</Th>
                <Th>Capacity / qty</Th>
                <Th>Price</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {resources.data.items.map((r) =>
                editing === r.id ? (
                  <tr key={r.id}>
                    <td colSpan={7} className="border-b p-3">
                      <ResourceForm
                        initial={r}
                        types={typeList}
                        locations={locList}
                        onDone={() => setEditing(null)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={r.id}
                    className={r.status === 'inactive' ? 'text-muted-foreground' : undefined}
                  >
                    <Td>{r.name}</Td>
                    <Td>{typeName.get(r.resourceTypeId)}</Td>
                    <Td>{r.locationId ? locName.get(r.locationId) : '—'}</Td>
                    <Td>
                      {[r.capacity && `${r.capacity} people`, r.quantity > 1 && `×${r.quantity}`]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </Td>
                    <Td>
                      {r.priceModel === 'free'
                        ? 'Free'
                        : `${formatMoney(r.unitPriceMinor, organization.currency)} ${PRICE_LABEL[r.priceModel].toLowerCase()}`}
                    </Td>
                    <Td>
                      <Badge tone={r.status === 'active' ? 'good' : 'neutral'}>{r.status}</Badge>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(r.id)}>
                        Edit
                      </Button>{' '}
                      {r.status === 'active' ? (
                        <ConfirmButton
                          label="Deactivate"
                          confirmLabel="Hide from employees"
                          onConfirm={() =>
                            update.mutate({ id: r.id, body: { status: 'inactive' } })
                          }
                        />
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => update.mutate({ id: r.id, body: { status: 'active' } })}
                        >
                          Activate
                        </Button>
                      )}
                    </Td>
                  </tr>
                ),
              )}
            </tbody>
          </Table>
        </div>
      )}
    </section>
  );
}
