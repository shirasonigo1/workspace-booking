import * as React from 'react';
import { cn } from '@/lib/utils';

export function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('rounded-lg border bg-background p-4', className)} {...props} />;
}

export function Badge({
  className,
  tone = 'neutral',
  ...props
}: React.ComponentProps<'span'> & { tone?: 'neutral' | 'good' | 'warn' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs',
        tone === 'good' && 'border-green-600/30 bg-green-50 text-green-800',
        tone === 'warn' && 'border-amber-600/30 bg-amber-50 text-amber-800',
        tone === 'neutral' && 'bg-muted text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function PageHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      {actions}
    </div>
  );
}

export function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className={cn('w-full text-left text-sm', className)} {...props} />
    </div>
  );
}
export const Th = (p: React.ComponentProps<'th'>) => (
  <th {...p} className={cn('border-b bg-muted px-3 py-2 font-medium', p.className)} />
);
export const Td = (p: React.ComponentProps<'td'>) => (
  <td {...p} className={cn('border-b px-3 py-2 align-top', p.className)} />
);

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Two-step destructive action without a browser dialog. */
export function ConfirmButton({
  onConfirm,
  label,
  confirmLabel = 'Confirm',
  disabled,
}: {
  onConfirm: () => void;
  label: string;
  confirmLabel?: string;
  disabled?: boolean;
}) {
  const [asking, setAsking] = React.useState(false);
  if (!asking) {
    return (
      <button
        type="button"
        className="text-sm text-destructive hover:underline"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex gap-2 text-sm">
      <button
        type="button"
        className="font-medium text-destructive hover:underline"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        className="text-muted-foreground hover:underline"
        onClick={() => setAsking(false)}
      >
        Cancel
      </button>
    </span>
  );
}
