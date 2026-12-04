import type { PriceModel } from '@wb/shared';

/**
 * Price of one booking item in minor units (T2.3). Integer maths only (CLAUDE.md rule 6).
 * - free: 0
 * - per_booking: the unit price once per item, whatever the quantity
 * - per_unit: unit price × quantity (e.g. catering per person)
 * - per_hour: unit price × quantity × minutes / 60, minutes rounded up, result rounded half up
 */
export function priceItem(input: {
  priceModel: PriceModel;
  unitPriceMinor: bigint;
  quantity: number;
  startsAt: Date;
  endsAt: Date;
}): bigint {
  const { unitPriceMinor: unit, quantity } = input;
  const qty = BigInt(quantity);
  switch (input.priceModel) {
    case 'free':
      return 0n;
    case 'per_booking':
      return unit;
    case 'per_unit':
      return unit * qty;
    case 'per_hour': {
      const minutes = BigInt(
        Math.ceil((input.endsAt.getTime() - input.startsAt.getTime()) / 60_000),
      );
      return (unit * qty * minutes + 30n) / 60n;
    }
  }
}
