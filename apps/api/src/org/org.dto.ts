import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf, ValidateNested } from 'class-validator';
import { isSupportedTimezone } from '../auth/auth.dto';
import { isRealDate } from '../common/dates';
import { IsGstin } from '../common/gst';
import { FIELD_TYPES, FieldType } from './category-fields';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,29}$/;
const CODE_MSG = 'Code must be 1–30 letters, digits, - or _';

/** A day as YYYY-MM-DD, or null to clear it. */
const IsDay = (label: string) => (target: object, key: string) => {
  ValidateBy({ name: 'isDay', validator: { validate: (v) => typeof v === 'string' && /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v) && isRealDate(v), defaultMessage: () => `${label} is not a real date` } })(target, key);
  IsOptional()(target, key);
};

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

  /** Null clears it. */
  @IsOptional() @IsUUID()
  costCenterId?: string | null;
}

export class CreateCostCenterDto {
  @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name: string;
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

  @IsDay('The first day')
  startsOn?: string | null;

  @IsDay('The last day')
  endsOn?: string | null;
}

/** Leaves out null, which IsOptional would let through to a column that needs a value. */
const given = (_o: unknown, value: unknown) => value !== undefined;

const LINE = /^[^\p{Cc}\p{Cs}]+$/u;
const emptyIsNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class UpdateCostCenterDto {
  @ValidateIf(given) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @ValidateIf(given) @IsBoolean()
  active?: boolean;
}

const lowerOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value);

export class UpdateCompanyDto {
  @ValidateIf(given) @Transform(trim) @Matches(LINE, { message: 'Enter the name of the company, on one line' }) @MaxLength(120)
  name?: string;

  /** As registered, if that is another name. */
  @IsOptional() @Transform(emptyIsNull) @Matches(LINE, { message: 'Write the registered name on one line' }) @MaxLength(200)
  legalName?: string | null;

  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value))
  @Matches(/^[A-Z]{5}\d{4}[A-Z]$/, { message: 'That is not a valid PAN: 5 letters, 4 digits and a letter' })
  pan?: string | null;

  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim() || null : value))
  @Matches(/^[^\p{Cs}\p{Cc}]*(\n[^\p{Cs}\p{Cc}]*)*$/u, { message: 'The address has characters that cannot be used' }) @MaxLength(500)
  address?: string | null;

  /** 1 is January. */
  @ValidateIf(given) @IsInt() @Min(1) @Max(12)
  fiscalYearStartMonth?: number;

  @ValidateIf(given) @IsString() @MaxLength(64)
  @ValidateBy({ name: 'isTimezone', validator: { validate: (v) => typeof v === 'string' && isSupportedTimezone(v), defaultMessage: () => 'Unknown time zone' } })
  timezone?: string;

  /** The setup guide was gone through. It does not open by itself again. */
  @ValidateIf(given) @IsIn([true])
  setupDone?: true;

  /** Hours an approval may wait before it moves up; the reminder goes out at half. */
  @ValidateIf(given) @IsInt() @Min(2) @Max(720)
  approvalSlaHours?: number;

  /** Whether approval emails carry a link that approves without signing in. Turning it off also stops links already sent. */
  @ValidateIf(given) @IsBoolean()
  emailApprovals?: boolean;

  /** The company's own registration, to tell its state from a supplier's. Null clears it. */
  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value)) @IsGstin()
  gstin?: string | null;

  /** Up to this amount, a claim without its receipt can be submitted with a reason. 0 turns it off. */
  @ValidateIf(given) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999)
  receiptDeclarationUpTo?: number;

  /** People in this Google Workspace domain can sign in with Google. Null turns it off. */
  @IsOptional() @Transform(lowerOrNull)
  @Matches(/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, { message: 'Enter the domain of your Google Workspace, such as example.com' })
  @ValidateBy({ name: 'notGmail', validator: { validate: (v) => v !== 'gmail.com' && v !== 'googlemail.com', defaultMessage: () => 'Personal Gmail accounts cannot be used. Enter the domain of your Google Workspace' } })
  googleDomain?: string | null;

  /** People in this Microsoft Entra tenant can sign in with Microsoft. Null turns it off. */
  @IsOptional() @Transform(lowerOrNull) @IsUUID('all', { message: 'The tenant ID is a code like 3f2504e0-4f89-41d3-9a0c-0305e82c3301, from the Overview page of Microsoft Entra ID' })
  entraTenantId?: string | null;
}


