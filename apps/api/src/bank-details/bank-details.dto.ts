import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);
const noSpaces = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value);
const code = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s/g, '').toUpperCase() : value);

export class BankAccountDto {
  @Transform(noSpaces) @Matches(/^\d{6,24}$/, { message: 'The account number must be 6 to 24 digits' })
  accountNumber: string;

  @Transform(code) @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'The IFSC must be 11 characters: four letters, a zero, then six letters or digits' })
  ifsc: string;
}

export class SaveBankDetailsDto extends BankAccountDto {
  /** Goes into the bank file as typed, so only characters that are safe there. */
  @Transform(trim) @MaxLength(100)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 .&'()/-]*$/, { message: "Enter the name as the bank has it, using English letters, digits, spaces and . & ' ( ) / -" })
  holderName: string;

  /** Someone at an unlocked computer must not be able to redirect another person's money. */
  @IsString() @IsNotEmpty() @MaxLength(200)
  currentPassword: string;
}
