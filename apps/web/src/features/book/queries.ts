import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  CatalogLocationList,
  CatalogResource,
  CatalogResourceList,
  CatalogResourceTypeList,
} from '@wb/shared';
import { apiGet } from '@/lib/api';

export interface CatalogFilter {
  typeId?: string;
  locationId?: string;
  minCapacity?: string;
  q?: string;
  /** attribute key → raw filter text, only used together with typeId */
  attr?: Record<string, string>;
}

/** Builds the query string the API expects: `attr.<key>=<value>`, only with a type. */
export function catalogQuery(f: CatalogFilter): string {
  const p = new URLSearchParams();
  if (f.typeId) p.set('typeId', f.typeId);
  if (f.locationId) p.set('locationId', f.locationId);
  if (f.minCapacity?.trim()) p.set('minCapacity', f.minCapacity.trim());
  if (f.q?.trim()) p.set('q', f.q.trim());
  if (f.typeId)
    for (const [k, v] of Object.entries(f.attr ?? {})) if (v !== '') p.set(`attr.${k}`, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useCatalogTypes = () =>
  useQuery({
    queryKey: ['catalog', 'types'],
    queryFn: () => apiGet('/resource-types', CatalogResourceTypeList),
  });
export const useCatalogLocations = () =>
  useQuery({
    queryKey: ['catalog', 'locations'],
    queryFn: () => apiGet('/locations', CatalogLocationList),
  });
export const useCatalogResources = (f: CatalogFilter) => {
  const qs = catalogQuery(f);
  return useQuery({
    queryKey: ['catalog', 'resources', qs],
    queryFn: () => apiGet(`/resources${qs}`, CatalogResourceList),
    placeholderData: keepPreviousData,
  });
};
export const catalogResourceQuery = (id: string) => ({
  queryKey: ['catalog', 'resource', id],
  queryFn: () => apiGet(`/resources/${id}`, CatalogResource),
});
export const useCatalogResource = (id: string) => useQuery(catalogResourceQuery(id));

// ------------------------------------------------------------------ M2
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Availability,
  AvailabilitySearchResponse,
  BookingPreview,
  CreateBookingResponse,
} from '@wb/shared';
import { apiPost } from '@/lib/api';

export const useAvailability = (id: string, from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: ['catalog', 'availability', id, from, to],
    queryFn: () =>
      apiGet(
        `/resources/${id}/availability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        Availability,
      ),
    enabled,
    placeholderData: keepPreviousData,
  });

export const usePreview = (body: unknown, enabled: boolean) =>
  useQuery({
    queryKey: ['catalog', 'preview', JSON.stringify(body)],
    queryFn: () => apiPost('/booking-requests/preview', BookingPreview, body),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  });

export const searchAvailability = (body: unknown) =>
  apiPost('/availability/search', AvailabilitySearchResponse, body);

export function useCreateBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, key }: { body: unknown; key: string }) =>
      apiPost('/booking-requests', CreateBookingResponse, body, { 'idempotency-key': key }),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['catalog'] }),
        qc.invalidateQueries({ queryKey: ['bookings'] }),
        qc.invalidateQueries({ queryKey: ['notifications'] }),
      ]),
  });
}
