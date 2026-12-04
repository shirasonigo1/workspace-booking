import { describe, expect, it } from 'vitest';
import { navForRoles } from './nav';

const labels = (roles: Parameters<typeof navForRoles>[0]) => navForRoles(roles).map((i) => i.label);

describe('navForRoles', () => {
  it('employee sees the employee areas only', () => {
    expect(labels(['employee'])).toEqual(['Home', 'Book', 'My bookings', 'Budgets']);
  });

  it('resource admin also sees Admin, but not Approvals', () => {
    expect(labels(['employee', 'resource_admin'])).toEqual([
      'Home',
      'Book',
      'My bookings',
      'Budgets',
      'Admin',
    ]);
  });

  it('org admin sees Approvals (D6) and Admin', () => {
    expect(labels(['employee', 'org_admin'])).toEqual([
      'Home',
      'Book',
      'My bookings',
      'Approvals',
      'Budgets',
      'Admin',
    ]);
  });

  it('no roles still gets the everyone-items and nothing restricted', () => {
    expect(labels([])).toEqual(['Home', 'Book', 'My bookings', 'Budgets']);
  });
});
