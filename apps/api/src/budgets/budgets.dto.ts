import { BudgetControl, BudgetPeriod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const present = (_o: unknown, v: unknown) => v !== null && v !== undefined;
/** May be left out, but null is not a value. */
const given = (_o: unknown, v: unknown) => v !== undefined;
const toBoolean = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export class CreateBudgetDto {
  /** Null or missing means any; leave all three out for a whole-company budget. */
  @ValidateIf(present) @IsUUID()
  departmentId?: string | null;

  @ValidateIf(present) @IsUUID()
  projectId?: string | null;

  @ValidateIf(present) @IsUUID()
  categoryId?: string | null;

  @IsEnum(BudgetPeriod)
  period: BudgetPeriod;

  /** Any day in the month, fiscal quarter or fiscal year the budget is for. */
  @Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999_999_999_999)
  allocated: number;

  @ValidateIf(given) @IsEnum(BudgetControl)
  control?: BudgetControl;

  /** Percentages of the allocation that trigger an alert. */
  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(200, { each: true })
  thresholds?: number[];

  @ValidateIf(present) @IsUUID()
  ownerId?: string | null;
}

/** What a budget covers is fixed; delete it and create another to change that. */
export class UpdateBudgetDto {
  @ValidateIf(given) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999_999_999_999)
  allocated?: number;

  @ValidateIf(given) @IsEnum(BudgetControl)
  control?: BudgetControl;

  @ValidateIf(given) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(200, { each: true })
  thresholds?: number[];

  @ValidateIf(present) @IsUUID()
  ownerId?: string | null;
}

export class ListBudgetsQuery {
  /** Budgets whose period has ended, instead of current and upcoming ones. */
  @IsOptional() @Transform(toBoolean) @IsBoolean()
  past?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  offset?: number;
}
