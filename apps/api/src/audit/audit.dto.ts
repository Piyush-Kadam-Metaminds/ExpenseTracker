import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { AuditKind, AUDIT_KINDS } from './audit-kinds';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class AuditQuery {
  /** Company dates, both included. */
  @IsOptional() @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional() @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  /** Who did it. */
  @IsOptional() @IsUUID()
  userId?: string;

  @IsOptional() @IsIn(Object.keys(AUDIT_KINDS))
  kind?: AuditKind;

  /** The `next` of the page before. */
  @IsOptional() @Matches(/^20\d{2}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z_\d{1,18}$/, { message: 'before must come from an earlier page' })
  before?: string;
}
