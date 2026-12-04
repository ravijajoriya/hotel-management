import { Prisma } from "./db";

type Decimal = Prisma.Decimal;
const D = Prisma.Decimal;

export type TaxPolicy = {
  taxRate: Decimal | string;
  serviceFeeRate: Decimal | string;
  pricesIncludeTax: boolean;
};

/** Round to 2 decimal places, half up (all supported currencies use 2 minor digits). */
export function round2(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, D.ROUND_HALF_UP);
}

export function lineTotal(unitPrice: Decimal, quantity: number): Decimal {
  return round2(unitPrice.times(quantity));
}

/**
 * Order totals from line totals and the hotel's policy.
 * - Service fee = subtotal × service rate.
 * - Prices exclude tax: tax = (subtotal + service fee) × tax rate, added on top.
 * - Prices include tax: the tax already inside the subtotal is reported, not added.
 */
export function computeTotals(lineTotals: Decimal[], policy: TaxPolicy) {
  const taxRate = new D(policy.taxRate);
  const serviceFeeRate = new D(policy.serviceFeeRate);
  const subtotal = round2(lineTotals.reduce((sum, l) => sum.plus(l), new D(0)));
  const serviceFee = round2(subtotal.times(serviceFeeRate));
  let tax: Decimal;
  let total: Decimal;
  if (policy.pricesIncludeTax) {
    tax = round2(subtotal.minus(subtotal.dividedBy(taxRate.plus(1))));
    total = subtotal.plus(serviceFee);
  } else {
    tax = round2(subtotal.plus(serviceFee).times(taxRate));
    total = subtotal.plus(serviceFee).plus(tax);
  }
  return { subtotal, serviceFee, tax, total: round2(total) };
}

export const money = (d: Decimal) => d.toFixed(2);
