import { describe, expect, it } from 'vitest';
import { priceItem } from './pricing';

const at = (m: number) => new Date(Date.UTC(2030, 0, 1, 10, 0) + m * 60_000);
const price = (
  priceModel: Parameters<typeof priceItem>[0]['priceModel'],
  unit: number,
  minutes: number,
  quantity = 1,
) =>
  priceItem({
    priceModel,
    unitPriceMinor: BigInt(unit),
    quantity,
    startsAt: at(0),
    endsAt: at(minutes),
  });

describe('priceItem', () => {
  it.each([
    ['free', price('free', 0, 60), 0n],
    ['per booking ignores time and quantity', price('per_booking', 2500, 600, 4), 2500n],
    ['per unit × quantity', price('per_unit', 900, 60, 12), 10_800n],
    ['per hour, one hour', price('per_hour', 1500, 60), 1500n],
    ['per hour, 90 minutes', price('per_hour', 1500, 90), 2250n],
    ['per hour, 1 minute of €15/h = 25 cents', price('per_hour', 1500, 1), 25n],
    ['per hour rounds half up (€1/h for 1 min = 1.67 → 2)', price('per_hour', 100, 1), 2n],
    [
      'per hour rounds down below half (€0.20/h for 1 min = 0.33 → 0)',
      price('per_hour', 20, 1),
      0n,
    ],
    ['per hour × quantity', price('per_hour', 1000, 30, 3), 1500n],
    ['a whole month per hour stays exact', price('per_hour', 1800, 31 * 24 * 60), 1_339_200n],
  ])('%s', (_n, actual, expected) => {
    expect(actual).toBe(expected);
  });

  it('a part-minute duration is charged as a whole minute', () => {
    const r = priceItem({
      priceModel: 'per_hour',
      unitPriceMinor: 6000n,
      quantity: 1,
      startsAt: at(0),
      endsAt: new Date(at(1).getTime() + 1000),
    });
    expect(r).toBe(200n);
  });
});
