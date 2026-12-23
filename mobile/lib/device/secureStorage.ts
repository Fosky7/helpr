import * as NativeStore from "expo-secure-store";
import { Platform } from "react-native";

// Phones keep entries in the device's secure storage. A browser has none, so
// when the screens are drawn in one (store screenshots) entries last only
// until the page closes and are never written anywhere.
const memory = new Map<string, string>();
const SecureStore = Platform.OS === "web"
  ? {
      getItemAsync: async (key: string) => memory.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => { memory.set(key, value); },
      deleteItemAsync: async (key: string) => { memory.delete(key); },
    }
  : NativeStore;

// The phone's secure storage holds about 2 KB per entry, so longer values
// (a sign-in session) are split across numbered entries.
const CHUNK = 1800;
const countKey = (key: string) => `${key}.chunks`;
const safe = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");

export async function getSecureItem(rawKey: string): Promise<string | null> {
  const key = safe(rawKey);
  const count = Number(await SecureStore.getItemAsync(countKey(key)));
  if (!Number.isInteger(count) || count < 1) return null;
  const parts: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const part = await SecureStore.getItemAsync(`${key}.${index}`);
    if (part === null) return null;
    parts.push(part);
  }
  return parts.join("");
}

export async function setSecureItem(rawKey: string, value: string): Promise<void> {
  const key = safe(rawKey);
  const previous = Number(await SecureStore.getItemAsync(countKey(key))) || 0;
  const count = Math.max(1, Math.ceil(value.length / CHUNK));
  for (let index = 0; index < count; index += 1) {
    await SecureStore.setItemAsync(`${key}.${index}`, value.slice(index * CHUNK, (index + 1) * CHUNK));
  }
  await SecureStore.setItemAsync(countKey(key), String(count));
  for (let index = count; index < previous; index += 1) await SecureStore.deleteItemAsync(`${key}.${index}`);
}

export async function removeSecureItem(rawKey: string): Promise<void> {
  const key = safe(rawKey);
  const count = Number(await SecureStore.getItemAsync(countKey(key))) || 0;
  for (let index = 0; index < count; index += 1) await SecureStore.deleteItemAsync(`${key}.${index}`);
  await SecureStore.deleteItemAsync(countKey(key));
}
