import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateDelegationDto {
  @IsUUID()
  delegateId: string;

  @Matches(DATE, { message: 'startDate must be YYYY-MM-DD' })
  startDate: string;

  /** Inclusive. */
  @Matches(DATE, { message: 'endDate must be YYYY-MM-DD' })
  endDate: string;

  /** Admins only: set it up for someone who is already away. Defaults to the caller. */
  @IsOptional() @IsUUID()
  delegatorId?: string;
}

export class ListDelegationsQuery {
  /** "all" is for admins and auditors. */
  @IsOptional() @IsIn(['mine', 'all'])
  scope?: 'mine' | 'all';
}
