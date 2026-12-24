import { useWindowDimensions } from "react-native";

/** Widest a column of content may be on a tablet, so lines stay readable. */
export const CONTENT_MAX_WIDTH = 720;

/**
 * The screen's current shape, updated when a tablet is turned. Use `isTablet`
 * to show two columns or a wider list on iPads and Android tablets, and
 * `isLandscape` to put a list and its detail side by side when held sideways.
 */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const isTablet = Math.min(width, height) >= 600;
  return { width, height, isTablet, isLandscape: width > height, columns: isTablet ? (width >= 1000 ? 3 : 2) : 1, sideBySide: isTablet && width > height };
}
