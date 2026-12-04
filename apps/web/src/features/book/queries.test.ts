import { describe, expect, it } from 'vitest';
import { catalogQuery } from './queries';

describe('catalogQuery', () => {
  it('is empty with no filters', () => expect(catalogQuery({})).toBe(''));

  it('drops blanks and trims', () => {
    expect(catalogQuery({ q: '  ', minCapacity: ' 6 ', locationId: '' })).toBe('?minCapacity=6');
  });

  it('sends attribute filters only with a type, and encodes values', () => {
    expect(catalogQuery({ attr: { floor: '2' } })).toBe('');
    expect(catalogQuery({ typeId: 't', attr: { floor: '2', wing: 'a&b', has_screen: '' } })).toBe(
      '?typeId=t&attr.floor=2&attr.wing=a%26b',
    );
  });
});
