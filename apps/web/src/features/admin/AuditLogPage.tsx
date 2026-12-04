import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Empty, PageHeader, Table, Td, Th } from '@/components/ui/layout';
import { useMeData } from '@/features/auth/useMe';
import { formatMoment } from '@/lib/time';
import { useAuditLog, useUsers } from './queries';

/** T3.9: who changed what, newest first. */
export function AuditLogPage() {
  const { organization } = useMeData();
  const users = useUsers();
  const [actorId, setActorId] = useState('');
  const [entityType, setEntityType] = useState('');
  const filters = {
    ...(actorId && { actorId }),
    ...(entityType.trim() && { entityType: entityType.trim() }),
  };
  const log = useAuditLog(filters);
  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="Audit log" />
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Who" htmlFor="al-actor">
          <Select id="al-actor" value={actorId} onChange={(e) => setActorId(e.target.value)}>
            <option value="">Anyone</option>
            {users.data?.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Kind of record" htmlFor="al-type" hint="e.g. approval_task, booking_rule">
          <Input id="al-type" value={entityType} onChange={(e) => setEntityType(e.target.value)} />
        </Field>
      </div>
      <FormError error={log.error} />
      {log.data && rows.length === 0 && <Empty>Nothing recorded for these filters.</Empty>}
      {rows.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When ({organization.timezone})</Th>
              <Th>Who</Th>
              <Th>What</Th>
              <Th>Details</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">
                  {formatMoment(r.createdAt, organization.timezone)}
                </Td>
                <Td>{r.actor?.displayName ?? (r.actorKind === 'system' ? 'System' : '—')}</Td>
                <Td>
                  <code className="text-xs">{r.action}</code>
                </Td>
                <Td>
                  <code className="break-all text-xs text-muted-foreground">
                    {Object.keys(r.data).length > 0 ? JSON.stringify(r.data) : ''}
                  </code>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {log.hasNextPage && (
        <Button
          variant="outline"
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </div>
  );
}
