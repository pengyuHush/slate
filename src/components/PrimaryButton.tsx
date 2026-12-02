import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, ViewStyle } from 'react-native';
import { colors, fontSize, radius } from '../theme/design';

export interface PrimaryButtonProps {
  label: string;
  onPress?: () => void;
  icon?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'outline' | 'ghost';
  style?: ViewStyle;
  /** 设计稿主按钮 52 高；小尺寸用于行内操作 */
  size?: 'md' | 'sm';
  accessibilityLabel?: string;
}

export function PrimaryButton({
  label,
  onPress,
  icon,
  disabled = false,
  loading = false,
  variant = 'primary',
  style,
  size = 'md',
  accessibilityLabel,
}: PrimaryButtonProps) {
  const inactive = disabled || loading;
  const palette =
    variant === 'primary'
      ? { bg: colors.accent, fg: colors.onAccent, border: 'transparent' }
      : variant === 'outline'
        ? { bg: 'transparent', fg: colors.textPrimary, border: colors.border }
        : { bg: 'transparent', fg: colors.accent, border: 'transparent' };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        size === 'sm' ? styles.sm : styles.md,
        {
          backgroundColor: inactive ? withOpacity(palette.bg) : palette.bg,
          borderColor: palette.border,
          borderWidth: variant === 'outline' ? 1 : 0,
          opacity: pressed && !inactive ? 0.86 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.fg} />
      ) : (
        <>
          {icon}
          <Text style={[styles.label, { color: inactive ? colors.textTertiary : palette.fg }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

function withOpacity(bg: string): string {
  if (bg === 'transparent') return 'transparent';
  return 'rgba(255,107,74,0.45)';
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radius.xl,
  },
  md: { height: 52, paddingHorizontal: 18 },
  sm: { height: 36, paddingHorizontal: 14, borderRadius: radius.md },
  label: { fontSize: fontSize.lg, fontWeight: '600' },
});
