import { Prisma } from '@prisma/client';
import { fromDateString, toDateString } from '../common/dates';

/** A claim for software or tools, with what it says about how it is paid. */
export interface SubscriptionClaim {
  id: string;
  date: string;
  userId: string;
  merchantKey: string;
  merchant: string;
  departmentId: string | null;
  department: string | null;
  subcategoryId: string | null;
  plan: string | null;
  seats: string | null;
  cycle: string | null;
  owner: string | null;
  renewal: string | null;
  amount: Prisma.Decimal;
}

export interface Subscription {
  /** The last claim for it. */
  id: string;
  merchant: string;
  plan: string | null;
  department: string | null;
  seats: string | null;
  cycle: string | null;
  owner: string | null;
  renewal: string | null;
  lastDate: string;
  amount: Prisma.Decimal;
  /** How many claims there are for it, as far back as was read. */
  claims: number;
  /** What it costs in a year at the last price, if it says how often it is billed. */
  yearly: Prisma.Decimal | null;
}

/**
 * Days between payments, how much earlier one may come, how often one comes in a year, and after how many
 * days without one it has probably stopped.
 */
const CYCLES: Record<string, { days: number; early: number; times: number; gone: number }> = {
  monthly: { days: 30, early: 12, times: 12, gone: 62 },
  quarterly: { days: 91, early: 25, times: 4, gone: 186 },
  yearly: { days: 365, early: 45, times: 1, gone: 400 },
};
const ONE_TIME = 'one-time';
/** A renewal date that passed without a new claim stays on the list this long. */
const PASSED_DAYS = 90;

export const daysFrom = (date: string, days: number) => toDateString(new Date(fromDateString(date).getTime() + days * 86_400_000));
const daysBetween = (a: string, b: string) => Math.abs(fromDateString(a).getTime() - fromDateString(b).getTime()) / 86_400_000;
const cycleOf = (x: { cycle: string | null }) => x.cycle?.toLowerCase() ?? '';

/** A renewal date that still lay ahead when it was claimed. */
const ahead = (c: SubscriptionClaim) => (c.renewal !== null && c.renewal > c.date ? c.renewal : null);

interface Line extends SubscriptionClaim {
  claims: number;
}

/** When the next payment is expected, less how much earlier it may come. */
function dueFrom(line: Line): { day: string; from: string } {
  const cycle = cycleOf(line);
  const { days, early } = CYCLES[cycle] ?? CYCLES.yearly;
  const byRenewal = line.renewal !== null && cycle !== 'monthly' && cycle !== 'quarterly';
  const day = byRenewal ? line.renewal! : daysFrom(line.date, days);
  return { day, from: daysFrom(day, -early) };
}

/** Whether the claim can be the next payment for this line. */
function follows(claim: SubscriptionClaim, line: Line): boolean {
  if ((cycleOf(claim) === ONE_TIME) !== (cycleOf(line) === ONE_TIME)) return false;
  if (claim.plan && line.plan && claim.plan.toLowerCase() !== line.plan.toLowerCase()) return false;
  if (claim.subcategoryId && line.subcategoryId && claim.subcategoryId !== line.subcategoryId) return false;
  if (claim.date < dueFrom(line).from) return false;
  // One that says nothing about how it is paid is only taken for the next payment when the price is like the last one.
  return !!claim.cycle || !!claim.renewal || (claim.amount.gte(line.amount.div(2)) && claim.amount.lte(line.amount.mul(2)));
}

/** The line this claim fits best: the same plan and sub-category, then the date it was expected. */
function bestOf(claim: SubscriptionClaim, lines: Line[]): Line | undefined {
  const unlike = (l: Line) => (claim.plan?.toLowerCase() === l.plan?.toLowerCase() ? 0 : 10_000) + (claim.subcategoryId === l.subcategoryId ? 0 : 5_000) + Math.min(4_000, daysBetween(claim.date, dueFrom(l).day));
  let best: Line | undefined;
  for (const line of lines) if (follows(claim, line) && (!best || unlike(line) < unlike(best))) best = line;
  return best;
}

function add(claim: SubscriptionClaim, line: Line): void {
  const cycle = claim.cycle ?? line.cycle;
  const oftener = ['monthly', 'quarterly'].includes(cycleOf({ cycle }));
  // Paying is what renews something billed once a year. A monthly payment leaves the end of the contract where it was.
  const kept = oftener && line.renewal !== null && line.renewal > claim.date ? line.renewal : null;
  Object.assign(line, {
    ...claim,
    plan: claim.plan ?? line.plan,
    subcategoryId: claim.subcategoryId ?? line.subcategoryId,
    seats: claim.seats ?? line.seats,
    owner: claim.owner ?? line.owner,
    cycle,
    renewal: ahead(claim) ?? kept,
    claims: line.claims + 1,
  });
}

function hasStopped(line: Line, today: string): boolean {
  const cycle = cycleOf(line);
  if (line.renewal !== null && cycle !== 'monthly' && cycle !== 'quarterly') return line.renewal < daysFrom(today, -PASSED_DAYS);
  // Bought once, without an end.
  if (cycle === ONE_TIME) return true;
  return line.date < daysFrom(today, -(CYCLES[cycle] ?? CYCLES.yearly).gone);
}

/**
 * What the company pays for again and again. The claims, oldest first, are strung together: one that comes
 * when the next payment for the same merchant and department is due continues that line, first of all the
 * person's own. One that comes too soon is something else beside it, such as a second seat or domain. Later
 * claims often leave out what the first one said, so each line keeps the last thing said about it.
 */
export function subscriptionsFrom(claims: SubscriptionClaim[], today: string): { items: Subscription[]; unknown: number } {
  const byPlace = new Map<string, { all: Line[]; byUser: Map<string, Line[]> }>();
  const aYearAgo = daysFrom(today, -365);
  let unknown = 0;
  for (const claim of claims) {
    const place = JSON.stringify([claim.merchantKey, claim.departmentId]);
    const lines = byPlace.get(place) ?? { all: [], byUser: new Map<string, Line[]>() };
    byPlace.set(place, lines);
    const own = lines.byUser.get(claim.userId) ?? [];
    let line = bestOf(claim, own) ?? bestOf(claim, lines.all);
    if (line) {
      const before = line.userId;
      add(claim, line);
      if (before !== claim.userId) lines.byUser.set(before, lines.byUser.get(before)!.filter((l) => l !== line));
    } else if (claim.cycle || claim.renewal) {
      line = { ...claim, renewal: ahead(claim), claims: 1 };
      lines.all.push(line);
    } else {
      if (claim.date > aYearAgo) unknown++;
      continue;
    }
    if (!own.includes(line)) lines.byUser.set(claim.userId, [...own, line]);
  }
  const items = [...byPlace.values()]
    .flatMap((l) => l.all)
    .filter((l) => !hasStopped(l, today))
    .map(({ id, merchant, plan, department, seats, cycle, owner, renewal, date, amount, claims: count }): Subscription => {
      const times = CYCLES[cycleOf({ cycle })]?.times;
      return { id, merchant, plan, department, seats, cycle, owner, renewal, lastDate: date, amount, claims: count, yearly: times ? amount.mul(times) : null };
    })
    .sort((a, b) => (a.renewal ?? '9').localeCompare(b.renewal ?? '9') || a.merchant.localeCompare(b.merchant) || a.id.localeCompare(b.id));
  return { items, unknown };
}
