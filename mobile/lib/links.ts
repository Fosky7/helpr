/**
 * Helpr: deep links for checkout and contribution confirmations.
 *
 * Only links that belong to Helpr's own scheme or the Helpr web domain are
 * accepted, and only known checkout paths are turned into in-app destinations.
 * Nothing here can carry a seed, a password or a payment amount that the app
 * would trust — a link only opens a screen, the server decides what is true.
 */

import * as Linking from "expo-linking";

/** In-app path that Paystack returns the donor to after checkout. */
export const CHECKOUT_CALLBACK_PATH = "contribute";

/**
 * Older callback paths already written into payments started before this
 * build. They still land on the contribution screen instead of "not found".
 */
const LEGACY_CALLBACK_PATH = "checkout/callback";

/** In-app path names that open the contribution screen. */
const CONTRIBUTE_PATHS = ["contribute", "contribution", "contributions"];

/** Hosts the app accepts when a link arrives over https. */
const WEB_HOSTS = ["helpr.ng", "www.helpr.ng", "app.helpr.ng"];

/** Where a checkout link points inside the app. */
export interface CheckoutLink {
  /** The Paystack reference carried by the link, when there is one. */
  reference: string | null;
  /** A contribution id carried by a `/checkout/<id>` link. */
  contributionId: string | null;
  /** A bill request id carried by the link, when present. */
  billRequestId: string | null;
  /** True when the link came back from the Paystack checkout page. */
  callback: boolean;
}

function firstString(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalisePath(path: string | null | undefined): string {
  if (!path) return "";
  return path.replace(/^\/+/, "").replace(/\/+$/, "");
}

/**
 * The URL Paystack sends the donor back to for this app build, carrying the
 * reference so the confirmation screen can ask the server to verify it.
 */
export function checkoutCallbackUrl(reference: string, billRequestId?: string): string {
  const queryParams: Record<string, string> = { reference: reference.trim() };
  if (billRequestId && billRequestId.trim().length > 0) {
    queryParams.billRequestId = billRequestId.trim();
  }
  return Linking.createURL(CHECKOUT_CALLBACK_PATH, { queryParams });
}

/** A plain in-app link to one screen, used by notifications and share sheets. */
export function appLink(path: string): string {
  return Linking.createURL(normalisePath(path));
}

/**
 * Reads an incoming URL. Returns null when the link is not a Helpr checkout or
 * contribution link, so an unrelated link can never open a payment screen.
 */
export function parseCheckoutLink(url: string | null | undefined): CheckoutLink | null {
  if (!url) return null;

  let parsed: ReturnType<typeof Linking.parse>;
  try {
    parsed = Linking.parse(url);
  } catch {
    return null;
  }

  const scheme = (parsed.scheme ?? "").toLowerCase();
  const host = (parsed.hostname ?? "").toLowerCase();
  const isHelprScheme = scheme === "helpr";
  const isHelprWeb = (scheme === "https" || scheme === "http") && WEB_HOSTS.includes(host);
  if (!isHelprScheme && !isHelprWeb) return null;

  // With the app scheme the first path segment is placed in `hostname`.
  const path = normalisePath(parsed.path);
  const combined = isHelprScheme && host ? normalisePath(`${host}/${path}`) : path;

  const params = parsed.queryParams ?? {};
  const reference = firstString(params.reference) ?? firstString(params.trxref);
  const billRequestId = firstString(params.billRequestId);
  const queryContributionId = firstString(params.contributionId);

  if (combined === LEGACY_CALLBACK_PATH) {
    if (!reference) return null;
    return { reference, contributionId: queryContributionId, billRequestId, callback: true };
  }

  if (combined.startsWith("checkout/")) {
    const id = combined.slice("checkout/".length);
    if (!/^[0-9a-fA-F-]{8,64}$/.test(id)) return null;
    return { reference, contributionId: id, billRequestId, callback: false };
  }

  if (CONTRIBUTE_PATHS.includes(combined)) {
    if (!reference && !queryContributionId && !billRequestId) return null;
    return {
      reference,
      contributionId: queryContributionId,
      billRequestId,
      callback: combined === CHECKOUT_CALLBACK_PATH && Boolean(reference),
    };
  }

  return null;
}

/**
 * The in-app route for a parsed checkout link. Every Helpr return link lands on
 * the contribution screen (`/contribute`) so the donor sees its current status,
 * which the screen re-reads from the server — a link never decides what is paid.
 */
export function checkoutRouteFor(link: CheckoutLink): string {
  return contributeRouteFor(link);
}

/** Builds the `/contribute` route carrying what a return link told us. */
export function contributeRouteFor(link: CheckoutLink): string {
  const params = new URLSearchParams();
  if (link.reference) params.set("reference", link.reference);
  if (link.contributionId) params.set("contributionId", link.contributionId);
  if (link.billRequestId) params.set("billRequestId", link.billRequestId);
  if (link.callback) params.set("returned", "1");
  const query = params.toString();
  return `/contribute${query ? `?${query}` : ""}`;
}

/**
 * Every in-app destination, in one place, so any screen that offers a way
 * forward points at exactly the same route. Nothing here carries state: a
 * route only opens a screen, and the screen re-reads what is true from the
 * server.
 */
export const APP_ROUTES = {
  home: "/",
  welcome: "/welcome",
  auth: "/auth",
  discover: "/(tabs)/discover",
  saved: "/(tabs)/saved",
  activity: "/(tabs)/activity",
  bills: "/(tabs)/bills",
  account: "/(tabs)/account",
  notifications: "/notifications",
  settings: "/settings",
  verify: "/verify",
  contribute: "/contribute",
  submitBill: "/submit-bill",
  settlements: "/admin/settlements",
} as const;

/** The legal documents the app ships with. */
const LEGAL_DOCS = ["terms", "privacy", "cookies", "disclaimer", "refunds", "community"] as const;

/** A legal document screen, e.g. /legal/terms. */
export function legalRoute(doc: (typeof LEGAL_DOCS)[number] = "terms"): string {
  return `/legal/${doc}`;
}

/** The detail screen for one bill request. */
export function billDetailRoute(billRequestId: string): string {
  return `/bills/${billRequestId.trim()}`;
}

/** Subscribes to incoming links while the app is open. */
export function listenForCheckoutLinks(onLink: (link: CheckoutLink, url: string) => void): () => void {
  const subscription = Linking.addEventListener("url", ({ url }) => {
    const link = parseCheckoutLink(url);
    if (link) onLink(link, url);
  });
  return () => subscription.remove();
}

/** Reads the link that launched the app, if it was a checkout link. */
export async function initialCheckoutLink(): Promise<CheckoutLink | null> {
  try {
    const url = await Linking.getInitialURL();
    return parseCheckoutLink(url);
  } catch {
    return null;
  }
}
