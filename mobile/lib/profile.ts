import { requireBackend } from "@/lib/backend";

/**
 * Profile, notification settings and identity-verification access for the
 * signed-in account. Everything here reads and writes the shared backend; the
 * phone app is never the authority for a verification decision, a role or a
 * suspension.
 */

export const ADMIN_ROLE = "admin";

/**
 * True only when the stored profile role grants administrator access. The app
 * never decides this itself: the role comes from public.profiles.role.
 */
export function isAdminRole(role: string | null | undefined): boolean {
  return (role ?? "").trim().toLowerCase() === ADMIN_ROLE;
}

export type IdentityDocumentType = "nin" | "bvn" | "passport" | "drivers_license";

export type VerificationStatus =
  | "not_started"
  | "submitted"
  | "under_review"
  | "verified"
  | "rejected"
  | "expired";

export type VerificationDocumentKind =
  | "id_front"
  | "id_back"
  | "selfie"
  | "proof_of_address"
  | "other";

export interface MyProfile {
  id: string;
  email: string;
  firstName: string | null;
  displayName: string | null;
  phone: string | null;
  avatarUrl: string | null;
  state: string | null;
  role: string;
  suspended: boolean;
  createdAt: string;
}

export interface ProfilePatch {
  firstName?: string | null;
  displayName?: string | null;
  phone?: string | null;
  state?: string | null;
  avatarUrl?: string | null;
}

export interface NotificationSettings {
  pushEnabled: boolean;
  contributions: boolean;
  requestUpdates: boolean;
  settlements: boolean;
  refunds: boolean;
  disputes: boolean;
  productUpdates: boolean;
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
}

export type NotificationSettingsPatch = Partial<NotificationSettings>;

export interface VerificationDocument {
  id: string;
  kind: VerificationDocumentKind;
  storagePath: string;
  mimeType: string | null;
  createdAt: string;
}

export interface MyVerification {
  status: VerificationStatus;
  idType: IdentityDocumentType | null;
  idLast4: string | null;
  legalName: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  expiresAt: string | null;
  documents: VerificationDocument[];
}

export type PushPlatform = "android" | "ios";

/**
 * The choice every new account makes at sign-up: join to give towards bills,
 * or join to ask for help with one. It is a stated preference, not a granted
 * permission — an administrator still decides every review decision.
 */
export type AccountRoleChoice = "donor" | "requester";

export interface AccountRoleOption {
  value: AccountRoleChoice;
  title: string;
  description: string;
}

export const ACCOUNT_ROLE_OPTIONS: AccountRoleOption[] = [
  {
    value: "donor",
    title: "I want to give",
    description:
      "Join as a donor to follow bills and give what you can. You can still ask for help later.",
  },
  {
    value: "requester",
    title: "I need help with a bill",
    description:
      "Join as a requester to submit a bill for review. You can still give towards others too.",
  },
];

/** The stated role preference saved on the signed-in account, if any. */
export async function loadMyRoleChoice(): Promise<{
  role: AccountRoleChoice | null;
  error: string | null;
}> {
  try {
    const { data, error } = await requireBackend().auth.getUser();
    if (error) return { role: null, error: messageOf(error) };
    const raw = data.user?.user_metadata?.["requested_role"];
    return {
      role: raw === "donor" || raw === "requester" ? raw : null,
      error: null,
    };
  } catch (error) {
    return { role: null, error: messageOf(error) };
  }
}

