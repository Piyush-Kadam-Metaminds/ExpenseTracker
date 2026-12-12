import { PaymentBatchStatus, PayoutMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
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

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_CLAIMS_PER_BATCH = 500;

export class CreateBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_CLAIMS_PER_BATCH) @ArrayUnique() @IsUUID(undefined, { each: true })
  expenseIds: string[];

  @IsEnum(PayoutMode)
  mode: PayoutMode;

  /** When employees can expect the money; today or later. */
  @Matches(DATE, { message: 'payDate must be YYYY-MM-DD' })
  payDate: string;
}

export class UpdateBatchDto {
  @ValidateIf((_o, v) => v !== undefined) @IsEnum(PayoutMode)
  mode?: PayoutMode;

  @ValidateIf((_o, v) => v !== undefined) @Matches(DATE, { message: 'payDate must be YYYY-MM-DD' })
  payDate?: string;
}

export class PayoutReferenceDto {
  @IsUUID()
  payoutId: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  reference: string;
}

export class PayBatchDto {
  /** For the whole batch; used for everyone without a reference of their own. */
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'A payment reference is required' }) @MaxLength(120)
  reference: string;

  @IsOptional() @IsArray() @ArrayMaxSize(MAX_CLAIMS_PER_BATCH) @ArrayUnique((r: PayoutReferenceDto) => r?.payoutId)
  @ValidateNested({ each: true }) @Type(() => PayoutReferenceDto)
  references?: PayoutReferenceDto[];
}

export class ListBatchesQuery {
  @IsOptional() @IsEnum(PaymentBatchStatus)
  status?: PaymentBatchStatus;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  offset?: number;
}
