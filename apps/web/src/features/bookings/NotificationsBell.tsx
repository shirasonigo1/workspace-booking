import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { useMarkRead, useNotifications } from './queries';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const list = useNotifications();
  const mark = useMarkRead();
  const box = useRef<HTMLDivElement>(null);
  const unread = list.data?.unreadCount ?? 0;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        className="relative rounded-md px-2 py-1 hover:bg-accent"
        aria-label={`Notifications, ${unread} unread`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden>🔔</span>
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] text-primary-foreground">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          className="absolute right-0 z-20 mt-2 w-80 rounded-lg border bg-background shadow-lg"
          role="dialog"
          aria-label="Notifications"
        >
          <div className="flex items-center justify-between border-b px-3 py-2 text-sm">
            <span className="font-medium">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                className="text-muted-foreground hover:underline"
                onClick={() => mark.mutate('all')}
              >
                Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {(list.data?.items ?? []).length === 0 && (
              <li className="p-3 text-sm text-muted-foreground">Nothing yet.</li>
            )}
            {list.data?.items.map((n) => {
              const content = (
                <>
                  <p className={cn('text-sm', !n.readAt && 'font-medium')}>{n.title}</p>
                  <p className="text-xs text-muted-foreground">{n.body}</p>
                  <p className="text-[10px] text-muted-foreground">{when(n.createdAt)}</p>
                </>
              );
              const onClick = () => {
                if (!n.readAt) mark.mutate(n.id);
                setOpen(false);
              };
              return (
                <li
                  key={n.id}
                  className={cn('border-b last:border-0', !n.readAt && 'bg-accent/40')}
                >
                  {n.link ? (
                    <Link to={n.link} className="block px-3 py-2 hover:bg-accent" onClick={onClick}>
                      {content}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left hover:bg-accent"
                      onClick={onClick}
                    >
                      {content}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
