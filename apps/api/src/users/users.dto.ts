import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lowerTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/** As people write it: +91 98765 43210, (020) 1234-5678. */
/** Spaces and dots as one space, and every kind of dash as a hyphen. Empty is none. */
export const cleanPhone = (value: unknown) => (typeof value === 'string' ? value.replace(/[\s.]+/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-').trim() || null : value);
export const PHONE = /^(?=(?:\D*\d){6,15}\D*$)\+?[\d ()-]{6,20}$/;

const IsPhone = () => (target: object, key: string) => {
  Matches(PHONE, { message: 'That is not a valid phone number. Use digits, with + and the country code in front if you like' })(target, key);
  IsOptional()(target, key);
  Transform(({ value }: { value: unknown }) => cleanPhone(value))(target, key);
};

/** More than anyone works on, so that a request stays small. */
export const MAX_PROJECTS = 100;

export class CreateUserDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name: string;

  @Transform(lowerTrim) @IsEmail() @MaxLength(254)
  email: string;

  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsEnum(Role, { each: true })
  roles?: Role[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  employeeCode?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  designation?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  grade?: string;

  @IsOptional() @IsUUID()
  departmentId?: string;

  @IsOptional() @IsUUID()
  managerId?: string;

  @IsPhone()
  phone?: string | null;

  /** In place of the department's. */
  @IsOptional() @IsUUID()
  costCenterId?: string | null;

  /** The projects they work on: all of them, so one left out is taken away. */
  @ValidateIf((_o, v) => v !== undefined) @IsArray() @ArrayMaxSize(MAX_PROJECTS) @ArrayUnique() @IsUUID(undefined, { each: true })
  projectIds?: string[];
}

/** Every field optional; send null for departmentId or managerId to clear it. */
export class UpdateUserDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsEnum(Role, { each: true })
  roles?: Role[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  employeeCode?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  designation?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(40)
  grade?: string;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  departmentId?: string | null;

  @ValidateIf((_o, v) => v !== null && v !== undefined) @IsUUID()
  managerId?: string | null;

  @IsPhone()
  phone?: string | null;

  /** In place of the department's. */
  @IsOptional() @IsUUID()
  costCenterId?: string | null;

  /** The projects they work on: all of them, so one left out is taken away. */
  @ValidateIf((_o, v) => v !== undefined) @IsArray() @ArrayMaxSize(MAX_PROJECTS) @ArrayUnique() @IsUUID(undefined, { each: true })
  projectIds?: string[];
}

export class ImportPeopleDto {
  /** From the check the admin saw, so that what is added is what they saw. */
  @IsString() @Length(64, 64)
  checked: string;
}
