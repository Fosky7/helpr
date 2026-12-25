import { requireBackend } from "@/lib/backend";

/**
 * Helpr: the donor leaderboard.
 *
 * Donations themselves stay private (a donor only reads their own rows in
 * `contributions`). The ranking comes from one read-only server function that
 * returns a rank, a display name, an avatar and a verified total — nothing
 * else. The phone never computes a rank from data it cannot see.
 */

export interface LeaderboardEntry {
  rank: number;
  donorId: string;
  displayName: string;
  initials: string;
  avatarUrl: string | null;
  totalKobo: number;
  gifts: number;
  isViewer: boolean;
}

export interface LeaderboardResult {
  entries: LeaderboardEntry[];
  error: string | null;
}

interface LeaderboardRow {
  rank: number | string;
  donor_id: string;
  display_name: string | null;
  avatar_url: string | null;
  total_kobo: number | string | null;
  gifts: number | string | null;
  is_viewer: boolean | null;
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "We could not load the leaderboard right now. Please try again.";
}

/** Up to two initials for the placeholder avatar. */
export function initialsForDonor(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return "H";
  const letters = words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  return letters.length > 0 ? letters : "H";
}

function toEntry(row: LeaderboardRow): LeaderboardEntry {
  const displayName = (row.display_name ?? "").trim() || "A Helpr donor";
  return {
    rank: Math.max(0, Math.trunc(Number(row.rank ?? 0))),
    donorId: String(row.donor_id ?? ""),
    displayName,
    initials: initialsForDonor(displayName),
    avatarUrl: row.avatar_url,
    totalKobo: Math.max(0, Math.trunc(Number(row.total_kobo ?? 0))),
    gifts: Math.max(0, Math.trunc(Number(row.gifts ?? 0))),
    isViewer: row.is_viewer === true,
  };
}

/**
 * Donors ranked by verified total contributed, highest first. The signed-in
 * donor's own row is always included (even outside the top of the list) and is
 * flagged `isViewer` so the screen can highlight it.
 */
export async function loadDonorLeaderboard(limit = 50): Promise<LeaderboardResult> {
  try {
    const db = requireBackend();

    let viewerId: string | null = null;
    try {
      const auth = await db.auth.getUser();
      viewerId = auth.data.user?.id ?? null;
    } catch {
      viewerId = null;
    }

    const { data, error } = await db.rpc("donor_leaderboard", {
      p_limit: limit,
      p_viewer: viewerId,
    });

    if (error) return { entries: [], error: messageOf(error) };

    const rows = (data ?? []) as unknown as LeaderboardRow[];
    const entries = rows
      .map(toEntry)
      .filter((entry) => entry.donorId.length > 0)
      .sort((a, b) => a.rank - b.rank);

    return { entries, error: null };
  } catch (error) {
    return { entries: [], error: messageOf(error) };
  }
}

/** The viewer's own entry, when they have contributed and rank on the board. */
export function viewerEntry(entries: LeaderboardEntry[]): LeaderboardEntry | null {
  return entries.find((entry) => entry.isViewer) ?? null;
}
