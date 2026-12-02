import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, radius, space } from '../theme/design';

export interface PlanRowProps {
  title: string;
  meta: string;
  /** 0..1，已拍镜头占比 */
  progress: number;
  thumbUri?: string | null;
  onPress?: () => void;
  onLongPress?: () => void;
}

export function PlanRow({ title, meta, progress, thumbUri, onPress, onLongPress }: PlanRowProps) {
  const ratio = Math.max(0, Math.min(1, progress));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}，${meta}`}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.thumb}>
        {thumbUri ? <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      </View>
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {meta}
        </Text>
        <View style={styles.track}>
          {ratio > 0 ? <View style={[styles.fill, { width: `${Math.round(ratio * 100)}%` }]} /> : null}
        </View>
      </View>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.xxl,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.85 },
  thumb: {
    width: 60,
    height: 78,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    overflow: 'hidden',
  },
  info: { flex: 1, gap: 4 },
  title: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  meta: { fontSize: fontSize.sm, color: colors.textSecondary },
  track: {
    height: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    overflow: 'hidden',
    marginTop: 2,
  },
  fill: { height: 3, borderRadius: radius.pill, backgroundColor: colors.accent },
  chevron: { fontSize: 22, color: colors.textTertiary, marginLeft: space.xs, marginTop: -3 },
});
