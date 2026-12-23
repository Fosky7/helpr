import { useColorScheme } from "react-native";

const light = {
  background: "#FFFFFF",
  surface: "#F4F5F7",
  text: "#111418",
  muted: "#5B6470",
  border: "#D9DEE5",
  primary: "#1F5EFF",
  onPrimary: "#FFFFFF",
  danger: "#B42318",
};

const dark: typeof light = {
  background: "#0E1116",
  surface: "#181C23",
  text: "#F2F4F7",
  muted: "#A3ACB9",
  border: "#2B323D",
  primary: "#7CA2FF",
  onPrimary: "#0E1116",
  danger: "#FF8A7A",
};

export type Palette = typeof light;
export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 20 } as const;

/** Colors for the phone's current light or dark setting. */
export function usePalette(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}
