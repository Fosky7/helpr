import { AppState, Platform } from "react-native";
import {
  ErrorCode, endConnection, fetchProducts, finishTransaction, getAvailablePurchases, initConnection,
  purchaseErrorListener, purchaseUpdatedListener, requestPurchase, restorePurchases as restoreFromStore,
  type Purchase,
} from "expo-iap";
import { backend } from "@/lib/backend";

// In-app purchases through the App Store and Google Play. Products are created
// in the stores by the app's owner; this file only lists, sells and restores
// them. With a backend, every purchase is confirmed there with the store
// before it counts, and the store is told to keep the money only afterwards.

export type ProductKind = "one-time" | "consumable" | "subscription";
export type StoreProduct = { id: string; title: string; description: string; price: string; kind: ProductKind };
export type PurchaseFailure = "cancelled" | "unavailable" | "not-set-up" | "signed-out" | "pending" | "not-confirmed" | "failed";
export type PurchaseResult =
  | { ok: true; productId: string; confirmed: boolean; firstTime: boolean }
  | { ok: false; reason: PurchaseFailure };

const VERIFIER = "verify-purchase";
const storeType = (kind: ProductKind) => (kind === "subscription" ? "subs" as const : "in-app" as const);
const offers = new Map<string, string>();
let connected = false;

async function connect(): Promise<boolean> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return false;
  if (connected) return true;
  try { connected = !!(await initConnection()); } catch { connected = false; }
  return connected;
}

/** Call when the app no longer sells anything in this session (optional). */
export async function closeStore(): Promise<void> {
  if (!connected) return;
  connected = false;
  try { await endConnection(); } catch { /* already closed */ }
}

