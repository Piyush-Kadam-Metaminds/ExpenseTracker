import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ValidateBy } from 'class-validator';

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** The highest GST rate there is. A larger share means a number was typed in the wrong box. */
const HIGHEST_RATE = 0.4;
/** CGST and SGST are always half each; lines rounded one by one can differ a little. */
const ROUNDING = 1;

/** The last character of a GSTIN, worked out from the 14 before it. It catches nearly every typing mistake. */
export function gstinCheck(first14: string): string {
  const sum = [...first14].reduce((total, c, i) => {
    const product = CHARS.indexOf(c) * (i % 2 === 0 ? 1 : 2);
    return total + Math.floor(product / 36) + (product % 36);
  }, 0);
  return CHARS[(36 - (sum % 36)) % 36];
}

/** Whether this can be a GSTIN. It does not say that the number was ever given out or is still in use. */
export function isGstin(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{2}[0-9A-Z]{13}$/.test(value)) return false;
  const state = Number(value.slice(0, 2));
  return ((state >= 1 && state <= 38) || state === 97 || state === 99) && gstinCheck(value.slice(0, 14)) === value[14];
}

/** For DTOs. */
export const IsGstin = () =>
  ValidateBy({ name: 'isGstin', validator: { validate: isGstin, defaultMessage: () => 'That is not a valid GSTIN. Check it against the invoice: 15 letters and digits, starting with the state code' } });

export interface GstDetails {
  supplierGstin: string | null;
  invoiceNumber: string | null;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
}

export const taxOf = (g: Pick<GstDetails, 'cgst' | 'sgst' | 'igst'>) => g.cgst.add(g.sgst).add(g.igst);

/** What cannot be right on any invoice. Missing details are fine: finance sees them in the GST report. */
export function assertGst(g: GstDetails, amount: Prisma.Decimal, company: { baseCurrency: string; gstin: string | null }): void {
  const tax = taxOf(g);
  if (tax.isZero() && !g.supplierGstin && !g.invoiceNumber) return;
  if (company.baseCurrency !== 'INR') throw new BadRequestException('GST details are only for companies that use rupees');
  if (g.supplierGstin && g.supplierGstin === company.gstin) throw new BadRequestException("That is your own company's GSTIN. Enter the supplier's, which is usually at the top of the invoice");
  if (g.igst.gt(0) && (g.cgst.gt(0) || g.sgst.gt(0))) throw new BadRequestException('An invoice has either IGST, or CGST and SGST, not both');
  if (g.cgst.sub(g.sgst).abs().gt(ROUNDING)) throw new BadRequestException('CGST and SGST must be the same amount');
  if (tax.gt(amount.sub(tax).mul(HIGHEST_RATE).add(ROUNDING))) throw new BadRequestException('The GST is too high for this amount. Enter the amount including GST, and the GST that is part of it');
}
