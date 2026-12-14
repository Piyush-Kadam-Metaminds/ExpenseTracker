import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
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
  MaxLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lowerTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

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
}

export class ImportPeopleDto {
  /** From the check the admin saw, so that what is added is what they saw. */
  @IsString() @Length(64, 64)
  checked: string;
}
