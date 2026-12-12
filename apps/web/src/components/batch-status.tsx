import { BATCH_STATUS_LABEL } from '@/lib/format';
import type { PaymentBatchStatus } from '@/lib/types';

const STYLE: Record<PaymentBatchStatus, string> = {
  OPEN: 'bg-violet-50 text-violet-800 ring-violet-300',
  PAID: 'bg-emerald-50 text-emerald-800 ring-emerald-300',
  CANCELLED: 'bg-slate-100 text-slate-700 ring-slate-300',
};

export function BatchStatusBadge({ status }: { status: PaymentBatchStatus }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STYLE[status]}`}>
      {BATCH_STATUS_LABEL[status]}
    </span>
  );
}
