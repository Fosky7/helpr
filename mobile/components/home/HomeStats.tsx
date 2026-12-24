import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { StyleSheet, Text, View } from "react-native";
import { radius, softShadow, spacing, type as typeScale, usePalette } from "@/lib/theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

export interface HomeStat {
  key: string;
  icon: IconName;
  label: string;
  value: string;
  hint?: string | null;
  /** The first stat is the hero card: total given. */
  hero?: boolean;
}

interface HomeStatsProps {
  stats: HomeStat[];
}

/** Total given, bills followed and the closest bill, as premium cards. */
export function HomeStats({ stats }: HomeStatsProps) {
  const palette = usePalette();
  if (stats.length === 0) return null;

  const [hero, ...rest] = stats;

  return (
    <View style={styles.wrap}>
      {hero ? (
        <View
          style={[
            styles.heroCard,
            { backgroundColor: palette.primary },
            softShadow,
          ]}
        >
          <View style={styles.heroTop}>
            <View
              style={[
                styles.heroIcon,
                { backgroundColor: "rgba(255,255,255,0.16)" },
              ]}
            >
              <Ionicons name={hero.icon} size={20} color={palette.onPrimary} />
            </View>
            <Text style={[styles.heroLabel, { color: palette.onPrimary }]}>
              {hero.label}
            </Text>
          </View>
          <Text
            accessibilityRole="text"
            accessibilityLabel={`${hero.label}: ${hero.value}`}
            style={[styles.heroValue, { color: palette.onPrimary }]}
          >
            {hero.value}
          </Text>
          {hero.hint ? (
            <Text style={[styles.heroHint, { color: palette.onPrimary }]}>{hero.hint}</Text>
          ) : null}
        </View>
      ) : null}

      {rest.length > 0 ? (
        <View style={styles.row}>
          {rest.map((stat) => (
            <View
              key={stat.key}
              style={[
                styles.card,
                { backgroundColor: palette.surface, borderColor: palette.border },
                softShadow,
              ]}
            >
              <View style={[styles.iconWrap, { backgroundColor: palette.sage }]}>
                <Ionicons name={stat.icon} size={18} color={palette.primary} />
              </View>
              <Text
                accessibilityLabel={`${stat.label}: ${stat.value}`}
                style={[styles.value, { color: palette.text }]}
                numberOfLines={1}
              >
                {stat.value}
              </Text>
              <Text style={[styles.label, { color: palette.muted }]}>{stat.label}</Text>
              {stat.hint ? (
                <Text style={[styles.hint, { color: palette.muted }]} numberOfLines={2}>
                  {stat.hint}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  heroCard: { borderRadius: radius.xl, padding: spacing.md, gap: spacing.xs },
  heroTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  heroIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  heroLabel: { fontSize: typeScale.small, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase", opacity: 0.85 },
  heroValue: { fontSize: 34, fontWeight: "700", letterSpacing: -0.5 },
  heroHint: { fontSize: typeScale.small, opacity: 0.85 },
  row: { flexDirection: "row", gap: spacing.sm },
  card: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 6,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  value: { fontSize: typeScale.heading, fontWeight: "700" },
  label: { fontSize: typeScale.small, fontWeight: "600" },
  hint: { fontSize: typeScale.tiny, lineHeight: 16 },
});
