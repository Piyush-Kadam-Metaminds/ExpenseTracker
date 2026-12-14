import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_IN_REPORT } from './expenses.service';

export class ReportTitleDto {
  /** What the claims have in common, such as a trip or a month. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @MaxLength(120)
  @Matches(/^(?=.*[\p{L}\p{N}])[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}‪-‮⁦-⁩]+$/u, { message: 'Give the report a title, on one line' })
  title: string;
}

export class AddExpensesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_IN_REPORT) @ArrayUnique() @IsUUID(undefined, { each: true })
  expenseIds: string[];
}

export class ListReportsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;
}
