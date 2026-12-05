import { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * The conversation shared by Home and the drawer, kept per user in localStorage so a reload or
 * moving between pages carries on where the user left off.
 */
interface AssistantApi {
  conversationId: string | null;
  setConversationId: (id: string | null) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const Ctx = createContext<AssistantApi | null>(null);

export function AssistantProvider({
  userId,
  children,
}: {
  userId: string;
  children: React.ReactNode;
}) {
  const storageKey = `wb.assistant.${userId}`;
  const [conversationId, setId] = useState<string | null>(() => localStorage.getItem(storageKey));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const setConversationId = useCallback(
    (id: string | null) => {
      if (id) localStorage.setItem(storageKey, id);
      else localStorage.removeItem(storageKey);
      setId(id);
    },
    [storageKey],
  );
  const api = useMemo(
    () => ({ conversationId, setConversationId, drawerOpen, setDrawerOpen }),
    [conversationId, setConversationId, drawerOpen],
  );
  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useAssistant(): AssistantApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAssistant outside AssistantProvider');
  return v;
}
