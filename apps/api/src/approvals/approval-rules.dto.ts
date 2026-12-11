import { ApprovalStepKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const present = (_o: unknown, v: unknown) => v !== null && v !== undefined;

export class RuleStepDto {
  @IsEnum(ApprovalStepKind)
  kind: ApprovalStepKind;

  /** Required for SPECIFIC_USER, not allowed otherwise. */
  @ValidateIf(present) @IsUUID()
  userId?: string | null;
}

export class CreateApprovalRuleDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100)
  name: string;

  /** Lower runs first. */
  @IsInt() @Min(0) @Max(10_000)
  priority: number;

  @IsOptional() @IsBoolean()
  active?: boolean;

  @ValidateIf(present) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999_999)
  minAmount?: number | null;

  @ValidateIf(present) @IsUUID()
  categoryId?: string | null;

  @ValidateIf(present) @IsUUID()
  departmentId?: string | null;

  @ValidateIf(present) @IsUUID()
  projectId?: string | null;

  @ValidateIf(present) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  grade?: string | null;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => RuleStepDto)
  steps: RuleStepDto[];
}

export class UpdateApprovalRuleDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100)
  name?: string;

  @IsOptional() @IsInt() @Min(0) @Max(10_000)
  priority?: number;

  @IsOptional() @IsBoolean()
  active?: boolean;

  @ValidateIf(present) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999_999)
  minAmount?: number | null;

  @ValidateIf(present) @IsUUID()
  categoryId?: string | null;

  @ValidateIf(present) @IsUUID()
  departmentId?: string | null;

  @ValidateIf(present) @IsUUID()
  projectId?: string | null;

  @ValidateIf(present) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  grade?: string | null;

  /** Replaces every step when given. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => RuleStepDto)
  steps?: RuleStepDto[];
}
