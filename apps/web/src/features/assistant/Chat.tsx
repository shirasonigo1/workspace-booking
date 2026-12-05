import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { ApiError } from '@/lib/api';
import { browserZone } from '@/lib/time';
import { cn } from '@/lib/utils';
import { AssistantBlocks } from './Blocks';
import { useAssistant } from './AssistantProvider';
import { useConversation, useSendMessage, useStartConversation } from './queries';
import { pageContext } from './text';

const EXAMPLES = [
  'I need a room for 6 tomorrow at 10 for an hour',
  'What can I book?',
  'Show my bookings this week',
  'How much budget does my team have left?',
];

/** Turns the API's refusals into something the user can act on. */
function errorText(e: unknown): React.ReactNode {
  if (e instanceof ApiError && e.code === 'RATE_LIMITED') {
    const secs = (e.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    const mins = secs ? Math.max(1, Math.ceil(secs / 60)) : null;
    return `You've sent a lot of messages in a short time. Try again${mins ? ` in ${mins} minute${mins === 1 ? '' : 's'}` : ' shortly'}.`;
  }
  if (e instanceof ApiError && e.code === 'UNAVAILABLE') {
    return (
      <>
        The assistant is switched off right now. You can{' '}
        <Link to="/book" className="underline">
          book manually
        </Link>
        .
      </>
    );
  }
  return e instanceof Error ? e.message : 'Something went wrong';
}

/** The conversation: Home shows it full width, the drawer in a side panel (UX_DESIGN §2, §5). */
export function Chat({ autoFocus = false }: { autoFocus?: boolean }) {
  const { conversationId, setConversationId } = useAssistant();
  const conv = useConversation(conversationId);
  const send = useSendMessage();
  const createConversation = useStartConversation();
  const { pathname } = useLocation();
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<unknown>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // A conversation that is gone (another account on this browser, or deleted) starts afresh.
  useEffect(() => {
    if (conv.error instanceof ApiError && conv.error.status === 404) setConversationId(null);
  }, [conv.error, setConversationId]);

  const messages = conv.data?.messages ?? [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending]);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const busy = send.isPending || starting;

  async function submit(raw: string) {
    const body = raw.trim();
    if (!body || busy) return;
    setStartError(null);
    send.reset();
    let id = conversationId;
    if (!id) {
      setStarting(true);
      try {
        id = (await createConversation()).id;
        setConversationId(id);
      } catch (e) {
        setStartError(e);
        return;
      } finally {
        setStarting(false);
      }
    }
    setPending(body);
    setText('');
    const page = pageContext(pathname);
    send.mutate(
      {
        conversationId: id,
        body: { text: body, clientContext: { timezone: browserZone(), ...(page && { page }) } },
      },
      {
        // Keep what they typed so a refused message can be sent again.
        onError: () => setText((t) => t || body),
        onSettled: () => {
          setPending(null);
          input.current?.focus();
        },
      },
    );
  }

  const error = startError ?? send.error;
  const lastAssistant = messages.findLastIndex((m) => m.role === 'assistant');

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Assistant</h2>
        {conversationId && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setConversationId(null);
              send.reset();
              setText('');
            }}
          >
            New conversation
          </Button>
        )}
      </div>

      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto"
        role="log"
        aria-label="Conversation with the assistant"
        aria-busy={busy}
      >
        {conv.isLoading && <p className="text-sm text-muted-foreground">Loading conversation…</p>}
        {!conv.isLoading && messages.length === 0 && !pending && (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              Ask for a room, a car, equipment or catering in your own words. Nothing is booked
              until you confirm.
            </p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((e) => (
                <Button key={e} variant="outline" size="sm" onClick={() => void submit(e)}>
                  {e}
                </Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <UserBubble key={m.id} text={m.text ?? ''} />
          ) : (
            <div key={m.id}>
              <AssistantBlocks
                blocks={m.blocks ?? []}
                latest={i === lastAssistant && !busy}
                onReply={(t) => void submit(t)}
              />
            </div>
          ),
        )}
        {pending && (
          <>
            <UserBubble text={pending} />
            <p className="text-sm text-muted-foreground" role="status">
              Thinking…
            </p>
          </>
        )}
        <div ref={end} />
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {errorText(error)}
        </div>
      ) : null}

      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(text);
        }}
      >
        <Textarea
          ref={input}
          aria-label="Message the assistant"
          placeholder="e.g. a room for 6 on Thursday at 2pm"
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit(text);
            }
          }}
          className="min-h-0 flex-1 resize-none"
        />
        <Button type="submit" disabled={busy || text.trim() === ''}>
          Send
        </Button>
      </form>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className={cn('max-w-[85%] whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm')}>
        {text}
      </p>
    </div>
  );
}
