/**
 * Helpr: clearly-labelled example bills.
 *
 * The backend seeds real example rows (flagged `is_example`) so no feed is ever
 * empty on a fresh install. This module is the offline/client-side fallback for
 * the same thing: a small set of ready-made bills the app can show when the
 * backend has not answered yet or returned nothing.
 *
 * Every one of these is labelled as an example — on the card and on the bill —
 * so nobody mistakes it for a real neighbour's appeal. They are display-only:
 * their ids are not backend ids, so an example card must never be opened as a
 * real bill request.
 */

import type { BillCategory, DiscoverRequest } from "@/lib/discover";

/** A feed row that may be an example (real rows carry `isExample: false`). */
export type FeedBill = DiscoverRequest & { isExample?: boolean };

export type ExampleBill = FeedBill & { isExample: true };

/** Fixed ids so an example is recognisable anywhere in the app. */
export const EXAMPLE_BILL_IDS = [
  "example-electricity-ikeja",
  "example-healthcare-clinic",
  "example-education-school-fees",
  "example-water-board",
] as const;

/** True when this row is one of the clearly-labelled examples. */
export function isExampleBill(bill: Pick<FeedBill, "id" | "isExample"> | null | undefined): boolean {
  if (!bill) return false;
  if (bill.isExample === true) return true;
  return (EXAMPLE_BILL_IDS as readonly string[]).includes(bill.id);
}

/** True for an example's non-backend id, so navigation can be blocked. */
export function isExampleBillId(id: string | null | undefined): boolean {
  if (!id) return false;
  return (EXAMPLE_BILL_IDS as readonly string[]).includes(id);
}

const EXAMPLE_NOTE = "Example bill, shown so the feed is never empty. Not a real request.";

function example(input: {
  id: string;
  category: BillCategory;
  providerName: string;
  summary: string;
  targetKobo: number;
  fundedKobo: number;
  dueDate: string;
  submittedAt: string;
}): ExampleBill {
  const targetKobo = Math.max(0, Math.trunc(input.targetKobo));
  const fundedKobo = Math.min(targetKobo, Math.max(0, Math.trunc(input.fundedKobo)));
  return {
    id: input.id,
    requesterName: "Example bill",
    avatarUrl: null,
    category: input.category,
    summary: `${EXAMPLE_NOTE} ${input.summary}`,
    providerName: input.providerName,
    targetKobo,
    fundedKobo,
    remainingKobo: Math.max(0, targetKobo - fundedKobo),
    currency: "NGN",
    verificationStatus: "approved",
    status: "approved",
    state: null,
    dueDate: input.dueDate,
    submittedAt: input.submittedAt,
    savedByMe: false,
    isExample: true,
  };
}

/**
 * Four ready-made bills, mirroring the seeded example rows: one electricity,
 * one healthcare, one education and one water bill, each partly funded so the
 * progress bar shows something real.
 */
export const EXAMPLE_BILLS: ExampleBill[] = [
  example({
    id: EXAMPLE_BILL_IDS[0],
    category: "electricity",
    providerName: "Ikeja Electric",
    summary: "A sample monthly electricity bill back how a utility request looks on Helpr.",
    targetKobo: 1850000,
    fundedKobo: 640000,
    dueDate: "2026-03-12",
    submittedAt: "2026-02-20T09:00:00.000Z",
  }),
  example({
    id: EXAMPLE_BILL_IDS[1],
    category: "healthcare",
    providerName: "St Mary's Community Clinic",
    summary: "A sample clinic invoice back how a medical request appears on Helpr.",
    targetKobo: 4500000,
    fundedKobo: 1150000,
    dueDate: "2026-03-08",
    submittedAt: "2026-02-18T09:00:00.000Z",
  }),
  example({
    id: EXAMPLE_BILL_IDS[2],
    category: "education",
    providerName: "Grace Model College",
    summary: "A sample school fee request used to show how education bills look on Helpr.",
    targetKobo: 3200000,
    fundedKobo: 500000,
    dueDate: "2026-03-20",
    submittedAt: "2026-02-16T09:00:00.000Z",
  }),
  example({
    id: EXAMPLE_BILL_IDS[3],
    category: "water",
    providerName: "Lagos Water Corporation",
    summary: "A sample water board bill back how a utility request looks on Helpr.",
    targetKobo: 900000,
    fundedKobo: 300000,
    dueDate: "2026-03-10",
    submittedAt: "2026-02-14T09:00:00.000Z",
  }),
];

export interface ExampleFillOptions {
  /** Only fill with examples in this category (used by the Discover filter). */
  category?: BillCategory | null;
  /** Only fill with examples matching this search text. */
  query?: string;
  /** How many bills a feed should show at minimum. Defaults to three. */
  minimum?: number;
}

function matchesQuery(bill: ExampleBill, query: string): boolean {
  if (query.length === 0) return true;
  const haystack = [
    bill.summary ?? "",
    bill.providerName ?? "",
    bill.requesterName ?? "",
    bill.category,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

/**
 * Adds clearly-marked example bills to a feed that would otherwise look empty.
 * Real bills always come first; examples only fill the gap up to `minimum`, and
 * nothing is added once the feed already has enough real bills.
 */
export function withExampleBills(bills: FeedBill[], options: ExampleFillOptions = {}): FeedBill[] {
  const minimum = Math.max(1, Math.trunc(options.minimum ?? 3));
  const realCount = bills.filter((bill) => !isExampleBill(bill)).length;
  if (realCount >= minimum) return bills;

  const query = (options.query ?? "").trim().toLowerCase();
  const alreadyShown = new Set(bills.map((bill) => bill.id));

  const candidates = EXAMPLE_BILLS.filter((bill) => {
    if (alreadyShown.has(bill.id)) return false;
    if (options.category && bill.category !== options.category) return false;
    return matchesQuery(bill, query);
  });

  const needed = minimum - realCount;
  if (needed <= 0 || candidates.length === 0) return bills;

  return [...bills, ...candidates.slice(0, needed)];
}

/** Examples alone, for a feed that could not be loaded at all. */
export function exampleBills(options: ExampleFillOptions = {}): ExampleBill[] {
  const query = (options.query ?? "").trim().toLowerCase();
  return EXAMPLE_BILLS.filter((bill) => {
    if (options.category && bill.category !== options.category) return false;
    return matchesQuery(bill, query);
  });
}
