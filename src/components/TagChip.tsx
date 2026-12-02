import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, radius } from '../theme/design';

export interface TagChipProps {
  name: string;
  color?: string;
  /** 选中态：实心淡底 + 描边 */
  active?: boolean;
  /** 展示态：更小的行内 chip */
  compact?: boolean;
}

export function TagChip({ name, color = colors.accent, active = false, compact = false }: TagChipProps) {
  return (
    <View
      style={[
        styles.chip,
        compact ? styles.compact : styles.normal,
        { backgroundColor: active ? withAlpha(color, 0.18) : 'rgba(255,255,255,0.06)' },
        active && { borderColor: withAlpha(color, 0.6), borderWidth: StyleSheet.hairlineWidth * 2 },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.label, { color: active ? color : colors.textSecondary }]} numberOfLines={1}>
        {name}
      </Text>
    </View>
  );
}

/** #RRGGBB + alpha -> rgba() */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!match) return `rgba(255,255,255,${alpha})`;
  const int = parseInt(match[1] as string, 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    gap: 5,
  },
  normal: { paddingHorizontal: 9, paddingVertical: 5 },
  compact: { paddingHorizontal: 7, paddingVertical: 3 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: fontSize.xs, fontWeight: '500' },
});
