import { Share } from "react-native";

/** Opens the phone's share sheet. Returns true when the person shared it. */
export async function shareText(message: string, url?: string): Promise<boolean> {
  const result = await Share.share(url ? { message: `${message}\n${url}`, url } : { message });
  return result.action === Share.sharedAction;
}