const IsLabel = (label: string, max: number) => (target: object, key: string) => {
  MaxLength(max, { message: `${label} can have at most ${max} characters` })(target, key);
  Matches(LINE, { message: `${label} is needed, on one line` })(target, key);
  Transform(trim)(target, key);
};
const IsGlCode = () => (target: object, key: string) => {
  Matches(/^[\w][\w ./-]{0,29}$/, { message: 'A GL code has 1 to 30 letters, digits, spaces, or . / - _' })(target, key);
  IsOptional()(target, key);
  Transform(emptyIsNull)(target, key);
};

export class CategoryFieldDto {
  /** Left out for a new field. */
  @IsOptional() @IsString() @MaxLength(40)
  key?: string;

  @IsLabel('The name of a field', 60)
  label: string;

  @IsIn(FIELD_TYPES)
  type: FieldType;

  @IsBoolean()
  required: boolean;

  @ValidateIf((f: CategoryFieldDto) => f.type === 'CHOICE')
  @IsArray() @ArrayMinSize(2, { message: 'A list needs at least 2 choices' }) @ArrayMaxSize(50) @ArrayUnique({ message: 'A choice is in the list twice' })
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v)) : value))
  @Matches(LINE, { each: true, message: 'A choice cannot be empty' }) @MaxLength(60, { each: true, message: 'A choice can have at most 60 characters' })
  options?: string[];

  @IsBoolean()
  active: boolean;
}

export class SubcategoryDto {
  /** Left out for a new one. */
  @IsOptional() @IsUUID()
  id?: string;

  @IsLabel('The name of a sub-category', 60)
  name: string;

  @IsGlCode()
  glCode?: string | null;

  @IsBoolean()
  active: boolean;
}

/** With those out of use, which claims may still hold answers to. */
export const MAX_FIELDS = 60;
export const TOO_MANY_FIELDS = `A category can have at most ${MAX_FIELDS} fields, with those out of use. Use one of those again`;

/** Whatever is left out stays as it is. */
export class UpdateCategoryDto {
  /** As it was read. With it, the change is refused when someone else has changed the category since. */
  @ValidateIf(given) @IsISO8601({ strict: true })
  updatedAt?: string;

  @ValidateIf(given) @IsLabel('The name', 80)
  name?: string;

  /** Null clears it. */
  @IsGlCode()
  glCode?: string | null;

  /** A receipt is needed to submit a claim above this amount. */
  @ValidateIf(given) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999)
  receiptRequiredAbove?: number;

  /** Whether the company claims back the GST on these expenses. */
  @ValidateIf(given) @IsBoolean()
  gstCredit?: boolean;

  /** Whether a new claim starts out billable to the client. */
  @ValidateIf(given) @IsBoolean()
  billable?: boolean;

  /** One out of use cannot be chosen for new claims. */
  @ValidateIf(given) @IsBoolean()
  active?: boolean;

  /** In the order of the form. Existing ones that are left out go out of use. */
  @ValidateIf(given) @IsArray() @ArrayMaxSize(MAX_FIELDS, { message: TOO_MANY_FIELDS }) @ValidateNested({ each: true }) @Type(() => CategoryFieldDto)
  fields?: CategoryFieldDto[];

  /** Existing ones that are left out stay as they are. */
  @ValidateIf(given) @IsArray() @ArrayMaxSize(100) @ArrayUnique((s: SubcategoryDto) => (typeof s?.name === 'string' ? s.name.trim().toLowerCase() : s), { message: 'A sub-category is in the list twice' }) @ValidateNested({ each: true }) @Type(() => SubcategoryDto)
  subcategories?: SubcategoryDto[];
}

export class CreateCategoryDto {
  @IsLabel('The name', 80)
  name: string;

  @Transform(upperTrim) @Matches(CODE, { message: CODE_MSG })
  code: string;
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

  /** Null clears it. */
  @IsDay('The first day')
  startsOn?: string | null;

  /** Null clears it. */
  @IsDay('The last day')
  endsOn?: string | null;
}
