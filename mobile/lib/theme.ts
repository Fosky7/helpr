import { useColorScheme } from "react-native";

// Helpr "Soft Luxury + Human Warmth": warm ivory canvas, white cards, deep
// emerald for primary actions and champagne gold as a restrained accent.
const light = {
  background: "#F8F6F0", // warm ivory
  surface: "#FFFFFF", // card white
  text: "#242824", // charcoal
  muted: "#8C918B", // warm grey
  border: "#E4E0D6",
  primary: "#124D3A", // deep emerald
  onPrimary: "#FFFFFF",
  danger: "#C0523F", // restrained coral, readable for errors
  forest: "#0B3328",
  gold: "#D8BC83", // champagne gold accent
  sage: "#DDE8DF", // soft sage
  coral: "#D98273", // urgent indicators
};

const dark: typeof light = {
  background: "#0B1411",
  surface: "#12201B",
  text: "#F4F2EC",
  muted: "#9AA69E",
  border: "#22322B",
  primary: "#4FA283",
  onPrimary: "#04120C",
  danger: "#E29A8B",
  forest: "#0B3328",
  gold: "#D8BC83",
  sage: "#1B2A23",
  coral: "#D98273",
};

export type Palette = typeof light;
export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 20, xl: 28 } as const;

/** One readable type scale so every Helpr screen stays consistent. */
export const type = {
  display: 30,
  title: 24,
  heading: 19,
  body: 15,
  small: 13,
  tiny: 12,
} as const;

/** Soft, realistic card shadow shared by the premium surfaces. */
export const softShadow = {
  shadowColor: "#0B3328",
  shadowOpacity: 0.08,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 3,
} as const;

/** Colors for the phone's current light or dark setting. */
export function usePalette(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}
