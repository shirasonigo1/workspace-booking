import { useState } from 'react';
import { Role, type AdminGroup, type AdminUser } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox, Field, FormError, Select, Textarea } from '@/components/ui/form';
import {
  Badge,
  Card,
  ConfirmButton,
  Empty,
  PageHeader,
  Table,
  Td,
  Th,
} from '@/components/ui/layout';
import { useMeData } from '@/features/auth/useMe';
import {
  useCreateGroup,
  useDeleteGroup,
  useGroups,
  useInviteUser,
  useSetMembers,
  useUpdateGroup,
  useUpdateUser,
  useUsers,
} from './queries';

const ROLE_LABEL: Record<Role, string> = {
  employee: 'Employee',
  resource_admin: 'Resource admin',
  org_admin: 'Org admin',
};

export function PeoplePage() {
  return (
    <div className="space-y-10">
      <UsersSection />
      <GroupsSection />
    </div>
  );
}

// ---------------------------------------------------------------- users
interface UserForm {
  email: string;
  displayName: string;
  roles: Role[];
  groupIds: string[];
  primaryGroupId: string | null;
}

function UserFields({
  form,
  setForm,
  groups,
  isNew,
}: {
  form: UserForm;
  setForm: (f: UserForm) => void;
  groups: AdminGroup[];
  isNew: boolean;
}) {
  const toggle = <T,>(list: T[], v: T, on: boolean) =>
    on ? [...list, v] : list.filter((x) => x !== v);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {isNew && (
        <Field label="Email" htmlFor="u-email">
          <Input
            id="u-email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </Field>
      )}
      <Field label="Name" htmlFor="u-name">
        <Input
          id="u-name"
          value={form.displayName}
          onChange={(e) => setForm({ ...form, displayName: e.target.value })}
        />
      </Field>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Roles</legend>
        <div className="flex flex-wrap gap-4">
          {Role.options.map((r) => (
            <Checkbox
              key={r}
              label={ROLE_LABEL[r]}
              checked={form.roles.includes(r)}
              onChange={(e) => setForm({ ...form, roles: toggle(form.roles, r, e.target.checked) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Groups</legend>
        <div className="flex flex-wrap gap-4">
          {groups.length === 0 && (
            <span className="text-sm text-muted-foreground">No groups yet</span>
          )}
          {groups.map((g) => (
            <Checkbox
              key={g.id}
              label={g.name}
              checked={form.groupIds.includes(g.id)}
              onChange={(e) => {
                const groupIds = toggle(form.groupIds, g.id, e.target.checked);
                setForm({
                  ...form,
                  groupIds,
                  primaryGroupId: groupIds.includes(form.primaryGroupId ?? '')
                    ? form.primaryGroupId
                    : (groupIds[0] ?? null),
                });
              }}
            />
          ))}
        </div>
      </fieldset>
      <Field
        label="Primary group"
        htmlFor="u-primary"
        hint="Pays for bookings by default (budgets come in M4)."
      >
        <Select
          id="u-primary"
          value={form.primaryGroupId ?? ''}
          onChange={(e) => setForm({ ...form, primaryGroupId: e.target.value || null })}
        >
          <option value="">None</option>
          {groups
            .filter((g) => form.groupIds.includes(g.id))
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
        </Select>
      </Field>
    </div>
  );
}

function UsersSection() {
  const users = useUsers();
  const groups = useGroups();
  const invite = useInviteUser();
  const [inviting, setInviting] = useState<UserForm | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const groupName = new Map((groups.data?.items ?? []).map((g) => [g.id, g.name]));

  return (
    <section aria-labelledby="users-h">
      <PageHeader
        title="Users"
        actions={
          !inviting && (
            <Button
              onClick={() =>
                setInviting({
                  email: '',
                  displayName: '',
                  roles: ['employee'],
                  groupIds: [],
                  primaryGroupId: null,
                })
              }
            >
              Invite user
            </Button>
          )
        }
      />
      <h2 id="users-h" className="sr-only">
        Users
      </h2>
      {inviting && (
        <Card className="mb-4 space-y-3">
          <h3 className="font-medium">Invite a user</h3>
          <p className="text-sm text-muted-foreground">
            They sign in with a magic link sent to this address. Until then their status is
            “invited”.
          </p>
          <UserFields
            form={inviting}
            setForm={setInviting}
            groups={groups.data?.items ?? []}
            isNew
          />
          <FormError error={invite.error} />
          <div className="flex gap-2">
            <Button
              disabled={invite.isPending}
              onClick={() => invite.mutate(inviting, { onSuccess: () => setInviting(null) })}
            >
              {invite.isPending ? 'Inviting…' : 'Send invite'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setInviting(null);
                invite.reset();
              }}
            >
              Cancel
            </Button>
          </div>
        </Card>
      )}
      <FormError error={users.error ?? groups.error} />
      {users.data && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>Status</Th>
              <Th>Roles</Th>
              <Th>Groups</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {users.data.items.map((u) =>
              editing === u.id ? (
                <tr key={u.id}>
                  <td colSpan={6} className="border-b p-3">
                    <EditUser
                      user={u}
                      groups={groups.data?.items ?? []}
                      onDone={() => setEditing(null)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={u.id}>
                  <Td>{u.displayName}</Td>
                  <Td>{u.email}</Td>
                  <Td>
                    <Badge
                      tone={
                        u.status === 'active' ? 'good' : u.status === 'invited' ? 'warn' : 'neutral'
                      }
                    >
                      {u.status}
                    </Badge>
                  </Td>
                  <Td>{u.roles.map((r) => ROLE_LABEL[r]).join(', ')}</Td>
                  <Td>
                    {u.groupIds.map((id) => (
                      <span key={id} className="mr-2">
                        {groupName.get(id)}
                        {id === u.primaryGroupId && (
                          <span className="text-muted-foreground"> (primary)</span>
                        )}
                      </span>
                    ))}
                  </Td>
                  <Td className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(u.id)}>
                      Edit
                    </Button>
                  </Td>
                </tr>
              ),
            )}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function EditUser({
  user,
  groups,
  onDone,
}: {
  user: AdminUser;
  groups: AdminGroup[];
  onDone: () => void;
}) {
  const me = useMeData();
  const update = useUpdateUser();
  const [form, setForm] = useState<UserForm>({ ...user });
  const isSelf = me.user.id === user.id;
  const deactivated = user.status === 'deactivated';

  return (
    <div className="space-y-3">
      <UserFields form={form} setForm={setForm} groups={groups} isNew={false} />
      <FormError error={update.error} />
      <div className="flex items-center gap-2">
        <Button
          disabled={update.isPending}
          onClick={() =>
            update.mutate(
              {
                id: user.id,
                body: {
                  displayName: form.displayName,
                  roles: form.roles,
                  groupIds: form.groupIds,
                  primaryGroupId: form.primaryGroupId,
                },
              },
              { onSuccess: onDone },
            )
          }
        >
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <span className="ml-auto">
          {deactivated ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                update.mutate({ id: user.id, body: { status: 'active' } }, { onSuccess: onDone })
              }
            >
              Reactivate
            </Button>
          ) : (
            !isSelf && (
              <ConfirmButton
                label="Deactivate"
                confirmLabel="Yes, deactivate"
                onConfirm={() =>
                  update.mutate(
                    { id: user.id, body: { status: 'deactivated' } },
                    { onSuccess: onDone },
                  )
                }
              />
            )
          )}
        </span>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- groups
function GroupsSection() {
  const groups = useGroups();
  const users = useUsers();
  const create = useCreateGroup();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const userName = new Map((users.data?.items ?? []).map((u) => [u.id, u.displayName]));

  return (
    <section>
      <PageHeader title="Groups" />
      <form
        className="mb-4 flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name }, { onSuccess: () => setName('') });
        }}
      >
        <Input
          aria-label="New group name"
          placeholder="New group name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          Add group
        </Button>
      </form>
      <FormError error={create.error ?? groups.error} />
      {groups.data?.items.length === 0 && (
        <Empty>No groups yet. Groups receive access to resources and, later, budgets.</Empty>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {groups.data?.items.map((g) =>
          editing === g.id ? (
            <EditGroup key={g.id} group={g} onDone={() => setEditing(null)} />
          ) : (
            <Card key={g.id}>
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="font-medium">{g.name}</h3>
                  {g.description && (
                    <p className="text-sm text-muted-foreground">{g.description}</p>
                  )}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setEditing(g.id)}>
                  Edit
                </Button>
              </div>
              <p className="mt-2 text-sm">
                {g.memberIds.length === 0
                  ? 'No members'
                  : g.memberIds.map((id) => userName.get(id) ?? '…').join(', ')}
              </p>
            </Card>
          ),
        )}
      </div>
    </section>
  );
}

function EditGroup({ group, onDone }: { group: AdminGroup; onDone: () => void }) {
  const users = useUsers();
  const update = useUpdateGroup();
  const setMembers = useSetMembers();
  const del = useDeleteGroup();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [members, setMembersState] = useState(group.memberIds);
  const busy = update.isPending || setMembers.isPending || del.isPending;

  const save = async () => {
    if (name !== group.name || description !== group.description) {
      await update.mutateAsync({ id: group.id, body: { name, description } });
    }
    const changed =
      members.length !== group.memberIds.length ||
      members.some((m) => !group.memberIds.includes(m));
    if (changed) await setMembers.mutateAsync({ id: group.id, userIds: members });
    onDone();
  };

  return (
    <Card className="space-y-3 md:col-span-2">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" htmlFor={`g-name-${group.id}`}>
          <Input id={`g-name-${group.id}`} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description" htmlFor={`g-desc-${group.id}`}>
          <Textarea
            id={`g-desc-${group.id}`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Members</legend>
        <div className="flex flex-wrap gap-4">
          {users.data?.items.map((u) => (
            <Checkbox
              key={u.id}
              label={u.displayName}
              checked={members.includes(u.id)}
              onChange={(e) =>
                setMembersState(
                  e.target.checked ? [...members, u.id] : members.filter((m) => m !== u.id),
                )
              }
            />
          ))}
        </div>
      </fieldset>
      <FormError error={update.error ?? setMembers.error ?? del.error} />
      <div className="flex items-center gap-2">
        <Button disabled={busy} onClick={() => void save().catch(() => undefined)}>
          Save
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <span className="ml-auto">
          <ConfirmButton
            label="Delete group"
            confirmLabel="Delete — also removes its access grants"
            onConfirm={() => del.mutate(group.id, { onSuccess: onDone })}
          />
        </span>
      </div>
    </Card>
  );
}
