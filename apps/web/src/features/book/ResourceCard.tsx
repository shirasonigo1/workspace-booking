import { Link } from 'react-router';
import type { AttributeSchema, CatalogResource } from '@wb/shared';
import { Badge, Card } from '@/components/ui/layout';
import { formatMoney } from '@/lib/money';

const PRICE_SUFFIX = {
  free: '',
  per_booking: ' per booking',
  per_hour: ' per hour',
  per_unit: ' per person',
} as const;

export function priceText(r: CatalogResource) {
  return r.price
    ? `${formatMoney(r.price.amountMinor, r.price.currency)}${PRICE_SUFFIX[r.priceModel]}`
    : 'Free';
}

/** Attribute values as readable chips, using the type's labels when known. */
export function attributeChips(r: CatalogResource, schema?: AttributeSchema): string[] {
  return Object.entries(r.attributes).flatMap(([k, v]) => {
    const label = schema?.find((f) => f.key === k)?.label ?? k;
    if (v === false) return [];
    return [v === true ? label : `${label}: ${v}`];
  });
}

/** UX_DESIGN §3. Availability strip arrives with M2. */
export function ResourceCard({
  resource: r,
  schema,
}: {
  resource: CatalogResource;
  schema?: AttributeSchema;
}) {
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-medium">
          <Link to={`/book/${r.id}`} className="hover:underline">
            {r.name}
          </Link>
        </h3>
        <Badge>{r.type.name}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {[
          r.location?.name,
          r.capacity && `${r.capacity} people`,
          r.quantity > 1 && `${r.quantity} available`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {r.description && <p className="text-sm">{r.description}</p>}
      <div className="flex flex-wrap gap-1">
        {attributeChips(r, schema).map((c) => (
          <Badge key={c}>{c}</Badge>
        ))}
      </div>
      <p className="mt-auto text-sm font-medium">{priceText(r)}</p>
    </Card>
  );
}
