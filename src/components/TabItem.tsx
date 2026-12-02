import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { colors, fontSize, radius } from '../theme/design';

export interface TabItemProps {
  label: string;
  glyph: string;
  active: boolean;
  onPress: () => void;
}

/** 设计稿 Tab Item（JN80x）：active = accent-soft 底 + accent 前景 */
export function TabItem({ label, glyph, active, onPress }: TabItemProps) {
  return (
    <Pressable
      accessible
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.item, active && styles.active, pressed && { opacity: 0.8 }]}
    >
      <Text style={[styles.glyph, { color: active ? colors.accent : colors.textSecondary }]}>{glyph}</Text>
      <Text style={[styles.label, { color: active ? colors.accent : colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    borderRadius: radius.lg,
  },
  active: { backgroundColor: colors.accentSoft },
  glyph: { fontSize: 18 },
  label: { fontSize: fontSize.xxs },
});
