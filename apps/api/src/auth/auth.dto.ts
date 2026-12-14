import { Transform } from 'class-transformer';
import { IsEmail, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { IsGstin } from '../common/gst';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lowerTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class RegisterCompanyDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  companyName: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(200)
  legalName?: string;

  @IsOptional() @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @IsGstin()
  gstin?: string;

  @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'baseCurrency must be a 3-letter ISO code' })
  baseCurrency?: string;

  @IsOptional() @IsInt() @Min(1) @Max(12)
  fiscalYearStartMonth?: number;

  @IsOptional() @IsString() @MaxLength(64)
  timezone?: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  adminName: string;

  @Transform(lowerTrim) @IsEmail() @MaxLength(254)
  email: string;

  @IsString()
  password: string;
}

export class LoginDto {
  @Transform(lowerTrim) @IsEmail() @MaxLength(254)
  email: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  password: string;
}

export class AcceptInviteDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  token: string;

  @IsString()
  password: string;
}

export class ForgotPasswordDto {
  @Transform(lowerTrim) @IsEmail() @MaxLength(254)
  email: string;
}

export class ResetPasswordDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  token: string;

  @IsString()
  password: string;
}

export class ChangePasswordDto {
  @IsString() @IsNotEmpty() @MaxLength(200)
  currentPassword: string;

  @IsString()
  newPassword: string;
}

/** A code from the app or an email, or a recovery code. Spaces and dashes do not matter. */
export class CodeDto {
  @IsString() @IsNotEmpty() @MaxLength(40)
  code: string;
}

export class ConfirmChangeDto {
  @IsString() @IsNotEmpty() @MaxLength(200)
  currentPassword: string;

  /** Needed once there is an authenticator app. */
  @IsOptional() @IsString() @MaxLength(40)
  code?: string;
}

/** Accepts any IANA name the runtime can format, including aliases such as Asia/Kolkata and Asia/Calcutta. */
export function isSupportedTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