/** The store's own names and prices for the given product IDs. Unknown IDs are left out. */
export async function loadProducts(ids: string[], kind: ProductKind): Promise<{ ok: true; products: StoreProduct[] } | { ok: false; reason: "unavailable" }> {
  if (!ids.length || !(await connect())) return { ok: false, reason: "unavailable" };
  try {
    const found = (await fetchProducts({ skus: ids, type: storeType(kind) })) ?? [];
    const products: StoreProduct[] = [];
    for (const item of found) {
      if (!("id" in item) || !("displayPrice" in item)) continue;
      const offer = "subscriptionOffers" in item ? item.subscriptionOffers?.find((entry) => entry.offerTokenAndroid)?.offerTokenAndroid : null;
      if (offer) offers.set(item.id, offer);
      products.push({ id: item.id, title: item.title, description: item.description, price: item.displayPrice, kind });
    }
    return { ok: true, products };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

type Confirmation = "confirmed" | "repeated" | "rejected" | "not-set-up" | "signed-out" | "no-backend";
const storeName = () => (Platform.OS === "ios" ? "apple" : "google");

/** Asks the backend to check the purchase with the store and record it for the signed-in account. */
async function confirm(purchase: Purchase, kind: ProductKind): Promise<Confirmation> {
  if (!backend) return "no-backend";
  const { data: session } = await backend.auth.getSession();
  if (!session.session) return "signed-out";
  const { data, error } = await backend.functions.invoke(VERIFIER, {
    body: { store: storeName(), productId: purchase.productId, kind, token: purchase.purchaseToken ?? "", transactionId: purchase.id },
  });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    return status === 404 || status === 503 ? "not-set-up" : "rejected";
  }
  const answer = data as { active?: boolean; firstTime?: boolean } | null;
  return !answer?.active ? "rejected" : answer.firstTime === false ? "repeated" : "confirmed";
}

/** With a backend, purchases need its checker: nobody is charged for something the app cannot confirm. */
async function sellingReady(): Promise<"ready" | "not-set-up" | "signed-out"> {
  if (!backend) return "ready";
  const { data: session } = await backend.auth.getSession();
  if (!session.session) return "signed-out";
  const { data, error } = await backend.functions.invoke(VERIFIER, { body: { ping: true, store: storeName() } });
  return error || !(data as { ready?: boolean } | null)?.ready ? "not-set-up" : "ready";
}

async function settle(purchase: Purchase, kind: ProductKind): Promise<PurchaseResult> {
  if (purchase.purchaseState === "pending") return { ok: false, reason: "pending" };
  const answer = await confirm(purchase, kind);
  if (answer === "signed-out" || answer === "not-set-up") return { ok: false, reason: answer };
  if (answer === "rejected") return { ok: false, reason: "not-confirmed" };
  try { await finishTransaction({ purchase, isConsumable: kind === "consumable" }); } catch { /* the store repeats it on the next launch */ }
  // firstTime is false when this exact purchase was already recorded: never hand out a consumable twice.
  return { ok: true, productId: purchase.productId, confirmed: answer !== "no-backend", firstTime: answer !== "repeated" };
}

/**
 * Opens the store's payment sheet for one product. Load the product with
 * loadProducts first. `confirmed` is true when the backend checked the
 * purchase with the store; without a backend it is false and the purchase is
 * only known to this phone and the store.
 */
export async function buy(productId: string, kind: ProductKind): Promise<PurchaseResult> {
  if (!(await connect())) return { ok: false, reason: "unavailable" };
  const ready = await sellingReady();
  if (ready !== "ready") return { ok: false, reason: ready };
  const type = storeType(kind);
  const offerToken = offers.get(productId);
  return new Promise<PurchaseResult>((resolve) => {
    let done = false;
    const finish = (result: PurchaseResult) => { if (done) return; done = true; updated.remove(); failed.remove(); resolve(result); };
    const updated = purchaseUpdatedListener((purchase) => {
      if (purchase.productId !== productId) return;
      void settle(purchase, kind).then(finish, () => finish({ ok: false, reason: "failed" }));
    });
    const failed = purchaseErrorListener((error) => {
      finish({ ok: false, reason: error.code === ErrorCode.UserCancelled ? "cancelled" : error.code === ErrorCode.ItemUnavailable ? "unavailable" : "failed" });
    });
    const request = type === "subs"
      ? requestPurchase({ type, request: { apple: { sku: productId }, google: { skus: [productId], ...(offerToken ? { subscriptionOffers: [{ sku: productId, offerToken }] } : {}) } } })
      : requestPurchase({ type, request: { apple: { sku: productId }, google: { skus: [productId] } } });
    request.catch(() => finish({ ok: false, reason: "failed" }));
  });
}

/**
 * Brings back what this store account already bought (a new phone, a
 * reinstall). Apple requires a visible "Restore purchases" button.
 */
export async function restorePurchases(kindOf: (productId: string) => ProductKind = () => "one-time"): Promise<{ ok: true; productIds: string[] } | { ok: false; reason: "unavailable" | "signed-out" | "not-set-up" }> {
  if (!(await connect())) return { ok: false, reason: "unavailable" };
  const ready = await sellingReady();
  if (ready !== "ready") return { ok: false, reason: ready };
  try {
    await restoreFromStore();
    const held = (await getAvailablePurchases()) ?? [];
    const productIds: string[] = [];
    for (const purchase of held) {
      const result = await settle(purchase, kindOf(purchase.productId));
      if (result.ok) productIds.push(result.productId);
    }
    return { ok: true, productIds: [...new Set(productIds)] };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/**
 * What the signed-in account owns right now. With a backend this is the
 * backend's record (the same on every phone and on the website); without one
 * it is what the store reports for this phone's store account.
 */
export async function ownedProducts(): Promise<string[]> {
  if (backend) {
    const { data } = await backend.from("purchases").select("product_id,expires_at").eq("status", "active");
    const now = Date.now();
    return [...new Set(((data ?? []) as Array<{ product_id: string; expires_at: string | null }>)
      .filter((row) => !row.expires_at || new Date(row.expires_at).getTime() > now).map((row) => row.product_id))];
  }
  if (!(await connect())) return [];
  try { return [...new Set(((await getAvailablePurchases()) ?? []).filter((item) => item.purchaseState === "purchased").map((item) => item.productId))]; } catch { return []; }
}

/**
 * Keeps a screen's idea of what is owned up to date: calls back now, and again
 * every time the app is brought back to the front. With a backend the stores
 * report renewals, cancellations and refunds to it as they happen, so reading
 * again is all a screen needs. Returns the function that stops watching.
 */
export function watchOwnedProducts(onChange: (productIds: string[]) => void): () => void {
  let stopped = false;
  const read = () => { void ownedProducts().then((ids) => { if (!stopped) onChange(ids); }, () => {}); };
  read();
  const subscription = AppState.addEventListener("change", (state) => { if (state === "active") read(); });
  return () => { stopped = true; subscription.remove(); };
}
