import { Redirect } from "expo-router";
import { APP_ROUTES } from "@/lib/links";

/**
 * `/submit` is kept as an alias only: the real Submit a bill form (title,
 * amount, category, description and evidence) lives at `/submit-bill`, so any
 * link to this path lands on that one screen. The redirect replaces this entry,
 * so back from the form still returns to Activity.
 */
export default function SubmitAliasScreen() {
  // Pure alias: no form is rendered here, only the redirect to the one real
  // Submit a bill screen with title, amount, category, description and proof.
  return <Redirect href={APP_ROUTES.submitBill} />;
}
