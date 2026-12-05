import { Link } from 'react-router';
import { useMeData } from '@/features/auth/useMe';
import { Chat } from './Chat';

/** Home (UX_DESIGN §2): the assistant first; manual booking one click away. */
export function HomePage() {
  const { user } = useMeData();
  return (
    <div className="mx-auto flex h-[calc(100vh-7rem)] max-w-3xl flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold">
          Hi {user.displayName.split(' ')[0]}, what do you need?
        </h1>
        <p className="text-sm text-muted-foreground">
          Or{' '}
          <Link to="/book" className="underline">
            browse and book yourself
          </Link>
          .
        </p>
      </div>
      <div className="min-h-0 flex-1">
        <Chat autoFocus />
      </div>
    </div>
  );
}
