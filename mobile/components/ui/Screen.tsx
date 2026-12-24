import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CONTENT_MAX_WIDTH, useLayout } from "@/lib/layout";
import { spacing, usePalette } from "@/lib/theme";

/** A full screen that respects the notch, home bar and keyboard. On tablets the content is centred in a readable column; pass `wide` for screens that lay out their own columns. */
export function Screen({ children, scroll = true, wide = false }: { children: ReactNode; scroll?: boolean; wide?: boolean }) {
  const palette = usePalette();
  const { isTablet } = useLayout();
  const column = isTablet && !wide ? styles.column : null;
  const body = scroll
    ? <ScrollView contentContainerStyle={[styles.content, column]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    : column ? <View style={[styles.fill, column]}>{children}</View> : children;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: palette.background }]} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {body}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: spacing.md, gap: spacing.md },
  column: { width: "100%", maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center" },
});
