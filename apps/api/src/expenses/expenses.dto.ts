import { ExpenseStatus, PaymentMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_AMOUNT = 10_000_000;

export class CreateExpenseDto {
  @Matches(DATE, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  merchant: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) @Min(0.01) @Max(MAX_AMOUNT)
  amount: number;

  @IsUUID()
  categoryId: string;

  @IsOptional() @IsUUID()
  departmentId?: string;

  @IsOptional() @IsUUID()
  projectId?: string;

  @IsOptional() @IsBoolean()
  billable?: boolean;

  @IsEnum(PaymentMode)
  paymentMode: PaymentMode;
}

/** Every field optional; send null for departmentId or projectId to clear it. */
export class UpdateExpenseDto {
  @IsOptional() @Matches(DATE, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate?: string;

  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  merchant?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }) @Min(0.01) @Max(MAX_AMOUNT)
  amount?: number;

  @IsOptional() @IsUUID()
  categoryId?: string;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  departmentId?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  projectId?: string | null;

  @IsOptional() @IsBoolean()
  billable?: boolean;

  @IsOptional() @IsEnum(PaymentMode)
  paymentMode?: PaymentMode;
}

export class CommentDto {
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'A comment is required' }) @MaxLength(1000)
  comment: string;
}

export class OptionalCommentDto {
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

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;
}
