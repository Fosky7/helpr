/**
 * Helpr: the in-app notification inbox.
 *
 * Notifications are written only by trusted backend code (triggers and server
 * functions). The phone app reads its own inbox and may mark items as read,
 * nothing more: a notification's title, body and links can never be edited here.
 */

import { requireBackend } from "@/lib/backend";

export type NotificationKind =
  | "contribution_received"
  | "contribution_verified"
  | "bill_fully_funded"
  | "request_status"
  | "settlement_update"
  | "refund_update"
  | "dispute_update"
  | "account_security"
  | "system";

const KINDS: NotificationKind[] = [
  "contribution_received",
  "contribution_verified",
  "bill_fully_funded",
  "request_status",
  "settlement_update",
  "refund_update",
  "dispute_update",
  "account_security",
  "system",
];

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  data: Record<string, unknown>;
  billRequestId: string | null;
  contributionId: string | null;
  refundRequestId: string | null;
  disputeId: string | null;
  settlementId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationKindMeta {
  label: string;
  /** Ionicons name shown beside the notification. */
  icon: string;
}

const COLUMNS =
  "id, kind, title, body, data, bill_request_id, contribution_id, refund_request_id, dispute_id, settlement_id, read_at, created_at";

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "Something went wrong. Check your connection and try again.";
}

function toKind(value: unknown): NotificationKind {
  return KINDS.includes(value as NotificationKind) ? (value as NotificationKind) : "system";
}

function toData(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: unknown;
  bill_request_id: string | null;
  contribution_id: string | null;
  refund_request_id: string | null;
  dispute_id: string | null;
  settlement_id: string | null;
  read_at: string | null;
  created_at: string;
}

function toNotification(row: NotificationRow): NotificationItem {
  return {
    id: row.id,
    kind: toKind(row.kind),
    title: row.title,
    body: row.body,
    data: toData(row.data),
    billRequestId: row.bill_request_id,
    contributionId: row.contribution_id,
    refundRequestId: row.refund_request_id,
    disputeId: row.dispute_id,
    settlementId: row.settlement_id,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

function firstRow(data: unknown): NotificationRow | null {
  if (Array.isArray(data)) return (data[0] as NotificationRow | undefined) ?? null;
  return (data as NotificationRow | null) ?? null;
}

async function currentUserId(): Promise<string | null> {
  const { data, error } = await requireBackend().auth.getUser();
  if (error) return null;
  return data.user?.id ?? null;
}

/** A human label and icon for each notification category. */
export function notificationKindMeta(kind: NotificationKind): NotificationKindMeta {
  switch (kind) {
    case "contribution_received":
      return { label: "Contribution", icon: "heart-outline" };
    case "contribution_verified":
      return { label: "Contribution confirmed", icon: "checkmark-circle-outline" };
    case "bill_fully_funded":
      return { label: "Bill fully funded", icon: "flag-outline" };
    case "request_status":
      return { label: "Request update", icon: "document-text-outline" };
    case "settlement_update":
      return { label: "Settlement", icon: "business-outline" };
    case "refund_update":
      return { label: "Refund", icon: "return-up-back-outline" };
    case "dispute_update":
      return { label: "Report", icon: "chatbox-ellipses-outline" };
    case "account_security":
      return { label: "Account security", icon: "shield-checkmark-outline" };
    default:
      return { label: "Helpr", icon: "information-circle-outline" };
  }
}

/**
 * True when this notification is about a bill the reader follows (approved or
 * paid), so the inbox can show it as a followed-bill update.
 */
export function isFollowedBillUpdate(item: NotificationItem): boolean {
  if (!item.billRequestId) return false;
  if (item.data && item.data.followed === true) return true;
  return item.kind === "request_status" || item.kind === "settlement_update";
}

/** "Just now", "12 min ago", "3 h ago", "Yesterday" or a short date. */
export function formatNotificationTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diffMs = Date.now() - then;
  if (diffMs <= 0) return "Just now";

  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;

  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;

  try {
    return new Date(then).toLocaleDateString("en-NG", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return new Date(then).toISOString().slice(0, 10);
  }
}

/** The signed-in account's inbox, newest first. */
export async function listNotifications(
  options: { limit?: number; unreadOnly?: boolean; before?: string | null } = {},
): Promise<{ items: NotificationItem[]; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { items: [], error: null };

    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 40), 1), 100);
    let query = requireBackend()
      .from("notifications")
      .select(COLUMNS)
      .eq("recipient_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (options.unreadOnly) query = query.is("read_at", null);
    if (options.before) query = query.lt("created_at", options.before);

    const { data, error } = await query;
    if (error) return { items: [], error: messageOf(error) };

    const rows = (data ?? []) as unknown as NotificationRow[];
    return { items: rows.map(toNotification), error: null };
  } catch (error) {
    return { items: [], error: messageOf(error) };
  }
}

/** How many unread notifications the signed-in account has. */
export async function loadUnreadCount(): Promise<{ count: number; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { count: 0, error: null };

    const { count, error } = await requireBackend()
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .is("read_at", null);

    if (error) return { count: 0, error: messageOf(error) };
    return { count: count ?? 0, error: null };
  } catch (error) {
    return { count: 0, error: messageOf(error) };
  }
}

/** Marks one notification as read. The backend only ever records the read time. */
export async function markNotificationRead(
  notificationId: string,
): Promise<{ item: NotificationItem | null; error: string | null }> {
  try {
    const { data, error } = await requireBackend().rpc("mark_notification_read", {
      p_id: notificationId,
    });
    if (error) return { item: null, error: messageOf(error) };

    const row = firstRow(data);
    if (!row) return { item: null, error: "We could not update that notification." };
    return { item: toNotification(row), error: null };
  } catch (error) {
    return { item: null, error: messageOf(error) };
  }
}

/** Marks every unread notification as read; returns how many changed. */
export async function markAllNotificationsRead(): Promise<{ changed: number; error: string | null }> {
  try {
    const { data, error } = await requireBackend().rpc("mark_all_notifications_read");
    if (error) return { changed: 0, error: messageOf(error) };
    const changed = typeof data === "number" ? data : Number(data ?? 0);
    return { changed: Number.isFinite(changed) ? changed : 0, error: null };
  } catch (error) {
    return { changed: 0, error: messageOf(error) };
  }
}
