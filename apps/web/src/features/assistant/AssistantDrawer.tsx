import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { Button } from '@/components/ui/button';
import { useAssistant } from './AssistantProvider';
import { Chat } from './Chat';

/** Header button that opens the drawer; hidden on Home, where the chat is the page. */
export function AssistantButton() {
  const { drawerOpen, setDrawerOpen } = useAssistant();
  const { pathname } = useLocation();
  if (pathname === '/') return null;
  return (
    <Button
      variant="outline"
      size="sm"
      aria-expanded={drawerOpen}
      aria-controls="assistant-drawer"
      onClick={() => setDrawerOpen(!drawerOpen)}
    >
      Assistant
    </Button>
  );
}

/**
 * The assistant beside any page (UX_DESIGN §1). Not modal: the page stays usable, and the
 * drawer sends that page as context ("book this on Thursday").
 */
export function AssistantDrawer() {
  const { drawerOpen, setDrawerOpen } = useAssistant();
  const { pathname } = useLocation();
  const visible = drawerOpen && pathname !== '/';

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawerOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, setDrawerOpen]);

  if (!visible) return null;
  return (
    <aside
      id="assistant-drawer"
      aria-label="Assistant"
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l bg-background p-4 shadow-xl"
    >
      <div className="mb-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setDrawerOpen(false)}>
          Close
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <Chat autoFocus />
      </div>
    </aside>
  );
}