/** Records the signed-in account's stated role preference on its auth record. */
export async function saveMyRoleChoice(
  role: AccountRoleChoice,
): Promise<{ error: string | null }> {
  try {
    const { error } = await requireBackend().auth.updateUser({
      data: { requested_role: role },
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** Human-readable label for a stated role preference. */
export function accountRoleLabel(role: AccountRoleChoice | null | undefined): string | null {
  if (role === "donor") return "Joining to give";
  if (role === "requester") return "Joining to ask for help";
  return null;
}

export const SUPPORT_EMAIL = "support@helpr.ng";
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  pushEnabled: true,
  contributions: true,
  requestUpdates: true,
  settlements: true,
  refunds: true,
  disputes: true,
  productUpdates: false,
  quietHoursStart: null,
  quietHoursEnd: null,
};

const PROFILE_COLUMNS =
  "id, email, first_name, display_name, phone, avatar_url, state, role, suspended_at, created_at";

const NOTIFICATION_COLUMNS =
  "push_enabled, contributions, request_updates, settlements, refunds, disputes, product_updates, quiet_hours_start, quiet_hours_end";

const VERIFICATION_COLUMNS =
  "status, id_type, id_last4, legal_name, submitted_at, reviewed_at, decision_note, expires_at";

const DOCUMENT_COLUMNS = "id, kind, storage_path, mime_type, created_at";

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const text = String((error as { message?: unknown }).message ?? "");
    if (text.trim()) return text;
  }
  if (typeof error === "string" && error.trim()) return error;
  return "Something went wrong. Check your connection and try again.";
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function currentUserId(): Promise<string | null> {
  const { data, error } = await requireBackend().auth.getUser();
  if (error) return null;
  return data.user?.id ?? null;
}

interface ProfileRow {
  id: string;
  email: string | null;
  first_name: string | null;
  display_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  state: string | null;
  role: string;
  suspended_at: string | null;
  created_at: string;
}

function toProfile(row: ProfileRow): MyProfile {
  return {
    id: row.id,
    email: row.email ?? "",
    firstName: row.first_name,
    displayName: row.display_name,
    phone: row.phone,
    avatarUrl: row.avatar_url,
    state: row.state,
    role: row.role,
    suspended: row.suspended_at !== null,
    createdAt: row.created_at,
  };
}

/** The signed-in account's own profile, or null when there is none yet. */
export async function loadMyProfile(): Promise<{ profile: MyProfile | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { profile: null, error: null };

    const { data, error } = await requireBackend()
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", userId)
      .maybeSingle();

    if (error) return { profile: null, error: messageOf(error) };
    if (!data) return { profile: null, error: null };
    return { profile: toProfile(data as unknown as ProfileRow), error: null };
  } catch (error) {
    return { profile: null, error: messageOf(error) };
  }
}

/**
 * The stored role on the signed-in account's profile. Admin screens read this
 * so that promoting or demoting an account takes effect on the next load.
 */
export async function loadMyRole(): Promise<{ role: string | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { role: null, error: null };

    const { data, error } = await requireBackend()
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();

    if (error) return { role: null, error: messageOf(error) };
    if (!data) return { role: null, error: null };
    const role = (data as { role?: string | null }).role;
    return { role: role ?? null, error: null };
  } catch (error) {
    return { role: null, error: messageOf(error) };
  }
}

/**
 * Saves only the editable profile fields. Role and suspension are never sent:
 * the database refuses those from a non-administrator anyway.
 */
export async function saveMyProfile(
  patch: ProfilePatch,
): Promise<{ profile: MyProfile | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { profile: null, error: "Sign in to update your profile." };

    const changes: Record<string, string | null> = {};
    if (patch.firstName !== undefined) changes.first_name = cleanText(patch.firstName);
    if (patch.displayName !== undefined) changes.display_name = cleanText(patch.displayName);
    if (patch.phone !== undefined) changes.phone = cleanText(patch.phone);
    if (patch.state !== undefined) changes.state = cleanText(patch.state);
    if (patch.avatarUrl !== undefined) changes.avatar_url = cleanText(patch.avatarUrl);

    if (Object.keys(changes).length === 0) {
      return loadMyProfile();
    }

    const { data, error } = await requireBackend()
      .from("profiles")
      .update(changes)
      .eq("id", userId)
      .select(PROFILE_COLUMNS)
      .single();

    if (error) return { profile: null, error: messageOf(error) };
    return { profile: toProfile(data as unknown as ProfileRow), error: null };
  } catch (error) {
    return { profile: null, error: messageOf(error) };
  }
}

interface NotificationRow {
  push_enabled: boolean;
  contributions: boolean;
  request_updates: boolean;
  settlements: boolean;
  refunds: boolean;
  disputes: boolean;
  product_updates: boolean;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
}

function toNotificationSettings(row: NotificationRow): NotificationSettings {
  return {
    pushEnabled: row.push_enabled,
    contributions: row.contributions,
    requestUpdates: row.request_updates,
    settlements: row.settlements,
    refunds: row.refunds,
    disputes: row.disputes,
    productUpdates: row.product_updates,
    quietHoursStart: row.quiet_hours_start,
    quietHoursEnd: row.quiet_hours_end,
  };
}

