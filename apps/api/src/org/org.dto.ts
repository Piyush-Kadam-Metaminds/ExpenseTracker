import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsGstin } from '../common/gst';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;
const CODE_MSG = 'Code must be 1–30 letters, digits, - or _';

export class CreateDepartmentDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name: string;

  @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code: string;
}

export class UpdateDepartmentDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code?: string;

  /** Approves the department-head step; null clears it. */
  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  headId?: string | null;
}

export class CreateProjectDto {
  @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  client?: string;

  @IsOptional() @IsBoolean()
  billable?: boolean;
}

/** Leaves out null, which IsOptional would let through to a column that needs a value. */
const given = (_o: unknown, value: unknown) => value !== undefined;

export class UpdateCompanyDto {
  /** Hours an approval may wait before it moves up; the reminder goes out at half. */
  @ValidateIf(given) @IsInt() @Min(2) @Max(720)
  approvalSlaHours?: number;

  /** Whether approval emails carry a link that approves without signing in. Turning it off also stops links already sent. */
  @ValidateIf(given) @IsBoolean()
  emailApprovals?: boolean;

  /** The company's own registration, to tell its state from a supplier's. Null clears it. */
  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value)) @IsGstin()
  gstin?: string | null;
}

export class UpdateCategoryDto {
  /** Whether the company claims back the GST on these expenses. */
  @IsBoolean()
  gstCredit: boolean;
}

export class UpdateProjectDto {
  @IsOptional() @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code?: string;

  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  client?: string;

  @IsOptional() @IsBoolean()
  billable?: boolean;

  @IsOptional() @IsBoolean()
  active?: boolean;

  /** Approves the project-manager step; null clears it. */
  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  managerId?: string | null;
}
