import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsObject, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { BankAccountDto } from '../bank-details/bank-details.dto';
import { BANK_FILE_FIELDS, BankFileField, BankFileLayout, DATE_FORMATS, DELIMITERS } from './bank-file';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const given = (_o: unknown, v: unknown) => v !== undefined;
/** Plain characters, and not a start that a spreadsheet would run as a formula. */
const SAFE = /^(?![=+\-@])[ !$-~]*$/;
const unsafe = (what: string) => ({ message: `${what} can use English letters, digits and common punctuation, and cannot start with = + - @` });

// @IsObject next to each @ValidateNested: on its own that also accepts a list.
export class ColumnDto {
  @IsIn(BANK_FILE_FIELDS)
  field: BankFileField;

  @Transform(trim) @IsString() @MaxLength(60) @Matches(SAFE, unsafe('A column heading'))
  heading: string;

  @ValidateIf(given) @Transform(trim) @IsString() @MaxLength(60) @Matches(SAFE, unsafe('Fixed text'))
  text?: string;
}

export class ModeTextDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(20) @Matches(SAFE, unsafe('The text for NEFT'))
  NEFT: string;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(20) @Matches(SAFE, unsafe('The text for IMPS'))
  IMPS: string;

  @Transform(trim) @IsString() @MaxLength(20) @Matches(SAFE, unsafe('The text for your own bank'))
  sameBank: string;
}

export class LayoutDto implements BankFileLayout {
  @IsIn(DELIMITERS)
  delimiter: BankFileLayout['delimiter'];

  @IsBoolean()
  headingRow: boolean;

  @IsIn(DATE_FORMATS)
  dateFormat: BankFileLayout['dateFormat'];

  @IsObject() @ValidateNested() @Type(() => ModeTextDto)
  modeText: ModeTextDto;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => ColumnDto)
  columns: ColumnDto[];
}

export class SaveSetupDto {
  @IsObject() @ValidateNested() @Type(() => LayoutDto)
  layout: LayoutDto;

  /** The company account the money leaves from. Leave out to keep the saved one, null to remove it. */
  @ValidateIf((_o, v) => v !== undefined && v !== null) @IsObject() @ValidateNested() @Type(() => BankAccountDto)
  account?: BankAccountDto | null;
}

export class PreviewDto {
  @IsObject() @ValidateNested() @Type(() => LayoutDto)
  layout: LayoutDto;
}
