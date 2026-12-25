import { Redirect } from "expo-router";

/**
 * `/submit` is kept as an alias only: the Submit a bill form lives at
 * `/submit-bill`, so any link to this path lands on that one screen.
 */
export default function SubmitAliasScreen() {
  return <Redirect href="/submit-bill" />;
}
