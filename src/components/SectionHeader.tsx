import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, radius, space } from '../theme/design';

export interface SectionHeaderProps {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function SectionHeader({ title, actionLabel, onAction }: SectionHeaderProps) {
  return (
    <View style={styles.row}>
      <Text style={styles.title}>{title}</Text>
      {actionLabel ? (
        onAction ? (
          <Pressable accessibilityRole="button" accessibilityLabel={actionLabel} onPress={onAction} hitSlop={8}>
            <Text style={styles.action}>{actionLabel}</Text>
          </Pressable>
        ) : (
          // 没有 onAction 时只作为状态文案展示，避免出现「能点但没反应」的假按钮
          <Text style={styles.action}>{actionLabel}</Text>
        )
      ) : null}
    </View>
  );
}

export interface EmptyStateProps {
  glyph?: string;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ glyph = '🎬', title, hint, actionLabel, onAction }: EmptyStateProps) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyGlyph}>{glyph}</Text>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {actionLabel && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} style={styles.emptyAction}>
          <Text style={styles.emptyActionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  action: { fontSize: fontSize.sm, color: colors.textSecondary },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: 40, paddingHorizontal: space.xl },
  emptyGlyph: { fontSize: 34 },
  emptyTitle: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  emptyHint: { fontSize: fontSize.body, color: colors.textSecondary, textAlign: 'center', lineHeight: 20 },
  emptyAction: {
    marginTop: space.sm,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
  emptyActionText: { color: colors.accent, fontSize: fontSize.body, fontWeight: '600' },
});
