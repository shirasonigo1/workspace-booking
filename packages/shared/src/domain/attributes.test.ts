import { describe, expect, it } from 'vitest';
import { AttributeSchema, validateAttributes, type AttributeSchema as Schema } from './attributes';

const schema: Schema = [
  { key: 'floor', label: 'Floor', type: 'number', required: true },
  { key: 'has_screen', label: 'Screen', type: 'boolean', required: false },
  { key: 'fuel', label: 'Fuel', type: 'select', required: false, options: ['petrol', 'electric'] },
  { key: 'notes', label: 'Notes', type: 'text', required: false },
];

describe('AttributeSchema', () => {
  it('accepts a valid schema', () => {
    expect(AttributeSchema.safeParse(schema).success).toBe(true);
  });

  it.each([
    ['duplicate keys', [schema[0], schema[0]]],
    ['select without options', [{ key: 'a', label: 'A', type: 'select', required: false }]],
    [
      'select with duplicate options',
      [{ key: 'a', label: 'A', type: 'select', required: false, options: ['x', 'x'] }],
    ],
    [
      'options on a text field',
      [{ key: 'a', label: 'A', type: 'text', required: false, options: ['x'] }],
    ],
    ['bad key', [{ key: 'Has Screen', label: 'A', type: 'text', required: false }]],
    ['key starting with a digit', [{ key: '1a', label: 'A', type: 'text', required: false }]],
    ['blank label', [{ key: 'a', label: '  ', type: 'text', required: false }]],
  ])('rejects %s', (_name, input) => {
    expect(AttributeSchema.safeParse(input).success).toBe(false);
  });
});

describe('validateAttributes', () => {
  it('passes valid values and allows optional fields to be absent', () => {
    expect(validateAttributes(schema, { floor: 3 })).toEqual([]);
    expect(
      validateAttributes(schema, { floor: 0, has_screen: false, fuel: 'electric', notes: 'x' }),
    ).toEqual([]);
  });

  it.each([
    ['missing required', {}, 'floor'],
    ['empty string for required', { floor: '' }, 'floor'],
    ['number given as string', { floor: '3' }, 'floor'],
    ['boolean given as string', { floor: 1, has_screen: 'true' }, 'has_screen'],
    ['select outside options', { floor: 1, fuel: 'diesel' }, 'fuel'],
    ['select with wrong case', { floor: 1, fuel: 'Petrol' }, 'fuel'],
    ['unknown key', { floor: 1, colour: 'red' }, 'colour'],
  ])('reports %s', (_name, values, key) => {
    const issues = validateAttributes(schema, values as never);
    expect(issues.map((i) => i.key)).toContain(key);
  });
});
