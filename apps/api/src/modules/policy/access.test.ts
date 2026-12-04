import { describe, expect, it } from 'vitest';
import { bookableScope, canBook, isEmptyScope } from './access';

const grants = [
  { groupId: 'g1', resourceTypeId: 'type-room', locationId: null, resourceId: null },
  { groupId: 'g2', resourceTypeId: null, locationId: 'loc-branch', resourceId: null },
  { groupId: 'g3', resourceTypeId: null, locationId: null, resourceId: 'res-car' },
];
const room = {
  id: 'res-room',
  resourceTypeId: 'type-room',
  locationId: 'loc-hq',
  status: 'active' as const,
};
const branchLaptop = {
  id: 'res-laptop',
  resourceTypeId: 'type-laptop',
  locationId: 'loc-branch',
  status: 'active' as const,
};
const car = {
  id: 'res-car',
  resourceTypeId: 'type-car',
  locationId: null,
  status: 'active' as const,
};

describe('access (D19)', () => {
  it.each([
    ['type grant', ['g1'], room, true],
    ['type grant does not cover other types', ['g1'], branchLaptop, false],
    ['location grant', ['g2'], branchLaptop, true],
    ['location grant does not cover other locations', ['g2'], room, false],
    ['resource grant', ['g3'], car, true],
    ['resource without location is not covered by a location grant', ['g2'], car, false],
    ['no groups', [], room, false],
    ['grants of other groups do not count', ['g9'], room, false],
    ['any one of several groups is enough', ['g9', 'g2'], branchLaptop, true],
  ] as const)('%s', (_name, groupIds, resource, expected) => {
    expect(canBook(bookableScope(grants, groupIds), resource)).toBe(expected);
  });

  it('inactive resources are never bookable', () => {
    expect(canBook(bookableScope(grants, ['g1']), { ...room, status: 'inactive' })).toBe(false);
  });

  it('isEmptyScope', () => {
    expect(isEmptyScope(bookableScope(grants, []))).toBe(true);
    expect(isEmptyScope(bookableScope(grants, ['g3']))).toBe(false);
  });
});
