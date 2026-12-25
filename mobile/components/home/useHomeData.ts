import { useCallback, useEffect, useState } from "react";
import { listMyContributions } from "@/lib/activity";
import {
  loadDiscoverFeed,
  loadSavedRequests,
  watchBillActivity,
  type DiscoverRequest,
} from "@/lib/discover";
import {
  billsNeedingHelp,
  closestOpenBill,
  nameFromSession,
  summariseGiving,
} from "@/lib/home";
import { loadMyProfile } from "@/lib/profile";
import { useSession } from "@/lib/session";

export interface HomeSnapshot {
  /** Greeting name: profile display name, first name, or the account name. */
  name: string | null;
  /** Exact integer kobo given so far, confirmed by the backend. */
  totalGivenKobo: number;
  /** How many bills the signed-in person follows (bookmarked). */
  billsFollowed: number;
  /** The open bill that is furthest along in being covered. */
  closestBill: DiscoverRequest | null;
  closestPercent: number;
  /** The bills the signed-in person follows, most recently saved first. */
  followedBills: DiscoverRequest[];
  /** Up to two open bills that still need help, for the signed-out Home. */
  needsHelp: DiscoverRequest[];
  /** True when the open-bills feed could not be read (never "none open"). */
  feedFailed: boolean;
}

const EMPTY_SNAPSHOT: HomeSnapshot = {
  name: null,
  totalGivenKobo: 0,
  billsFollowed: 0,
  closestBill: null,
  closestPercent: 0,
  followedBills: [],
  needsHelp: [],
  feedFailed: false,
};

/**
 * Everything the Home tab shows, read from the shared backend. Nothing here is
 * the authority for a total or a bill's status: the rows the server returns are.
 */
export function useHomeData() {
  const { session, accountsAvailable } = useSession();
  const [snapshot, setSnapshot] = useState<HomeSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accountsAvailable) {
      setSnapshot(EMPTY_SNAPSHOT);
      setError(null);
      setLoading(false);
      return;
    }

    const feed = await loadDiscoverFeed(12);
    const closest = closestOpenBill(feed.requests);
    const needsHelp = billsNeedingHelp(feed.requests, 2);

    if (!session) {
      setSnapshot({ ...EMPTY_SNAPSHOT, needsHelp, feedFailed: Boolean(feed.error) });
      setError(feed.error);
      setLoading(false);
      return;
    }

    const [profileResult, contributionsResult, savedResult] = await Promise.all([
      loadMyProfile(),
      listMyContributions(100),
      loadSavedRequests(),
    ]);

    const { totalGivenKobo } = summariseGiving(contributionsResult.items);

    setSnapshot({
      name:
        profileResult.profile?.displayName ??
        profileResult.profile?.firstName ??
        nameFromSession(session),
      totalGivenKobo,
      billsFollowed: savedResult.requests.length,
      closestBill: closest.bill,
      closestPercent: closest.percent,
      followedBills: savedResult.requests.slice(0, 3),
      needsHelp,
      feedFailed: Boolean(feed.error),
    });
    setError(
      feed.error ?? profileResult.error ?? contributionsResult.error ?? savedResult.error,
    );
    setLoading(false);
  }, [accountsAvailable, session]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live updates: a contribution or a review decision elsewhere refreshes Home
  // without the reader reopening the screen.
  useEffect(() => {
    if (!accountsAvailable) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = watchBillActivity(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void load();
      }, 600);
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  }, [accountsAvailable, load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  return { snapshot, loading, refreshing, error, refresh };
}
