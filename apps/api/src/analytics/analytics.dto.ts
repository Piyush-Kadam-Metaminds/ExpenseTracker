import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, NotContains } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Stands for claims without a department, project or client. */
export const NONE = 'none';
const HEX = '[0-9a-fA-F]';
const ID_OR_NONE = new RegExp(`^(none|${HEX}{8}-${HEX}{4}-${HEX}{4}-${HEX}{4}-${HEX}{12})$`);
/** Postgres text cannot hold this character. */
const NUL = '\0';

/** The slice every figure, chart and list is cut from. Each filter takes a `key` from the breakdowns. */
export class SliceQuery {
  /** Expense dates, both included. */
  @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from: string;

  @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to: string;

  @IsOptional() @IsUUID()
  categoryId?: string;

  @IsOptional() @Matches(ID_OR_NONE, { message: 'departmentId must be an ID or "none"' })
  departmentId?: string;

  @IsOptional() @Matches(ID_OR_NONE, { message: 'projectId must be an ID or "none"' })
  projectId?: string;

  @IsOptional() @IsUUID()
  userId?: string;

  /** Matched without regard to letter case or spaces around it. */
  @IsOptional() @IsString() @MaxLength(400) @NotContains(NUL)
  merchant?: string;

  /** Billable claims of one client: "none", or "=" and the client's name, so a client may be called "none". */
  @IsOptional() @NotContains(NUL) @Matches(/^(none|=.{1,400})$/s, { message: 'client must be "none" or "=" followed by a name' })
  client?: string;
}

export class RegisterQuery extends SliceQuery {
  /** Approved claims by expense date, or what was paid back to people by payment date. */
  @IsOptional() @IsIn(['expenses', 'reimbursements'])
  report?: 'expenses' | 'reimbursements';
}

export class ClaimsQuery extends SliceQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  offset?: number;
}

export const CREDITS = ['READY', 'CHECK', 'NO_CREDIT'] as const;
export type Credit = (typeof CREDITS)[number];

export class RangeQuery {
  /** Expense dates, both included. */
  @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from: string;

  @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to: string;
}

export class GstFileQuery extends RangeQuery {}

export class PagedRange extends RangeQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  offset?: number;
}

export class GstQuery extends PagedRange {
  /** Which claims to list. The totals always cover all of them. */
  @IsOptional() @IsIn([...CREDITS, 'NO_DETAILS'])
  credit?: Credit | 'NO_DETAILS';
}