/** The signed-in account's notification preferences, creating defaults if absent. */
export async function loadNotificationSettings(): Promise<{
  settings: NotificationSettings | null;
  error: string | null;
}> {
  try {
    const userId = await currentUserId();
    if (!userId) return { settings: null, error: null };
    const supabase = requireBackend();

    const { data, error } = await supabase
      .from("notification_preferences")
      .select(NOTIFICATION_COLUMNS)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) return { settings: null, error: messageOf(error) };
    if (data) {
      return { settings: toNotificationSettings(data as unknown as NotificationRow), error: null };
    }

    const created = await supabase
      .from("notification_preferences")
      .insert({ user_id: userId })
      .select(NOTIFICATION_COLUMNS)
      .single();

    if (created.error) return { settings: null, error: messageOf(created.error) };
    return {
      settings: toNotificationSettings(created.data as unknown as NotificationRow),
      error: null,
    };
  } catch (error) {
    return { settings: null, error: messageOf(error) };
  }
}

/** Saves notification preferences. Quiet hours must be a start/end pair. */
export async function saveNotificationSettings(
  patch: NotificationSettingsPatch,
): Promise<{ settings: NotificationSettings | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { settings: null, error: "Sign in to change your notification settings." };

    const changes: Record<string, boolean | number | null> = {};
    if (patch.pushEnabled !== undefined) changes.push_enabled = patch.pushEnabled;
    if (patch.contributions !== undefined) changes.contributions = patch.contributions;
    if (patch.requestUpdates !== undefined) changes.request_updates = patch.requestUpdates;
    if (patch.settlements !== undefined) changes.settlements = patch.settlements;
    if (patch.refunds !== undefined) changes.refunds = patch.refunds;
    if (patch.disputes !== undefined) changes.disputes = patch.disputes;
    if (patch.productUpdates !== undefined) changes.product_updates = patch.productUpdates;

    if (patch.quietHoursStart !== undefined || patch.quietHoursEnd !== undefined) {
      const start = patch.quietHoursStart ?? null;
      const end = patch.quietHoursEnd ?? null;
      if ((start === null) !== (end === null)) {
        return { settings: null, error: "Choose both a quiet-hours start and end time, or neither." };
      }
      if (start !== null && (start < 0 || start > 23 || end === null || end < 0 || end > 23)) {
        return { settings: null, error: "Quiet hours must be between 0 and 23 hours." };
      }
      changes.quiet_hours_start = start;
      changes.quiet_hours_end = end;
    }

    if (Object.keys(changes).length === 0) {
      return loadNotificationSettings();
    }

    const { data, error } = await requireBackend()
      .from("notification_preferences")
      .update(changes)
      .eq("user_id", userId)
      .select(NOTIFICATION_COLUMNS)
      .single();

    if (error) return { settings: null, error: messageOf(error) };
    return {
      settings: toNotificationSettings(data as unknown as NotificationRow),
      error: null,
    };
  } catch (error) {
    return { settings: null, error: messageOf(error) };
  }
}

