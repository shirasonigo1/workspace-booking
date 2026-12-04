import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { BookingMode, PriceModel } from '@wb/shared';

/** The multi-item booking being assembled (UX_DESIGN §4.2). Kept per user in localStorage. */
export interface DraftResource {
  id: string;
  name: string;
  typeName: string;
  bookingMode: BookingMode;
  timezone: string;
  quantity: number;
  priceModel: PriceModel;
}
export interface DraftEntry {
  key: string;
  resource: DraftResource;
  startsAt: string;
  endsAt: string;
  quantity: number;
}
export interface Draft {
  title: string;
  notes: string;
  override: boolean;
  /** Which of the user's groups pays (ADR-0018); empty = the default (primary or only group). */
  budgetGroupId?: string;
  items: DraftEntry[];
}

const empty: Draft = { title: '', notes: '', override: false, items: [] };
const MAX_ITEMS = 10;

interface DraftApi {
  draft: Draft;
  add: (e: Omit<DraftEntry, 'key'>) => boolean;
  update: (key: string, patch: Partial<Omit<DraftEntry, 'key'>>) => void;
  remove: (key: string) => void;
  set: (patch: Partial<Omit<Draft, 'items'>>) => void;
  clear: () => void;
  full: boolean;
}

const Ctx = createContext<DraftApi | null>(null);

function load(storageKey: string): Draft {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as Draft) : empty;
    return { ...empty, ...parsed, items: Array.isArray(parsed.items) ? parsed.items : [] };
  } catch {
    return empty;
  }
}

export function DraftProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const storageKey = `wb.draft.${userId}`;
  const [draft, setDraft] = useState<Draft>(() => load(storageKey));
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(draft));
  }, [draft, storageKey]);

  const api = useMemo<DraftApi>(
    () => ({
      draft,
      full: draft.items.length >= MAX_ITEMS,
      add: (e) => {
        if (draft.items.length >= MAX_ITEMS) return false;
        setDraft((d) => ({ ...d, items: [...d.items, { ...e, key: crypto.randomUUID() }] }));
        return true;
      },
      update: (key, patch) =>
        setDraft((d) => ({
          ...d,
          items: d.items.map((i) => (i.key === key ? { ...i, ...patch } : i)),
        })),
      remove: (key) => setDraft((d) => ({ ...d, items: d.items.filter((i) => i.key !== key) })),
      set: (patch) => setDraft((d) => ({ ...d, ...patch })),
      clear: () => setDraft(empty),
    }),
    [draft],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useDraft(): DraftApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useDraft outside DraftProvider');
  return v;
}

/** The API body for this draft. */
export const draftBody = (d: Draft) => ({
  title: d.title.trim() || 'Booking',
  notes: d.notes,
  override: d.override,
  ...(d.budgetGroupId && { budgetGroupId: d.budgetGroupId }),
  items: d.items.map((i) => ({
    resourceId: i.resource.id,
    startsAt: i.startsAt,
    endsAt: i.endsAt,
    quantity: i.quantity,
  })),
});
