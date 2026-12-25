import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { CONTENT_MAX_WIDTH, useLayout } from "@/lib/layout";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

/** Leaves the current screen; falls back to the tab home when there is nothing to go back to. */
function goBack() {
  tapFeedback();
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace("/");
}

/**
 * A full screen that respects the notch, home bar and keyboard. On tablets the
 * content is centred in a readable column; pass `wide` for screens that lay out
 * their own columns. Pass `title` for the shared header (with a back action
 * when `back` is true) so every screen keeps the same chrome and never strands
 * the reader on a blank page.
 */
export function Screen({
  children,
  scroll = true,
  wide = false,
  title,
  back = false,
  headerRight,
}: {
  children: ReactNode;
  scroll?: boolean;
  wide?: boolean;
  title?: string;
  back?: boolean;
  headerRight?: ReactNode;
}) {
  const palette = usePalette();
  const { isTablet } = useLayout();
  const column = isTablet && !wide ? styles.column : null;
  const body = scroll
    ? <ScrollView contentContainerStyle={[styles.content, column]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    : column ? <View style={[styles.fill, column]}>{children}</View> : children;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: palette.background }]} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {title || back ? (
          <View style={column}>
            <View style={[styles.header, { borderBottomColor: palette.border }]}>
              {back ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Go back"
                  onPress={goBack}
                  hitSlop={10}
                  style={[styles.back, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <Ionicons name="chevron-back" size={20} color={palette.text} />
                </Pressable>
              ) : null}
              {title ? (
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  style={[styles.title, { color: palette.text }]}
                >
                  {title}
                </Text>
              ) : (
                <View style={styles.title} />
              )}
              {headerRight ? <View style={styles.headerRight}>{headerRight}</View> : null}
            </View>
          </View>
        ) : null}
        {body}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: spacing.md, gap: spacing.md },
  column: { width: "100%", maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { flex: 1, fontSize: 22, fontWeight: "700" },
  headerRight: { marginLeft: "auto" },
});
