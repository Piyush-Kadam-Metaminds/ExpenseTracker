import { ExpenseStatus, PaymentMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsGstin } from '../common/gst';
import { ONE_LINE } from '../common/text';

const MERCHANT_MSG = { message: 'Write the merchant on one line' };
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_AMOUNT = 10_000_000;

/** Empty text means the same as leaving it out. */
const upperOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value);
const IsTax = () => (target: object, key: string) => {
  IsOptional()(target, key);
  IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })(target, key);
  Min(0)(target, key);
  Max(MAX_AMOUNT)(target, key);
};

/** What the supplier's tax invoice says. Sent as a whole: whatever is left out is cleared. */
export class GstDto {
  @IsOptional() @Transform(upperOrNull) @IsGstin()
  supplierGstin?: string | null;

  /** The law allows 16 characters. */
  @IsOptional() @Transform(upperOrNull) @Matches(/^[^\s\p{C}][^\p{C}]*$/u, { message: 'The invoice number has characters that cannot be used' }) @MaxLength(16, { message: 'An invoice number has at most 16 characters' })
  invoiceNumber?: string | null;

  @IsTax()
  cgst?: number;

  /** Or UTGST, in a union territory. */
  @IsTax()
  sgst?: number;

  @IsTax()
  igst?: number;
}

/** A claim as far as it is filled in, to see which spending rules it breaks. Nothing is stored. */
export class CheckExpenseDto {
  /** The claim being edited. */
  @IsOptional() @IsUUID()
  id?: string;

  @Matches(DATE, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  merchant?: string;

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) @Min(0.01) @Max(MAX_AMOUNT)
  amount: number;

  @IsUUID()
  categoryId: string;

  @IsOptional() @IsUUID()
  subcategoryId?: string | null;

  @IsOptional() @IsUUID()
  projectId?: string | null;

  @IsOptional() @IsObject()
  details?: Record<string, unknown>;
}

/** The bill, when it is in another currency than the company's. */
export class BilledDto {
  @IsString() @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency: string;

  @IsNumber({ maxDecimalPlaces: 3, allowNaN: false, allowInfinity: false }) @Min(0.001) @Max(10_000_000_000)
  amount: number;
}

export class RateQuery {
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency: string;

  @Matches(DATE, { message: 'date must be YYYY-MM-DD' })
  date: string;
}

export class CreateExpenseDto {
  @Matches(DATE, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) @Matches(ONE_LINE, MERCHANT_MSG)
  merchant: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  /** In the company's currency. May be left out with `billed`: then it follows from the day's exchange rate. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) @Min(0.01) @Max(MAX_AMOUNT)
  amount?: number | null;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => BilledDto)
  billed?: BilledDto | null;

  @IsUUID()
  categoryId: string;

  @IsOptional() @IsUUID()
  subcategoryId?: string | null;

  /** Answers to the category's own fields, by key. Checked against the category. */
  @IsOptional() @IsObject()
  details?: Record<string, unknown>;

  @IsOptional() @IsUUID()
  departmentId?: string;

  @IsOptional() @IsUUID()
  projectId?: string;

  /** The person's own expense report to put it in. */
  @IsOptional() @IsUUID()
  reportId?: string | null;

  @IsOptional() @IsBoolean()
  billable?: boolean;

  @IsEnum(PaymentMode)
  paymentMode: PaymentMode;

  @IsOptional() @IsObject() @ValidateNested() @Type(() => GstDto)
  gst?: GstDto | null;
}

/** Every field optional; send null for departmentId, projectId, reportId or subcategoryId to clear it. */
export class UpdateExpenseDto {
  @IsOptional() @Matches(DATE, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate?: string;

  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) @Matches(ONE_LINE, MERCHANT_MSG)
  merchant?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) @Min(0.01) @Max(MAX_AMOUNT)
  amount?: number | null;

  /** Null when the bill is in the company's currency. With a bill and without an amount, the day's rate decides. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => BilledDto)
  billed?: BilledDto | null;

  /** A new category starts without sub-category and details, unless they are sent too. */
  @IsOptional() @IsUUID()
  categoryId?: string;

  @IsOptional() @IsUUID()
  subcategoryId?: string | null;

  /** Sent as a whole: whatever is left out is cleared. */
  @IsOptional() @IsObject()
  details?: Record<string, unknown>;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  departmentId?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  projectId?: string | null;

  /** Null takes it out of its expense report. */
  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  reportId?: string | null;

  @IsOptional() @IsBoolean()
  billable?: boolean;

  @IsOptional() @IsEnum(PaymentMode)
  paymentMode?: PaymentMode;

  /** Null clears the GST details. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => GstDto)
  gst?: GstDto | null;
}

export class CommentDto {
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'A comment is required' }) @MaxLength(1000)
  comment: string;
}

export class MissingReceiptDto {
  /** Why there is no receipt. Null takes the declaration back. */
  @ValidateIf((_o, v) => v !== null) @Transform(trim) @IsString() @IsNotEmpty({ message: 'Say why there is no receipt' }) @MaxLength(300) @Matches(/^(?=.*[\p{L}\p{N}])[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]+$/u, { message: 'Write the reason on one line, in words' })
  reason: string | null;
}

export class OptionalCommentDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  comment?: string;
}

export class BulkApproveItemDto {
  @IsUUID()
  id: string;

  /** As shown in the list. A claim resubmitted since then is not approved unseen. */
  @IsISO8601({ strict: true })
  submittedAt: string;
}

export class BulkApproveDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ArrayUnique((item: BulkApproveItemDto) => item?.id)
  @ValidateNested({ each: true }) @Type(() => BulkApproveItemDto)
  items: BulkApproveItemDto[];

  /** Recorded on every claim approved. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  comment?: string;
}

export class PayDto {
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'A payment reference is required' }) @MaxLength(120)
  paymentReference: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  comment?: string;
}

export const EXPENSE_VIEWS = ['mine', 'approvals', 'finance'] as const;
export type ExpenseView = (typeof EXPENSE_VIEWS)[number];

export class ListExpensesQuery {
  @IsOptional() @IsIn(EXPENSE_VIEWS)
  view?: ExpenseView;

  @IsOptional() @IsEnum(ExpenseStatus)
  status?: ExpenseStatus;

  /** Only claims in this expense report, or with "none" only claims in no report. */
  @ValidateIf((_o, v) => v !== undefined && v !== 'none') @IsUUID()
  reportId?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;
}
