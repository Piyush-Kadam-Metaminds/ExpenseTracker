import { Prisma } from '@prisma/client';

/** A bill in another currency than the company's. All null on a bill in its own. */
export interface Billed {
  billedAmount: Prisma.Decimal | null;
  billedCurrency: string | null;
  /** What one unit was worth in the company's currency on the day of the expense, if that was known. */
  dayRate: Prisma.Decimal | null;
}

/** An amount further than this from the day's rate needs a look. Banks add up to about 5% to what a card paid abroad. */
const USUAL_PERCENT = 5;

const CODES = new Set(Intl.supportedValuesOf('currency'));
export const isCurrency = (code: string) => CODES.has(code);

export const convert = (amount: Prisma.Decimal, rate: Prisma.Decimal) => amount.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** "USD 49.00". Some currencies have three decimals. */
export const billedText = (e: Billed) => (e.billedAmount && e.billedCurrency ? `${e.billedCurrency} ${e.billedAmount.toFixed(e.billedAmount.decimalPlaces() > 2 ? 3 : 2)}` : null);

/** How the amount compares with the day's rate, in percent. Null when there is nothing to compare. */
function percentOff(e: Billed & { amount: Prisma.Decimal }): Prisma.Decimal | null {
  if (!e.billedAmount || !e.dayRate) return null;
  const atRate = convert(e.billedAmount, e.dayRate);
  return atRate.isZero() ? null : e.amount.sub(atRate).div(atRate).mul(100);
}

/** For whoever approves: where the amount comes from. `look` is set when it should be compared with the receipt. */
export function billedNote(e: Billed & { amount: Prisma.Decimal; currency: string }): { text: string; byRate: boolean; look: boolean } | null {
  const billed = billedText(e);
  if (!billed) return null;
  if (e.dayRate && e.amount.eq(convert(e.billedAmount!, e.dayRate))) return { text: `Billed as ${billed}, converted at the day's rate of ${e.dayRate.toFixed()}`, byRate: true, look: false };
  const off = percentOff(e);
  if (off === null) return { text: `Billed as ${billed}. The amount in ${e.currency} was entered by hand, without a rate to compare it with`, byRate: false, look: true };
  const shown = off.abs().toDecimalPlaces(1);
  const than = shown.isZero() ? "the same as at the day's rate" : `${shown.toString()}% ${off.gt(0) ? 'more' : 'less'} than at the day's rate`;
  return { text: `Billed as ${billed}. The amount in ${e.currency} was entered by hand: ${than}`, byRate: false, look: off.abs().gt(USUAL_PERCENT) };
}
