import * as LocalAuthentication from "expo-local-authentication";

/** Whether this phone has a fingerprint or face set up. */
export async function biometricsReady(): Promise<boolean> {
  return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
}

/** Asks for fingerprint or face. True only when the person passed it. */
export async function confirmWithBiometrics(reason: string): Promise<boolean> {
  if (!(await biometricsReady())) return false;
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: "Cancel" });
  return result.success;
}
