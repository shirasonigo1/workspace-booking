import { useState } from 'react';
import type { GrantScope } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { Card, ConfirmButton, Empty, PageHeader, Table, Td, Th } from '@/components/ui/layout';
import {
  useCreateGrant,
  useDeleteGrant,
  useGrants,
  useGroups,
  useLocations,
  useResources,
  useTypes,
} from './queries';

const KIND_LABEL: Record<GrantScope['kind'], string> = {
  resource_type: 'All resources of type',
  location: 'Everything at location',
  resource: 'Single resource',
};

/** D19: allow-only grants from a group to a type, a location or one resource. */
export function AccessPage() {
  const grants = useGrants();
  const groups = useGroups();
  const types = useTypes();
  const locations = useLocations();
  const resources = useResources();
  const create = useCreateGrant();
  const del = useDeleteGrant();

  const [groupId, setGroupId] = useState('');
  const [kind, setKind] = useState<GrantScope['kind']>('resource_type');
  const [targetId, setTargetId] = useState('');

  const targets: Record<GrantScope['kind'], { id: string; name: string }[]> = {
    resource_type: types.data?.items ?? [],
    location: locations.data?.items ?? [],
    resource: resources.data?.items ?? [],
  };
  const nameOf = (s: GrantScope) => targets[s.kind].find((t) => t.id === s.id)?.name ?? '…';
  const groupName = new Map((groups.data?.items ?? []).map((g) => [g.id, g.name]));

  return (
    <div className="space-y-6">
      <PageHeader title="Access" />
      <p className="text-sm text-muted-foreground">
        People can book a resource when one of their groups has a grant that covers it. Everything
        else is hidden from them.
      </p>
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Group" htmlFor="g-group">
            <Select id="g-group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">Choose…</option>
              {groups.data?.items.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Can book" htmlFor="g-kind">
            <Select
              id="g-kind"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as GrantScope['kind']);
                setTargetId('');
              }}
            >
              {Object.entries(KIND_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Which" htmlFor="g-target">
            <Select id="g-target" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">Choose…</option>
              {targets[kind].map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <FormError error={create.error ?? del.error ?? grants.error} />
        <Button
          disabled={!groupId || !targetId || create.isPending}
          onClick={() =>
            create.mutate(
              { groupId, scope: { kind, id: targetId } },
              { onSuccess: () => setTargetId('') },
            )
          }
        >
          Grant access
        </Button>
      </Card>

      {grants.data?.items.length === 0 && (
        <Empty>No grants yet, so employees can't see or book anything.</Empty>
      )}
      {grants.data && grants.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Group</Th>
              <Th>Can book</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {[...grants.data.items]
              .sort((a, b) =>
                (groupName.get(a.groupId) ?? '').localeCompare(groupName.get(b.groupId) ?? ''),
              )
              .map((g) => (
                <tr key={g.id}>
                  <Td>{groupName.get(g.groupId) ?? '…'}</Td>
                  <Td>
                    {KIND_LABEL[g.scope.kind]}: <strong>{nameOf(g.scope)}</strong>
                  </Td>
                  <Td className="text-right">
                    <ConfirmButton
                      label="Remove"
                      confirmLabel="Remove access"
                      onConfirm={() => del.mutate(g.id)}
                    />
                  </Td>
                </tr>
              ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
