import { day, STATUS_LABEL } from './format';
import type { ExpenseReportSummary, ExpenseStatus } from './types';

export const claimCount = (n: number) => `${n} ${n === 1 ? 'claim' : 'claims'}`;

/** "2 to 6 Nov 2026", or one day. */
export const reportDates = ({ firstDate, lastDate }: ExpenseReportSummary) =>
  !firstDate || !lastDate ? null : firstDate === lastDate ? day(firstDate) : `${day(firstDate)} to ${day(lastDate)}`;

/** "2 awaiting approval, 1 sent back". */
export const reportStatus = ({ statuses }: ExpenseReportSummary) =>
  (Object.keys(STATUS_LABEL) as ExpenseStatus[]).filter((s) => statuses[s]).map((s) => `${statuses[s]} ${s === 'DRAFT' ? (statuses[s] === 1 ? 'draft' : 'drafts') : STATUS_LABEL[s].toLowerCase()}`).join(', ');
