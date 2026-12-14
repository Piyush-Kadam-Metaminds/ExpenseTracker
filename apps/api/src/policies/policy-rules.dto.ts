import { applyDecorators } from '@nestjs/common';
import { PolicyEffect, PolicyKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const present = (_o: unknown, v: unknown) => v !== null && v !== undefined;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** One line, with at least one letter or number. */
const LINE = /^(?=.*[\p{L}\p{N}])[^\p{Cc}\p{Cs}]+$/u;

/** One line. Whether it needs a letter depends on the field: a choice can be "★★★". */
const ANSWER = /^[^\p{Cc}\p{Cs}]+$/u;

/** Names or answers, each on one line. */
const Lines = (pattern: RegExp, message: string) =>
  applyDecorators(
    ValidateIf(present),
    Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v)) : value)),
    IsArray(),
    ArrayMaxSize(300),
    IsString({ each: true }),
    MaxLength(120, { each: true }),
    Matches(pattern, { each: true, message }),
  );

/** The whole rule, for a new one and for a change. What its kind does not use is left out of what is stored. */
export class PolicyRuleDto {
  @IsEnum(PolicyKind)
  kind: PolicyKind;

  @IsEnum(PolicyEffect)
  effect: PolicyEffect;

  @IsBoolean()
  active: boolean;

  @ValidateIf(present) @IsUUID()
  categoryId?: string | null;

  @ValidateIf(present) @IsUUID()
  subcategoryId?: string | null;

  @ValidateIf(present) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  grade?: string | null;

  /** More sub-categories of the same category, which count together with that one. */
  @ValidateIf(present) @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID(undefined, { each: true })
  otherSubcategoryIds?: string[] | null;

  @ValidateIf(present) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999)
  limit?: number | null;

  @ValidateIf(present) @IsInt() @Min(1) @Max(3650)
  days?: number | null;

  @ValidateIf(present) @IsInt() @Min(0) @Max(1000)
  percent?: number | null;

  @ValidateIf(present) @Matches(TIME, { message: 'Write the time as HH:MM' })
  fromTime?: string | null;

  @ValidateIf(present) @Matches(TIME, { message: 'Write the time as HH:MM' })
  toTime?: string | null;

  @ValidateIf(present) @IsString() @MaxLength(60)
  fieldKey?: string | null;

  @Lines(LINE, 'Each name on the approved list needs a letter or number, on one line')
  merchants?: string[] | null;

  @Lines(ANSWER, 'Write each answer on one line')
  answers?: string[] | null;

  /** The field whose answer decides whether the rule is about a claim. */
  @ValidateIf(present) @IsString() @MaxLength(60)
  whenKey?: string | null;

  @Lines(ANSWER, 'Write each answer on one line')
  whenAnswers?: string[] | null;

  /** For every other answer than those. */
  @ValidateIf(present) @IsBoolean()
  whenNot?: boolean | null;

  @ValidateIf((_o, v) => present(_o, v) && v !== '') @Transform(trim) @IsString() @MaxLength(200) @Matches(LINE, { message: 'Write the advice on one line' })
  advice?: string | null;

  /** As it was read, for a change. It is refused when someone else has changed the rule since. */
  @ValidateIf(present) @IsISO8601({ strict: true })
  updatedAt?: string | null;
}