/** Associates this phone's Expo push token with the signed-in account. */
export async function registerPushToken(input: {
  token: string;
  platform: PushPlatform;
  deviceId?: string | null;
  appVersion?: string | null;
}): Promise<{ error: string | null }> {
  try {
    const { error } = await requireBackend().rpc("register_push_device", {
      p_token: input.token,
      p_platform: input.platform,
      p_device_id: input.deviceId ?? null,
      p_app_version: input.appVersion ?? null,
    });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

/** Stops push delivery to this phone for the signed-in account. */
export async function unregisterPushToken(token: string): Promise<{ error: string | null }> {
  try {
    const { error } = await requireBackend().rpc("unregister_push_device", { p_token: token });
    return { error: error ? messageOf(error) : null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

interface VerificationRow {
  status: VerificationStatus;
  id_type: IdentityDocumentType | null;
  id_last4: string | null;
  legal_name: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  decision_note: string | null;
  expires_at: string | null;
}

interface DocumentRow {
  id: string;
  kind: VerificationDocumentKind;
  storage_path: string;
  mime_type: string | null;
  created_at: string;
}

function toVerification(row: VerificationRow, documents: DocumentRow[]): MyVerification {
  return {
    status: row.status,
    idType: row.id_type,
    idLast4: row.id_last4,
    legalName: row.legal_name,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    decisionNote: row.decision_note,
    expiresAt: row.expires_at,
    documents: documents.map((doc) => ({
      id: doc.id,
      kind: doc.kind,
      storagePath: doc.storage_path,
      mimeType: doc.mime_type,
      createdAt: doc.created_at,
    })),
  };
}

const EMPTY_VERIFICATION: MyVerification = {
  status: "not_started",
  idType: null,
  idLast4: null,
  legalName: null,
  submittedAt: null,
  reviewedAt: null,
  decisionNote: null,
  expiresAt: null,
  documents: [],
};

/** The signed-in account's identity check and its attached documents. */
export async function loadMyVerification(): Promise<{
  verification: MyVerification | null;
  error: string | null;
}> {
  try {
    const userId = await currentUserId();
    if (!userId) return { verification: null, error: null };
    const supabase = requireBackend();

    const { data, error } = await supabase
      .from("user_verifications")
      .select(VERIFICATION_COLUMNS)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) return { verification: null, error: messageOf(error) };

    const docsResult = await supabase
      .from("user_verification_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("user_id", userId)
      .order("created_at", { ascending: true });

    if (docsResult.error) return { verification: null, error: messageOf(docsResult.error) };
    const documents = (docsResult.data ?? []) as unknown as DocumentRow[];

    if (!data) return { verification: { ...EMPTY_VERIFICATION, documents: [] }, error: null };
    return {
      verification: toVerification(data as unknown as VerificationRow, documents),
      error: null,
    };
  } catch (error) {
    return { verification: null, error: messageOf(error) };
  }
}

const MIME_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/**
 * Uploads one identity document into the private bucket, inside the account's
 * own folder. The returned path is the only thing the database ever sees.
 */
export async function uploadIdentityDocument(input: {
  kind: VerificationDocumentKind;
  localUri: string;
  mimeType: string;
  sizeBytes?: number | null;
}): Promise<{ path: string | null; error: string | null }> {
  try {
    const userId = await currentUserId();
    if (!userId) return { path: null, error: "Sign in to attach a document." };

    const mime = input.mimeType.trim().toLowerCase();
    const extension = MIME_EXTENSION[mime];
    if (!extension) {
      return { path: null, error: "Attach a JPEG, PNG, WebP image or a PDF." };
    }
    if (input.sizeBytes && input.sizeBytes > 10485760) {
      return { path: null, error: "Each document must be 10 MB or smaller." };
    }

    const response = await fetch(input.localUri);
    const body = await response.arrayBuffer();

    const path = `${userId}/${input.kind}-${Date.now().toString(36)}.${extension}`;
    const supabase = requireBackend();

    const upload = await supabase.storage
      .from("identity-documents")
      .upload(path, body, { contentType: mime, upsert: false });

    if (upload.error) return { path: null, error: messageOf(upload.error) };

    const recorded = await supabase
      .from("user_verification_documents")
      .insert({
        user_id: userId,
        storage_path: path,
        kind: input.kind,
        mime_type: mime,
        size_bytes: input.sizeBytes ?? body.byteLength,
      })
      .select(DOCUMENT_COLUMNS)
      .single();

    if (recorded.error) return { path: null, error: messageOf(recorded.error) };
    return { path, error: null };
  } catch (error) {
    return { path: null, error: messageOf(error) };
  }
}

/**
 * Submits (or resubmits) the identity check. Only the last four characters of
 * the document number are ever sent; the full number never leaves the phone.
 */
export async function submitIdentityVerification(input: {
  idType: IdentityDocumentType;
  idLast4: string;
  legalName?: string | null;
}): Promise<{ verification: MyVerification | null; error: string | null }> {
  try {
    const trimmed = input.idLast4.trim();
    if (!/^[A-Za-z0-9]{4}$/.test(trimmed)) {
      return { verification: null, error: "Enter the last four characters of the document number only." };
    }

    const { error } = await requireBackend().rpc("submit_identity_verification", {
      p_id_type: input.idType,
      p_id_last4: trimmed,
      p_legal_name: cleanText(input.legalName),
    });

    if (error) return { verification: null, error: messageOf(error) };

    const loaded = await loadMyVerification();
    return loaded;
  } catch (error) {
    return { verification: null, error: messageOf(error) };
  }
}

/** Human-readable label for a verification status, used in the profile screens. */
export function verificationStatusLabel(status: VerificationStatus): string {
  switch (status) {
    case "verified":
      return "Verified";
    case "submitted":
      return "Submitted — waiting for review";
    case "under_review":
      return "Under review";
    case "rejected":
      return "Needs attention";
    case "expired":
      return "Expired — please resubmit";
    default:
      return "Not started";
  }
}
